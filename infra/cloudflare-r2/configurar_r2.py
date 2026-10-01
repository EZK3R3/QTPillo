#!/usr/bin/env python3
"""Reproduce y verifica el bucket R2 del dataset de entrenamiento: privado, con su ciclo de vida y sin dominio público.

La vía principal para crear y configurar el bucket es el MCP oficial de Cloudflare con OAuth (README); esta
herramienta aplica el MISMO estado deseado por la API REST y detecta la deriva, de modo que un ``--dry-run`` contra
el bucket configurado por el MCP responde «sin cambios».

Qué garantiza
- Solo actúa sobre la cuenta del reto. ``CLOUDFLARE_ACCOUNT_ID`` debe estar en ``QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS``
  (por defecto, solo ``d5f83dc75ccae7b62e94b7f9311641fe``); si no, termina con código 2 antes de abrir la red.
- Estado deseado (constantes de este archivo, el mismo que dejó el MCP):
  bucket ``R2_BUCKET`` en ``R2_LOCATION_HINT`` (por defecto ``enam``), clase ``Standard``, jurisdicción ``default``;
  ciclo de vida con exactamente cinco reglas: ``casos-395d`` (``casos/``), ``fotos-395d`` (``fotos/``) y
  ``manifiestos-395d`` (``manifiestos/``) borran a los 34 128 000 s (395 días, el plazo del expediente más el margen
  de retiro), ``comprobaciones-1d`` (``comprobaciones/``) a los 86 400 s y ``multipart-1d`` (sin prefijo) aborta las
  subidas multiparte incompletas a los 86 400 s; ``control/`` no expira (huella de la sal del seudónimo);
  dominio público r2.dev desactivado; sin dominios personalizados ni CORS.
- Idempotente: GET de cada parte → diff → solo lo que cambia (POST del bucket, PUT del ciclo de vida, PUT del
  dominio administrado, DELETE de CORS) → GET de comprobación. Una segunda corrida dice «sin cambios».
- Lo que no puede corregir sin destruir (ubicación, clase o jurisdicción de un bucket existente, un dominio
  personalizado) lo informa como deriva y termina con 1 sin tocarlo.
- Nunca muestra el token: no llega a stdout, stderr, al respaldo, a un ``repr`` ni a un mensaje de error.
- Antes de modificar deja un respaldo JSON sin secretos con el estado previo, fuera del repositorio (por defecto en
  el directorio temporal del usuario).
- ``--comprobar-s3`` no usa la API REST: delega en ``python -m qtpillo_worker.exportar_dataset_cli --comprobar``
  (PUT, HEAD y DELETE de un objeto de prueba con el token de objetos del worker).

API REST de Cloudflare (base ``https://api.cloudflare.com/client/v4``; rutas verificadas en
https://developers.cloudflare.com/api/resources/r2/ y en la OpenAPI de Cloudflare):
    GET  /accounts/{account_id}/r2/buckets/{bucket_name}                 bucket (404, código 10006, si no existe)
    POST /accounts/{account_id}/r2/buckets                               {name, locationHint, storageClass}
    GET  /accounts/{account_id}/r2/buckets/{bucket_name}/lifecycle       result.rules
    PUT  /accounts/{account_id}/r2/buckets/{bucket_name}/lifecycle       {rules}: REEMPLAZA todas las reglas
    GET  /accounts/{account_id}/r2/buckets/{bucket_name}/domains/managed result.enabled (r2.dev)
    PUT  /accounts/{account_id}/r2/buckets/{bucket_name}/domains/managed {enabled: false}
    GET  /accounts/{account_id}/r2/buckets/{bucket_name}/domains/custom  result.domains
    GET  /accounts/{account_id}/r2/buckets/{bucket_name}/cors            result.rules (404, código 10059, si no hay)
    DELETE /accounts/{account_id}/r2/buckets/{bucket_name}/cors
Endpoint S3 de los objetos (lo usa el worker, no esta herramienta): ``https://<account_id>.r2.cloudflarestorage.com``,
región ``auto``.

Uso
    configurar_r2.py [--dry-run] [--respaldo RUTA]
    configurar_r2.py --comprobar-s3

Entorno: ``CLOUDFLARE_API_TOKEN`` (token de cuenta con «Workers R2 Storage Write»), ``CLOUDFLARE_ACCOUNT_ID`` y
``R2_BUCKET`` (``source scripts/entorno.sh cloudflare``). Opcionales: ``R2_LOCATION_HINT``,
``QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS``. ``--comprobar-s3`` usa en cambio ``R2_ACCESS_KEY_ID`` y
``R2_SECRET_ACCESS_KEY`` (perfil ``worker`` o ``cloudflare``).

Códigos de salida: 0 aplicado, sin cambios o dry-run · 1 fallo remoto, de comprobación o deriva no corregible ·
2 guarda o uso (sin red).
"""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Any

