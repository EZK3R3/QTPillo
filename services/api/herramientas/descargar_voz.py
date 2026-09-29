"""Descarga la voz de QTPillo (Piper `es_ES-carlfm-x_low`, DA-74) desde la revisión fijada en `voz.manifiesto.json`.

Los pesos no entran en Git: el manifiesto versionado fija la URL de cada archivo (con la revisión del repositorio), su
SHA-256, su tamaño, el nombre de destino, la licencia con su fuente y el linaje de la voz. Este script:

- es idempotente: un archivo que ya está en el destino con el tamaño y el SHA-256 del manifiesto no se vuelve a bajar;
- descarga a `<destino>.tmp` leyendo como mucho `bytes + 1` (un `Content-Length` mayor, o un cuerpo que se pase, aborta
  sin seguir escribiendo), comprueba tamaño y SHA-256 y solo entonces renombra: nunca deja un modelo a medias ni uno con
  otra huella con el nombre final (si la verificación falla, borra también el archivo previo);
- solo sigue redirecciones a `https://`;
- sin red o con otra huella avisa y sale con 0 (la API arranca sin voz: `GET /v1/voz` dice `disponible: false`), salvo
  con `--obligatoria` o `QTPILLO_VOZ_OBLIGATORIA=1`, que salen con 1 (la imagen de la API lo exige al construirse);
- un manifiesto inválido siempre sale con 2.

Solo usa la biblioteca estándar, para correr en la imagen antes de instalar dependencias.

Uso (desde la raíz del monorepo):
    python services/api/herramientas/descargar_voz.py                     # a services/api/modelos/voz/ (ignorado)
    python services/api/herramientas/descargar_voz.py --destino /app/modelos/voz --obligatoria
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.error
import urllib.request
from collections.abc import Callable, Mapping, Sequence
from typing import BinaryIO
from dataclasses import dataclass
from pathlib import Path

RAIZ_API = Path(__file__).resolve().parents[1]
MANIFIESTO = RAIZ_API / "voz.manifiesto.json"
DESTINO = RAIZ_API / "modelos" / "voz"
TIEMPO_MAXIMO_SEGUNDOS = 60
BLOQUE = 1 << 20
AGENTE = "qtpillo-descargar-voz/1"
HEX64 = re.compile(r"^[0-9a-f]{64}$")
NOMBRE_ARCHIVO = re.compile(r"^[A-Za-z0-9._-]{1,120}$")
VERDADEROS = frozenset({"1", "true", "si", "sí", "yes", "on"})

Descargar = Callable[[str, Path, int], None]
"""`descargar(url, destino, maximo)`: escribe en `destino` el cuerpo de `url`, sin pasar de `maximo` bytes."""


class ErrorManifiesto(ValueError):
    """El manifiesto no tiene la forma esperada; el mensaje dice qué campo corregir."""


class DescargaDemasiadoGrande(ValueError):
    """El servidor anuncia o envía más bytes que los del manifiesto: se aborta sin seguir escribiendo."""


@dataclass(frozen=True)
class Archivo:
    url: str
    sha256: str
    bytes: int
    destino: str


@dataclass(frozen=True)
class Resultado:
    archivo: str
    estado: str  # presente | descargado | sin_red | tamano_distinto | hash_distinto
    mensaje: str

    @property
    def disponible(self) -> bool:
        return self.estado in {"presente", "descargado"}


def leer_manifiesto(ruta: Path = MANIFIESTO) -> tuple[Archivo, ...]:
    """Archivos del manifiesto, validados: URL `https://` con la revisión, SHA-256 en hex, bytes > 0 y nombre plano."""
    try:
        datos = json.loads(ruta.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise ErrorManifiesto(f"{ruta.name}: no se pudo leer como JSON ({type(exc).__name__})") from None
    faltan = [c for c in ("nombre", "revision", "licencia", "fuente_licencia", "linaje", "archivos") if not datos.get(c)]
    if faltan:
        raise ErrorManifiesto(f"{ruta.name}: faltan {', '.join(faltan)}")
    revision = str(datos["revision"])
    archivos: list[Archivo] = []
    for i, entrada in enumerate(datos["archivos"]):
        if not isinstance(entrada, Mapping):
            raise ErrorManifiesto(f"{ruta.name}: archivos[{i}] debe ser un objeto")
        url, sha, tamano, destino = (entrada.get(c) for c in ("url", "sha256", "bytes", "destino"))
        if not isinstance(url, str) or not url.startswith("https://") or f"/{revision}/" not in url:
            raise ErrorManifiesto(f"{ruta.name}: archivos[{i}].url debe ser https:// y fijar la revision {revision}")
        if not isinstance(sha, str) or not HEX64.fullmatch(sha):
            raise ErrorManifiesto(f"{ruta.name}: archivos[{i}].sha256 debe ser 64 hex en minusculas")
        if not isinstance(tamano, int) or isinstance(tamano, bool) or tamano <= 0:
            raise ErrorManifiesto(f"{ruta.name}: archivos[{i}].bytes debe ser un entero positivo")
        if not isinstance(destino, str) or not NOMBRE_ARCHIVO.fullmatch(destino) or destino in {".", ".."}:
            raise ErrorManifiesto(f"{ruta.name}: archivos[{i}].destino debe ser un nombre de archivo sin carpetas")
        archivos.append(Archivo(url=url, sha256=sha, bytes=tamano, destino=destino))
    if len({a.destino for a in archivos}) != len(archivos):
        raise ErrorManifiesto(f"{ruta.name}: dos archivos con el mismo destino")
    return tuple(archivos)


def sha256_archivo(ruta: Path) -> str | None:
    """SHA-256 del archivo por bloques, o `None` si no existe."""
    if not ruta.is_file():
        return None
    huella = hashlib.sha256()
    with ruta.open("rb") as entrada:
        for bloque in iter(lambda: entrada.read(BLOQUE), b""):
            huella.update(bloque)
    return huella.hexdigest()


class _SoloHttps(urllib.request.HTTPRedirectHandler):
    """Sigue redirecciones solo hacia `https://` (Hugging Face redirige a su CDN)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001, ANN201, PLR0913
        if not str(newurl).startswith("https://"):
            raise urllib.error.URLError("redireccion fuera de https")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def copiar_acotado(origen: BinaryIO, salida: BinaryIO, maximo: int) -> int:
    """Copia por bloques leyendo como mucho `maximo + 1` bytes; si llega a pasarse, lanza `DescargaDemasiadoGrande`."""
    total = 0
    while True:
        bloque = origen.read(min(BLOQUE, maximo + 1 - total))
        if not bloque:
            return total
        total += len(bloque)
        if total > maximo:
            raise DescargaDemasiadoGrande(f"el cuerpo supera los {maximo} bytes del manifiesto")
        salida.write(bloque)


