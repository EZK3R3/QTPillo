#!/usr/bin/env python3
"""Provisiona el codigo y los pesos de CAT-Net v2 fuera del runtime productivo.

Unica via de obtencion de codigo/pesos. Descarga a *staging*, verifica
tamano y SHA-256 de ambos artefactos y publica source+pesos como un unico
conjunto con rollback: si uno de los dos no verifica no se publica ninguno, y
un fallo a mitad de publicacion restaura el conjunto previo valido en vez de
dejarlo inconsistente. La extraccion del tarball rechaza enlaces, rutas
absolutas y `..` antes de escribir. Timeout de 120 s por descarga. Nunca
imprime URL, hash completo ni ruta absoluta: solo estado y hash abreviado.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]  # raíz del repo
MANIFIESTO_LOCAL = ROOT / "modelos" / "CATNET_MANIFIESTO.local.json"
SENTINELA = ROOT / "modelos" / "CATNET_MANIFIESTO.json"
SHIM = ROOT / "services" / "worker" / "runtime-catnet" / "catnet_shim.py"
MARCADOR_NOMBRE = ".catnet_source.json"
TIMEOUT_S = 120
REVISION = "331b8059c3f55efec1d9075de79dd153413f2061"


class ProvisionIncompleta(RuntimeError):
    pass


def _hash_abreviado(ruta: Path) -> str:
    digest = hashlib.sha256()
    with open(ruta, "rb") as fh:
        for bloque in iter(lambda: fh.read(65536), b""):
            digest.update(bloque)
    return digest.hexdigest()[:16] + "…"


def _sha256(ruta: Path) -> str:
    digest = hashlib.sha256()
    with open(ruta, "rb") as fh:
        for bloque in iter(lambda: fh.read(65536), b""):
            digest.update(bloque)
    return digest.hexdigest()


def _descargar(url: str, destino: Path) -> None:
    with urllib.request.urlopen(url, timeout=TIMEOUT_S) as respuesta, open(destino, "wb") as fh:
        shutil.copyfileobj(respuesta, fh)


def _leer_manifiesto(ruta: Path | None = None) -> dict:
    ruta = MANIFIESTO_LOCAL if ruta is None else ruta
    if not ruta.is_file():
        raise ProvisionIncompleta("manifiesto local ausente")
    try:
        datos = json.loads(ruta.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise ProvisionIncompleta("manifiesto local ilegible") from exc
    requeridos = (
        "revision_codigo", "fuente_codigo_url", "codigo_sha256",
        "pesos_url", "pesos_sha256", "pesos_tamano_bytes", "shim_sha256",
        "licencia_codigo", "licencia_pesos", "evidencia_licencia",
        "aprobador", "aprobado_en",
    )
    for clave in requeridos:
        if not datos.get(clave):
            raise ProvisionIncompleta("manifiesto local incompleto")
    if datos["revision_codigo"] != REVISION:
        raise ProvisionIncompleta("revision no autorizada")
    return datos


def _verificar(artefacto: Path, sha_esperado: str, tamano: int | None = None) -> bool:
    if not artefacto.is_file():
        return False
    if tamano is not None and artefacto.stat().st_size != tamano:
        return False
    return _sha256(artefacto) == sha_esperado


def _verificar_shim(shim: Path, sha_esperado: str) -> bool:
    """El shim es código propio versionado: se atesta por SHA en el manifiesto."""
    return shim.is_file() and _sha256(shim) == sha_esperado


def _marcador_valido(source_dir: Path, datos: dict) -> bool:
    ruta = source_dir / MARCADOR_NOMBRE
    if not ruta.is_file():
        return False
    try:
        marcador = json.loads(ruta.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return False
    return (marcador.get("revision_codigo") == datos["revision_codigo"]
            and marcador.get("codigo_sha256") == datos["codigo_sha256"])


def _escribir_marcador(source_dir: Path, datos: dict) -> None:
    (source_dir / MARCADOR_NOMBRE).write_text(
        json.dumps({"revision_codigo": datos["revision_codigo"],
                    "codigo_sha256": datos["codigo_sha256"]},
                   sort_keys=True) + "\n",
        encoding="utf-8",
    )


def _extraer_seguro(archivo: tarfile.TarFile, destino_dir: Path) -> None:
    """Extrae solo miembros regulares dentro del staging.

    Rechaza symlinks/hardlinks, rutas absolutas y `..` *antes* de escribir. Usa
    `filter="data"` cuando el interprete lo soporta; si no, la validacion
    explicita previa es la barrera.
    """
    raiz = destino_dir.resolve()
    raiz_str = str(raiz) + os.sep
    miembros = archivo.getmembers()
    if not miembros:
        raise ProvisionIncompleta("tarball sin archivos")
    for miembro in miembros:
        if miembro.issym() or miembro.islnk():
            raise ProvisionIncompleta("tarball con enlaces")
        if not (miembro.isfile() or miembro.isdir()):
            raise ProvisionIncompleta("tarball con miembros no soportados")
        nombre = miembro.name
        if not nombre or os.path.isabs(nombre) or nombre.startswith(("/", "\\")):
            raise ProvisionIncompleta("tarball con rutas absolutas")
        if ".." in Path(nombre).parts:
            raise ProvisionIncompleta("tarball con rutas inseguras")
        resuelto = (destino_dir / nombre).resolve()
        if resuelto != raiz and not str(resuelto).startswith(raiz_str):
            raise ProvisionIncompleta("tarball con rutas inseguras")
    try:
        archivo.extractall(destino_dir, filter="data")
    except TypeError:  # interpretes sin soporte de `filter=`
        archivo.extractall(destino_dir)


def _publicar_conjunto(*, out_dir: Path, source_dir: Path, source_tmp: Path,
                       pesos: Path, pesos_staging: Path) -> None:
    """Publica source+pesos como un unico conjunto, con rollback del previo.

    No destruye el conjunto vivo antes de que el reemplazo este listo: lo aparta
    a un respaldo y restaura si la publicacion falla a mitad. Un fallo intermedio
    nunca deja source y pesos de revisiones distintas ni pierde el set previo.
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    respaldo = Path(tempfile.mkdtemp(prefix="catnet-respaldo-", dir=str(out_dir.parent)))
    prev_source = source_dir.exists()
    prev_pesos = pesos.exists()
    nuevo_source = False
    nuevo_pesos = False
    try:
        if prev_source:
            shutil.move(str(source_dir), str(respaldo / "source"))
        if prev_pesos:
            shutil.move(str(pesos), str(respaldo / "pesos"))
        shutil.move(str(source_tmp), str(source_dir))
        nuevo_source = True
        shutil.move(str(pesos_staging), str(pesos))
        nuevo_pesos = True
    except BaseException:
        if nuevo_pesos and pesos.exists():
            if pesos.is_dir():
                shutil.rmtree(pesos, ignore_errors=True)
            else:
                pesos.unlink(missing_ok=True)
        if nuevo_source and source_dir.exists():
            shutil.rmtree(source_dir, ignore_errors=True)
        if prev_source and (respaldo / "source").exists():
            shutil.move(str(respaldo / "source"), str(source_dir))
        if prev_pesos and (respaldo / "pesos").exists():
            shutil.move(str(respaldo / "pesos"), str(pesos))
        shutil.rmtree(respaldo, ignore_errors=True)
        raise
    shutil.rmtree(respaldo, ignore_errors=True)