import httpx

CUENTA_POR_DEFECTO = "d5f83dc75ccae7b62e94b7f9311641fe"
PATRON_CUENTA = re.compile(r"^[0-9a-f]{32}$")
PATRON_BUCKET = re.compile(r"^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")
UBICACIONES = ("apac", "eeur", "enam", "weur", "wnam", "oc")
UBICACION_POR_DEFECTO = "enam"
CLASE_ALMACENAMIENTO = "Standard"
JURISDICCION = "default"
API_BASE = "https://api.cloudflare.com/client/v4"
TIEMPO_ESPERA_S = 30.0
AGENTE = "qtpillo-configurar-r2"
CODIGO_BUCKET_INEXISTENTE = 10006
CODIGO_SIN_CORS = 10059

SEGUNDOS_395_DIAS = 395 * 86400  # 34 128 000
SEGUNDOS_1_DIA = 86400

# Ciclo de vida deseado, en el orden en que se envía (el PUT reemplaza todas las reglas del bucket).
REGLAS_DESEADAS: tuple[dict[str, Any], ...] = (
    {"id": "casos-395d", "enabled": True, "conditions": {"prefix": "casos/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": SEGUNDOS_395_DIAS}}},
    {"id": "fotos-395d", "enabled": True, "conditions": {"prefix": "fotos/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": SEGUNDOS_395_DIAS}}},
    {"id": "manifiestos-395d", "enabled": True, "conditions": {"prefix": "manifiestos/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": SEGUNDOS_395_DIAS}}},
    {"id": "comprobaciones-1d", "enabled": True, "conditions": {"prefix": "comprobaciones/"},
     "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": SEGUNDOS_1_DIA}}},
    {"id": "multipart-1d", "enabled": True, "conditions": {"prefix": ""},
     "abortMultipartUploadsTransition": {"condition": {"type": "Age", "maxAge": SEGUNDOS_1_DIA}}},
)

CODIGO_OK = 0
CODIGO_FALLO = 1
CODIGO_GUARDA = 2

TransporteHttp = httpx.BaseTransport | None


class ErrorGuarda(Exception):
    """Entorno, argumentos o respaldo fuera de las guardas: código 2, antes de cualquier escritura remota."""

    codigo = CODIGO_GUARDA


class ErrorRemoto(Exception):
    """Fallo de la API, de la red, de la comprobación posterior o deriva no corregible: código 1."""

    codigo = CODIGO_FALLO


class Secreto:
    """Valor sensible que nunca se muestra: ``str``, ``repr`` y ``format`` devuelven «(definida)»."""

    __slots__ = ("_valor",)

    def __init__(self, valor: str) -> None:
        self._valor = valor

    def revelar(self) -> str:
        return self._valor

    def __str__(self) -> str:
        return "(definida)"

    def __repr__(self) -> str:
        return "Secreto('(definida)')"

    def __format__(self, especificacion: str) -> str:
        return format(str(self), especificacion)