def descargar_https(url: str, destino: Path, maximo: int, *, tiempo: float = TIEMPO_MAXIMO_SEGUNDOS) -> None:
    """Escribe el cuerpo de `url` en `destino` sin pasar de `maximo` bytes; `tiempo` es la espera máxima de cada
    lectura del socket. Un `Content-Length` mayor que `maximo` aborta antes de leer."""
    solicitud = urllib.request.Request(url, headers={"User-Agent": AGENTE})
    with urllib.request.build_opener(_SoloHttps()).open(solicitud, timeout=tiempo) as respuesta:
        anunciado = respuesta.headers.get("Content-Length")
        if anunciado is not None and anunciado.strip().isdigit() and int(anunciado) > maximo:
            raise DescargaDemasiadoGrande(f"Content-Length {int(anunciado)} supera los {maximo} bytes del manifiesto")
        with destino.open("wb") as salida:
            copiar_acotado(respuesta, salida, maximo)


def _borrar(ruta: Path) -> None:
    try:
        ruta.unlink()
    except FileNotFoundError:
        pass


def asegurar(archivo: Archivo, carpeta: Path, *, descargar: Descargar = descargar_https) -> Resultado:
    """Deja `archivo` verificado en `carpeta` o explica por qué no; nunca deja un archivo sin verificar con su nombre."""
    carpeta.mkdir(parents=True, exist_ok=True)
    final = carpeta / archivo.destino
    if final.is_file() and final.stat().st_size == archivo.bytes and sha256_archivo(final) == archivo.sha256:
        return Resultado(archivo.destino, "presente", f"{archivo.destino} presente y verificado")
    temporal = final.with_name(f"{final.name}.tmp")
    _borrar(temporal)
    try:
        descargar(archivo.url, temporal, archivo.bytes)
    except DescargaDemasiadoGrande as exc:
        _borrar(temporal)
        _borrar(final)
        return Resultado(archivo.destino, "tamano_distinto", f"{archivo.destino}: {exc}")
    except (OSError, urllib.error.URLError, ValueError) as exc:
        _borrar(temporal)
        _borrar(final)
        return Resultado(archivo.destino, "sin_red",
                         f"no se pudo descargar {archivo.destino} de {archivo.url} ({type(exc).__name__}: {exc})")
    tamano = temporal.stat().st_size if temporal.is_file() else 0
    if tamano != archivo.bytes:
        _borrar(temporal)
        _borrar(final)
        return Resultado(archivo.destino, "tamano_distinto",
                         f"{archivo.destino}: la descarga tiene {tamano} bytes y el manifiesto exige {archivo.bytes}")
    huella = sha256_archivo(temporal)
    if huella != archivo.sha256:
        _borrar(temporal)
        _borrar(final)
        return Resultado(archivo.destino, "hash_distinto",
                         f"{archivo.destino}: la descarga tiene SHA-256 {huella} y el manifiesto exige {archivo.sha256}")
    os.replace(temporal, final)
    return Resultado(archivo.destino, "descargado", f"{archivo.destino} descargado ({archivo.bytes} bytes) y verificado")