def provisionar(*, out_dir: Path, source_dir: Path, pesos: Path, shim: Path,
                manifiesto: Path | None = None) -> None:
    datos = _leer_manifiesto(manifiesto)
    # El shim atestado es precondición absoluta: sin él no se publica nada.
    if not _verificar_shim(shim, datos["shim_sha256"]):
        raise ProvisionIncompleta("shim no verifica")
    # Idempotencia: un conjunto previo valido no se reemplaza.
    if (
        _verificar(pesos, datos["pesos_sha256"], int(datos["pesos_tamano_bytes"]))
        and _marcador_valido(source_dir, datos)
    ):
        print("CAT-Net ya provisionado y verificado; sin cambios")
        return

    staging = Path(tempfile.mkdtemp(prefix="catnet-staging-", dir=str(out_dir.parent)))
    try:
        tarball = staging / "catnet.tar.gz"
        pesos_staging = staging / "CAT_full_v2.pth.tar"
        _descargar(datos["fuente_codigo_url"], tarball)
        if _sha256(tarball) != datos["codigo_sha256"]:
            raise ProvisionIncompleta("codigo no verifica")
        _descargar(datos["pesos_url"], pesos_staging)
        if not _verificar(pesos_staging, datos["pesos_sha256"], int(datos["pesos_tamano_bytes"])):
            raise ProvisionIncompleta("pesos no verifican")

        source_tmp = staging / "source"
        source_tmp.mkdir()
        with tarfile.open(tarball) as archivo:
            _extraer_seguro(archivo, source_tmp)
        _escribir_marcador(source_tmp, datos)

        # Publicacion transaccional del conjunto: ambos ya verificaron.
        _publicar_conjunto(
            out_dir=out_dir, source_dir=source_dir, source_tmp=source_tmp,
            pesos=pesos, pesos_staging=pesos_staging,
        )
        print("CAT-Net provisionado y verificado (sha=%s)" % _hash_abreviado(pesos))
    finally:
        shutil.rmtree(staging, ignore_errors=True)


def check_only(*, source_dir: Path, pesos: Path, shim: Path,
               manifiesto: Path | None = None) -> int:
    datos = _leer_manifiesto(manifiesto)
    ok_pesos = _verificar(pesos, datos["pesos_sha256"], int(datos["pesos_tamano_bytes"]))
    ok_source = _marcador_valido(source_dir, datos)
    ok_shim = _verificar_shim(shim, datos["shim_sha256"])
    if ok_pesos and ok_source and ok_shim:
        print("CAT-Net listo: shim, codigo y pesos verificados")
        return 0
    print("CAT-Net no provisionado o no verificado")
    return 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check-only", action="store_true")
    parser.add_argument("--provision", action="store_true")
    parser.add_argument("--out-dir", default=str(ROOT / "modelos"))
    parser.add_argument("--source-dir", default=str(ROOT / "modelos" / "CAT-Net"))
    parser.add_argument("--pesos", default=str(ROOT / "modelos" / "CAT_full_v2.pth.tar"))
    parser.add_argument("--shim", default=str(SHIM))
    parser.add_argument("--manifiesto", default=str(MANIFIESTO_LOCAL))
    args = parser.parse_args()
    out_dir = Path(args.out_dir)
    source_dir = Path(args.source_dir)
    pesos = Path(args.pesos)
    shim = Path(args.shim)
    manifiesto = Path(args.manifiesto)
    try:
        if args.check_only:
            return check_only(source_dir=source_dir, pesos=pesos, shim=shim,
                              manifiesto=manifiesto)
        if args.provision:
            provisionar(out_dir=out_dir, source_dir=source_dir, pesos=pesos,
                        shim=shim, manifiesto=manifiesto)
            return 0
    except ProvisionIncompleta as exc:
        print(f"provision incompleta: {exc}", file=sys.stderr)
        return 2
    except Exception:  # noqa: BLE001 — nunca se filtran URLs/hashes completos
        print("provision fallida", file=sys.stderr)
        return 2
    parser.error("indique --check-only o --provision")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