# -----------------------------------------------------------------------------
# Entorno y guardas (sin red)
# -----------------------------------------------------------------------------
@dataclass(frozen=True)
class Entorno:
    cuenta: str
    bucket: str
    ubicacion: str
    token: Secreto


def cuentas_permitidas(entorno: Mapping[str, str]) -> frozenset[str]:
    crudo = (entorno.get("QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS") or CUENTA_POR_DEFECTO).strip()
    cuentas = frozenset(c.strip() for c in crudo.split(",") if c.strip())
    if not cuentas or any(not PATRON_CUENTA.match(c) for c in cuentas):
        raise ErrorGuarda("QTPILLO_CLOUDFLARE_CUENTAS_PERMITIDAS: cada cuenta son 32 caracteres hexadecimales")
    return cuentas


def _una_linea(nombre: str, valor: str | None) -> str:
    texto = (valor or "").strip()
    if any(c in texto for c in "\r\n\x00"):
        raise ErrorGuarda(f"{nombre} no puede contener saltos de línea")
    return texto


def leer_entorno(entorno: Mapping[str, str]) -> Entorno:
    """Valida cuenta, bucket, ubicación y token. Nombra lo que falta, nunca un valor."""
    nombres = ("CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "R2_BUCKET")
    valores = {nombre: _una_linea(nombre, entorno.get(nombre)) for nombre in nombres}
    faltan = [nombre for nombre in nombres if not valores[nombre]]
    if faltan:
        raise ErrorGuarda(f"faltan variables de entorno: {' '.join(faltan)} (source scripts/entorno.sh cloudflare)")
    cuenta = valores["CLOUDFLARE_ACCOUNT_ID"]
    if not PATRON_CUENTA.match(cuenta):
        raise ErrorGuarda("CLOUDFLARE_ACCOUNT_ID debe ser el identificador de 32 caracteres hexadecimales")
    if cuenta not in cuentas_permitidas(entorno):
        raise ErrorGuarda("CLOUDFLARE_ACCOUNT_ID no está entre las cuentas permitidas: se detiene sin conectar")
    bucket = valores["R2_BUCKET"]
    if not PATRON_BUCKET.match(bucket):
        raise ErrorGuarda("R2_BUCKET debe ser un nombre de bucket de R2 (3-63: minúsculas, dígitos, guiones)")
    ubicacion = _una_linea("R2_LOCATION_HINT", entorno.get("R2_LOCATION_HINT")).lower() or UBICACION_POR_DEFECTO
    if ubicacion not in UBICACIONES:
        raise ErrorGuarda(f"R2_LOCATION_HINT debe ser uno de {', '.join(UBICACIONES)}")
    return Entorno(cuenta, bucket, ubicacion, Secreto(valores["CLOUDFLARE_API_TOKEN"]))


# -----------------------------------------------------------------------------
# Estado deseado y comparación
# -----------------------------------------------------------------------------
def _condicion(transicion: Any) -> tuple[str, int] | None:
    if not isinstance(transicion, Mapping):
        return None
    condicion = transicion.get("condition")
    if not isinstance(condicion, Mapping):
        return None
    try:
        return str(condicion.get("type")), int(condicion.get("maxAge"))
    except (TypeError, ValueError):
        return str(condicion.get("type")), -1


def regla_normalizada(regla: Mapping[str, Any]) -> tuple[Any, ...]:
    """Forma comparable de una regla: lo que el remoto puede omitir (prefijo vacío, listas vacías) cuenta igual."""
    condiciones = regla.get("conditions") if isinstance(regla.get("conditions"), Mapping) else {}
    transiciones = regla.get("storageClassTransitions") or []
    return (
        str(regla.get("id") or ""),
        bool(regla.get("enabled")),
        str(condiciones.get("prefix") or ""),
        _condicion(regla.get("deleteObjectsTransition")),
        _condicion(regla.get("abortMultipartUploadsTransition")),
        json.dumps(transiciones, sort_keys=True),
    )


def reglas_iguales(remotas: Sequence[Mapping[str, Any]], deseadas: Sequence[Mapping[str, Any]] = REGLAS_DESEADAS) -> bool:
    return sorted(map(regla_normalizada, remotas)) == sorted(map(regla_normalizada, deseadas))


def describir_regla(regla: Mapping[str, Any]) -> str:
    identificador, activa, prefijo, borrar, abortar, _ = regla_normalizada(regla)
    partes = [identificador or "(sin id)", f"prefijo={prefijo or '(todo)'}"]
    if borrar:
        partes.append(f"borrar a {borrar[1]} s")
    if abortar:
        partes.append(f"multiparte a {abortar[1]} s")
    if not activa:
        partes.append("inactiva")
    return " ".join(partes)


@dataclass
class EstadoRemoto:
    bucket: dict[str, Any] | None
    reglas: list[dict[str, Any]] = field(default_factory=list)
    dominio_administrado: bool | None = None
    dominios_personalizados: list[str] = field(default_factory=list)
    cors: list[Any] = field(default_factory=list)


@dataclass
class Plan:
    crear_bucket: bool = False
    poner_reglas: bool = False
    desactivar_dominio: bool = False
    borrar_cors: bool = False
    derivas: list[str] = field(default_factory=list)
    lineas: list[str] = field(default_factory=list)

    @property
    def cambios(self) -> list[str]:
        return [nombre for nombre, activo in (("bucket", self.crear_bucket), ("ciclo_de_vida", self.poner_reglas),
                                              ("dominio_r2_dev", self.desactivar_dominio), ("cors", self.borrar_cors))
                if activo]


def planificar(entorno: Entorno, remoto: EstadoRemoto) -> Plan:
    plan = Plan()
    if remoto.bucket is None:
        plan.crear_bucket = plan.poner_reglas = True
        plan.lineas.append(f"bucket {entorno.bucket}: no existe -> crear ({entorno.ubicacion}, {CLASE_ALMACENAMIENTO})")
        plan.lineas.append(f"ciclo de vida: -> {len(REGLAS_DESEADAS)} reglas")
        return plan
    ubicacion = str(remoto.bucket.get("location") or "").lower()
    if ubicacion and ubicacion != entorno.ubicacion:
        plan.derivas.append(f"ubicación {ubicacion} distinta de la deseada {entorno.ubicacion} (no se cambia en un bucket existente)")
    clase = str(remoto.bucket.get("storage_class") or CLASE_ALMACENAMIENTO)
    if clase != CLASE_ALMACENAMIENTO:
        plan.derivas.append(f"clase {clase} distinta de {CLASE_ALMACENAMIENTO}")
    jurisdiccion = str(remoto.bucket.get("jurisdiction") or JURISDICCION)
    if jurisdiccion != JURISDICCION:
        plan.derivas.append(f"jurisdicción {jurisdiccion} distinta de {JURISDICCION}")
    if not reglas_iguales(remoto.reglas):
        plan.poner_reglas = True
        antes = "; ".join(describir_regla(r) for r in remoto.reglas) or "(ninguna)"
        plan.lineas.append(f"ciclo de vida: {antes} -> {len(REGLAS_DESEADAS)} reglas deseadas")
    if remoto.dominio_administrado is not False:
        plan.desactivar_dominio = True
        plan.lineas.append(f"dominio r2.dev: {'activo' if remoto.dominio_administrado else 'desconocido'} -> desactivado")
    if remoto.cors:
        plan.borrar_cors = True
        plan.lineas.append(f"CORS: {len(remoto.cors)} regla(s) -> ninguna")
    for dominio in remoto.dominios_personalizados:
        plan.derivas.append(f"dominio personalizado {dominio}: retirar en el panel (no se borra desde aquí)")
    return plan


# -----------------------------------------------------------------------------
# API REST de Cloudflare
# -----------------------------------------------------------------------------
def redactar(texto: str, secretos: Iterable[Secreto]) -> str:
    """Primera línea, sin ningún valor secreto y acotada a 300 caracteres."""
    limpio = (texto.splitlines() or [""])[0]
    for secreto in secretos:
        valor = secreto.revelar()
        if valor:
            limpio = limpio.replace(valor, "***")
    return limpio[:300]


@dataclass(frozen=True)
class Respuesta:
    estado: int
    codigos: tuple[int, ...]
    resultado: Any
    detalle: str


class ClienteCloudflare:
    """Las rutas de R2 de un bucket. El token solo viaja en la cabecera a api.cloudflare.com."""

    def __init__(self, entorno: Entorno, transporte: TransporteHttp = None) -> None:
        self._entorno = entorno
        self._base = f"/accounts/{entorno.cuenta}/r2/buckets"
        self._http = httpx.Client(
            base_url=API_BASE, transport=transporte, timeout=TIEMPO_ESPERA_S, follow_redirects=False,
            headers={"Authorization": f"Bearer {entorno.token.revelar()}", "Accept": "application/json",
                     "User-Agent": AGENTE},
        )

    def __enter__(self) -> ClienteCloudflare:
        return self

    def __exit__(self, *_: object) -> None:
        self._http.close()

    def __repr__(self) -> str:
        return f"ClienteCloudflare(cuenta={self._entorno.cuenta!r}, bucket={self._entorno.bucket!r})"

    def _enviar(self, metodo: str, ruta: str, *, aceptar: tuple[int, ...] = (), **argumentos: Any) -> Respuesta:
        etiqueta = f"{metodo} r2/buckets{ruta.removeprefix(self._base) or '/'}"
        try:
            respuesta = self._http.request(metodo, ruta, **argumentos)
        except httpx.HTTPError as exc:
            raise ErrorRemoto(f"{etiqueta}: {type(exc).__name__}") from None
        try:
            datos = respuesta.json() if respuesta.content else {}
        except ValueError:
            datos = {}
        errores = datos.get("errors") if isinstance(datos, dict) else None
        codigos = tuple(int(e.get("code")) for e in errores or [] if isinstance(e, dict) and str(e.get("code", "")).isdigit())
        detalle = "; ".join(str(e.get("message", "")) for e in errores or [] if isinstance(e, dict))
        resultado = Respuesta(respuesta.status_code, codigos, datos.get("result") if isinstance(datos, dict) else None,
                              redactar(detalle, [self._entorno.token]))
        if 300 <= respuesta.status_code < 400:
            raise ErrorRemoto(f"{etiqueta}: HTTP {respuesta.status_code} (redirección no admitida)")
        if respuesta.status_code >= 400 and respuesta.status_code not in aceptar:
            raise ErrorRemoto(f"{etiqueta} {respuesta.status_code}: {resultado.detalle or 'sin detalle'}")
        if respuesta.status_code < 300 and isinstance(datos, dict) and datos.get("success") is False:
            raise ErrorRemoto(f"{etiqueta}: success=false {resultado.detalle}")
        return resultado

    def _ruta(self, sufijo: str = "") -> str:
        return f"{self._base}/{self._entorno.bucket}{sufijo}"

    def leer_bucket(self) -> dict[str, Any] | None:
        respuesta = self._enviar("GET", self._ruta(), aceptar=(404,))
        if respuesta.estado == 404:
            if respuesta.codigos and CODIGO_BUCKET_INEXISTENTE not in respuesta.codigos:
                raise ErrorRemoto(f"GET r2/buckets/: 404 inesperado: {respuesta.detalle}")
            return None
        return respuesta.resultado if isinstance(respuesta.resultado, dict) else {}

    def crear_bucket(self) -> None:
        self._enviar("POST", self._base, json={"name": self._entorno.bucket, "locationHint": self._entorno.ubicacion,
                                               "storageClass": CLASE_ALMACENAMIENTO})

    def leer_reglas(self) -> list[dict[str, Any]]:
        resultado = self._enviar("GET", self._ruta("/lifecycle")).resultado
        reglas = resultado.get("rules") if isinstance(resultado, dict) else None
        return [r for r in reglas or [] if isinstance(r, dict)]

    def poner_reglas(self) -> None:
        self._enviar("PUT", self._ruta("/lifecycle"), json={"rules": [dict(r) for r in REGLAS_DESEADAS]})

    def leer_dominio_administrado(self) -> bool | None:
        resultado = self._enviar("GET", self._ruta("/domains/managed")).resultado
        if isinstance(resultado, dict) and isinstance(resultado.get("enabled"), bool):
            return resultado["enabled"]
        return None

    def desactivar_dominio_administrado(self) -> None:
        self._enviar("PUT", self._ruta("/domains/managed"), json={"enabled": False})

    def leer_dominios_personalizados(self) -> list[str]:
        resultado = self._enviar("GET", self._ruta("/domains/custom")).resultado
        dominios = resultado.get("domains") if isinstance(resultado, dict) else None
        return [str(d.get("domain")) for d in dominios or [] if isinstance(d, dict) and d.get("domain")]

    def leer_cors(self) -> list[Any]:
        respuesta = self._enviar("GET", self._ruta("/cors"), aceptar=(404,))
        if respuesta.estado == 404:
            if respuesta.codigos and CODIGO_SIN_CORS not in respuesta.codigos:
                raise ErrorRemoto(f"GET r2/buckets/cors: 404 inesperado: {respuesta.detalle}")
            return []
        reglas = respuesta.resultado.get("rules") if isinstance(respuesta.resultado, dict) else None
        return list(reglas or [])

    def borrar_cors(self) -> None:
        self._enviar("DELETE", self._ruta("/cors"))

    def leer_estado(self) -> EstadoRemoto:
        bucket = self.leer_bucket()
        if bucket is None:
            return EstadoRemoto(bucket=None)
        return EstadoRemoto(bucket=bucket, reglas=self.leer_reglas(),
                            dominio_administrado=self.leer_dominio_administrado(),
                            dominios_personalizados=self.leer_dominios_personalizados(), cors=self.leer_cors())


# -----------------------------------------------------------------------------
# Respaldo (sin secretos, fuera del repositorio)
# -----------------------------------------------------------------------------
def raiz_del_repositorio() -> Path:
    return Path(__file__).resolve().parents[2]


def raiz_git(directorio: Path) -> Path | None:
    """Raíz del árbol de trabajo git que contiene ``directorio``; None si no hay git o no es un repositorio."""
    try:
        resultado = subprocess.run(["git", "-C", str(directorio), "rev-parse", "--show-toplevel"],
                                   capture_output=True, text=True, check=False, timeout=15)
    except (OSError, subprocess.SubprocessError):
        return None
    if resultado.returncode != 0 or not resultado.stdout.strip():
        return None
    return Path(resultado.stdout.strip()).resolve()


def ruta_respaldo(argumento: str | None, raiz: Path, entorno: Entorno, ahora: dt.datetime, *,
                  repositorio: Callable[[Path], Path | None] = raiz_git) -> Path:
    """Archivo del respaldo: fuera del repositorio y de cualquier árbol git; nunca sobreescribe uno existente."""
    nombre = f"qtpillo-r2-respaldo-{entorno.bucket}-{ahora.strftime('%Y%m%dT%H%M%SZ')}.json"
    if argumento:
        ruta = Path(argumento).expanduser().resolve()
        if ruta.is_dir():
            ruta = ruta / nombre
    else:
        ruta = Path(tempfile.gettempdir()).resolve() / nombre
    raiz = raiz.resolve()
    if ruta == raiz or raiz in ruta.parents:
        raise ErrorGuarda("--respaldo dentro del repositorio: el respaldo va fuera (por defecto, el directorio temporal)")
    if ruta.exists():
        raise ErrorGuarda("--respaldo: el archivo ya existe; elegir otro nombre o una carpeta")
    if not ruta.parent.is_dir():
        raise ErrorGuarda("--respaldo: la carpeta destino no existe")
    if repositorio(ruta.parent) is not None:
        raise ErrorGuarda("--respaldo dentro de un árbol git: elegir una carpeta fuera de cualquier repositorio")
    return ruta


def escribir_respaldo(ruta: Path, entorno: Entorno, remoto: EstadoRemoto, ahora: dt.datetime) -> None:
    datos = {
        "herramienta": "infra/cloudflare-r2/configurar_r2.py",
        "cuenta": entorno.cuenta,
        "bucket": entorno.bucket,
        "creado_en": ahora.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "nota": "Estado previo del bucket, para revertir con la API o el MCP. Sin secretos.",
        "estado": {"bucket": remoto.bucket, "ciclo_de_vida": remoto.reglas,
                   "dominio_r2_dev_activo": remoto.dominio_administrado,
                   "dominios_personalizados": remoto.dominios_personalizados, "cors": remoto.cors},
    }
    try:
        descriptor = os.open(ruta, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise ErrorGuarda("--respaldo: el archivo ya existe; no se envió ningún cambio") from None
    with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as archivo:
        json.dump(datos, archivo, ensure_ascii=False, indent=2)
        archivo.write("\n")


# -----------------------------------------------------------------------------
# Ejecución
# -----------------------------------------------------------------------------
def construir_argumentos() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="configurar_r2.py",
        description="Reproduce el bucket R2 del dataset (privado, ciclo de vida, sin r2.dev ni CORS) y verifica la "
        "deriva. Nunca imprime el token.")
    parser.add_argument("--dry-run", action="store_true", help="muestra el diff (GET) sin cambios ni respaldo")
    parser.add_argument("--respaldo", default=None,
                        help="archivo o carpeta del respaldo previo, fuera del repositorio (por defecto, el temporal)")
    parser.add_argument("--comprobar-s3", action="store_true",
                        help="solo comprueba el token de objetos con exportar_dataset_cli --comprobar (sin API REST)")
    return parser


def comprobar_s3_por_defecto(entorno: Mapping[str, str]) -> int:
    """``python -m qtpillo_worker.exportar_dataset_cli --comprobar`` con el mismo entorno; hereda stdout y stderr."""
    resultado = subprocess.run([sys.executable, "-m", "qtpillo_worker.exportar_dataset_cli", "--comprobar"],
                               env=dict(entorno), check=False)
    return resultado.returncode if resultado.returncode in (CODIGO_OK, CODIGO_FALLO, CODIGO_GUARDA) else CODIGO_FALLO


def ejecutar(args: argparse.Namespace, entorno: Entorno, respaldo: Path | None, registrar: Callable[[str], None],
             transporte: TransporteHttp, ahora: dt.datetime) -> dict[str, Any]:
    resumen: dict[str, Any] = {"cuenta": entorno.cuenta, "bucket": entorno.bucket,
                               "modo": "dry-run" if args.dry_run else "aplicar", "cambios": [], "aplicados": [],
                               "derivas": [], "respaldo": None}
    with ClienteCloudflare(entorno, transporte) as cliente:
        remoto = cliente.leer_estado()
        plan = planificar(entorno, remoto)
        resumen["cambios"], resumen["derivas"] = plan.cambios, plan.derivas
        for linea in plan.lineas:
            registrar(f"  {linea}")
        for deriva in plan.derivas:
            registrar(f"  deriva: {deriva}")
        if not plan.cambios:
            registrar("sin cambios" if not plan.derivas else "sin cambios aplicables")
            if plan.derivas and not args.dry_run:
                raise ErrorRemoto(f"deriva no corregible: {'; '.join(plan.derivas)}")
            return resumen
        if args.dry_run:
            registrar("dry-run: sin cambios ni respaldo")
            return resumen

        assert respaldo is not None
        escribir_respaldo(respaldo, entorno, remoto, ahora)
        resumen["respaldo"] = str(respaldo)
        registrar(f"respaldo sin secretos: {respaldo}")
        if plan.crear_bucket:
            cliente.crear_bucket()
            resumen["aplicados"].append("bucket")
            registrar("POST bucket enviado")
        if plan.poner_reglas:
            cliente.poner_reglas()
            resumen["aplicados"].append("ciclo_de_vida")
            registrar("PUT ciclo de vida enviado")
        if plan.desactivar_dominio or plan.crear_bucket:
            cliente.desactivar_dominio_administrado()
            if "dominio_r2_dev" not in resumen["aplicados"]:
                resumen["aplicados"].append("dominio_r2_dev")
            registrar("PUT dominio r2.dev desactivado")
        if plan.borrar_cors:
            cliente.borrar_cors()
            resumen["aplicados"].append("cors")
            registrar("DELETE CORS enviado")

        final = cliente.leer_estado()
        pendientes = planificar(entorno, final)
        if pendientes.cambios:
            raise ErrorRemoto(f"el remoto no refleja {', '.join(pendientes.cambios)}; se detiene")
        registrar("comprobado con GET: el bucket coincide con el estado deseado")
        if pendientes.derivas:
            raise ErrorRemoto(f"deriva no corregible: {'; '.join(pendientes.derivas)}")
    return resumen


def main(
    argv: list[str] | None = None,
    entorno: Mapping[str, str] | None = None,
    stdout: IO[str] | None = None,
    stderr: IO[str] | None = None,
    *,
    transporte: TransporteHttp = None,
    raiz: Path | None = None,
    reloj: Callable[[], dt.datetime] | None = None,
    comprobar_s3: Callable[[Mapping[str, str]], int] | None = None,
) -> int:
    argv = sys.argv[1:] if argv is None else argv
    entorno = os.environ if entorno is None else entorno
    if stdout is None or stderr is None:
        for estandar in (sys.stdout, sys.stderr):
            with contextlib.suppress(AttributeError, ValueError):
                estandar.reconfigure(encoding="utf-8", errors="backslashreplace")  # type: ignore[union-attr]
    stdout = stdout or sys.stdout
    stderr = stderr or sys.stderr
    raiz = raiz or raiz_del_repositorio()
    ahora = (reloj or (lambda: dt.datetime.now(dt.UTC)))()
    secretos: list[Secreto] = []

    def registrar(mensaje: str) -> None:
        print(f"configurar_r2: {mensaje}", file=stderr)

    try:
        try:
            args = construir_argumentos().parse_args(argv)
        except SystemExit as exc:
            return CODIGO_OK if exc.code in (0, None) else CODIGO_GUARDA

        if args.comprobar_s3:
            if args.dry_run or args.respaldo:
                raise ErrorGuarda("--comprobar-s3 se usa sola")
            registrar("comprobación S3 con el token de objetos: python -m qtpillo_worker.exportar_dataset_cli --comprobar")
            return (comprobar_s3 or comprobar_s3_por_defecto)(entorno)

        entorno_valido = leer_entorno(entorno)
        secretos = [entorno_valido.token]
        respaldo = None if args.dry_run else ruta_respaldo(args.respaldo, raiz, entorno_valido, ahora)
        registrar(f"cuenta {entorno_valido.cuenta} · bucket {entorno_valido.bucket}"
                  f"{' · dry-run' if args.dry_run else ''}")
        resumen = ejecutar(args, entorno_valido, respaldo, registrar, transporte, ahora)
    except ErrorGuarda as exc:
        registrar(f"guarda: {redactar(str(exc), secretos)}")
        return CODIGO_GUARDA
    except ErrorRemoto as exc:
        registrar(f"fallo: {redactar(str(exc), secretos)}")
        return CODIGO_FALLO
    except Exception as exc:  # noqa: BLE001 - nunca un traceback que pueda arrastrar un valor sensible
        registrar(f"fallo inesperado: {type(exc).__name__}: {redactar(str(exc), secretos)}")
        return CODIGO_FALLO
    print(json.dumps(resumen, ensure_ascii=False, indent=2), file=stdout)
    return CODIGO_OK


if __name__ == "__main__":
    sys.exit(main())