def es_obligatoria(entorno: Mapping[str, str] | None = None) -> bool:
    """`QTPILLO_VOZ_OBLIGATORIA=1` equivale a `--obligatoria`."""
    valor = (os.environ if entorno is None else entorno).get("QTPILLO_VOZ_OBLIGATORIA", "")
    return valor.strip().lower() in VERDADEROS


def main(
    argv: Sequence[str] | None = None,
    *,
    descargar: Descargar = descargar_https,
    entorno: Mapping[str, str] | None = None,
) -> int:
    parser = argparse.ArgumentParser(description="Descarga y verifica la voz de QTPillo (Piper es_ES-carlfm-x_low).")
    parser.add_argument("--destino", type=Path, default=DESTINO, help="carpeta de los archivos (defecto services/api/modelos/voz)")
    parser.add_argument("--manifiesto", type=Path, default=MANIFIESTO, help="manifiesto (defecto services/api/voz.manifiesto.json)")
    parser.add_argument("--obligatoria", action="store_true", help="sale con 1 si la voz no queda disponible")
    args = parser.parse_args(argv)
    obligatoria = args.obligatoria or es_obligatoria(entorno)
    try:
        archivos = leer_manifiesto(args.manifiesto)
    except ErrorManifiesto as exc:
        print(f"descargar_voz: manifiesto invalido: {exc}", file=sys.stderr)
        return 2
    resultados = [asegurar(archivo, args.destino, descargar=descargar) for archivo in archivos]
    for resultado in resultados:
        print(f"descargar_voz: {resultado.mensaje}", file=sys.stdout if resultado.disponible else sys.stderr)
    if all(r.disponible for r in resultados):
        print(f"descargar_voz: voz lista en {args.destino} (QTPILLO_VOZ_MODELO={args.destino / archivos[0].destino})")
        return 0
    consejo = ("revisa la conexion a huggingface.co y vuelve a ejecutar el script, o copia a esa carpeta los archivos "
               "con el SHA-256 del manifiesto")
    if obligatoria:
        print(f"descargar_voz: ERROR: la voz es obligatoria y no quedo disponible; {consejo}.", file=sys.stderr)
        return 1
    print(f"descargar_voz: AVISO: la API arrancara sin voz (GET /v1/voz disponible false); {consejo}.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
