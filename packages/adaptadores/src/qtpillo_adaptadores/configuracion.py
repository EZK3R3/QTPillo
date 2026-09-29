"""Guardas de configuración compartidas por la API y el servidor MCP; ningún secreto aparece en un mensaje de error.

- `SUPABASE_URL` solo puede apuntar a `<ref>.supabase.co` con `ref` en `QTPILLO_SUPABASE_REFS_PERMITIDOS` o a loopback.
- `SUPABASE_API_DB_URL` solo puede apuntar a `db.<ref>.supabase.co`, al pooler de Supavisor con usuario `<rol>.<ref>`
  o a loopback; el rol de esa credencial es `qtpillo_api`.
- La clave de recibos es base64 de al menos 32 bytes.
- Los orígenes CORS no admiten `*`.
- Los algoritmos JWT solo admiten asimétricos (defecto `ES256`); no existe secreto compartido (DA-25).
- La URL del gateway de Innti (`HOSTS_APROBADOS_INNTI`) es HTTPS a un host de la lista, sin credenciales, consulta,
  fragmento ni puerto: es el único destino al que viaja `INNTI_DEV_API_KEY`. Loopback solo si el llamador lo permite
  (entornos locales).

Cada servicio compone su propia `Configuracion` (variables distintas) con estas funciones.
"""

from __future__ import annotations

import base64
import binascii
import re
from urllib.parse import urlsplit

REF_POR_DEFECTO = "tbfavkyhghnxzjtbtedt"
ORIGEN_POR_DEFECTO = "http://localhost:4200"
HOST_POR_DEFECTO = "127.0.0.1"
PUERTO_POR_DEFECTO = 8000
NIVEL_LOG_POR_DEFECTO = "INFO"
ALGORITMO_JWT_POR_DEFECTO = "ES256"
LONGITUD_MINIMA_CLAVE_RECIBO = 32
HOSTS_LOOPBACK = frozenset({"localhost", "127.0.0.1", "::1"})
ALGORITMOS_ASIMETRICOS = frozenset(
    {"ES256", "ES384", "ES512", "RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "EdDSA"}
)
NIVELES_LOG = frozenset({"DEBUG", "INFO", "WARNING", "ERROR"})
PATRON_REF = re.compile(r"^[a-z]{20}$")
SUFIJO_POOLER = ".pooler.supabase.com"
#: Hosts a los que puede viajar `INNTI_DEV_API_KEY`: el gateway OpenAI-compatible (LiteLLM) de Quipux. Solo hosts que
#: opera Quipux: un dominio sin dueño en la lista expondría la clave a quien lo registrara.
HOSTS_APROBADOS_INNTI = frozenset({"litellm.quipux.com"})
URL_INNTI_POR_DEFECTO = "https://litellm.quipux.com/v1"


class ErrorConfiguracion(ValueError):
    """Variable ausente o fuera de las guardas; el mensaje nombra la variable, nunca su valor."""


def _lista(texto: str | None, por_defecto: str = "") -> list[str]:
    return [parte.strip() for parte in (texto if texto is not None else por_defecto).split(",") if parte.strip()]


def _es_loopback(host: str | None) -> bool:
    return (host or "").lower() in HOSTS_LOOPBACK


def validar_refs(texto: str | None) -> frozenset[str]:
    refs = _lista(texto, REF_POR_DEFECTO)
    if not refs or any(not PATRON_REF.fullmatch(ref) for ref in refs):
        raise ErrorConfiguracion("QTPILLO_SUPABASE_REFS_PERMITIDOS: cada ref son 20 letras minusculas")
    return frozenset(refs)


def validar_url_supabase(url: str, refs: frozenset[str], *, variable: str = "SUPABASE_URL") -> str:
    """Devuelve la URL sin barra final; acepta solo `https://<ref>.supabase.co` de la lista o `http(s)://loopback[:puerto]`."""
    partes = urlsplit(url.strip())
    host = (partes.hostname or "").lower()
    if partes.scheme not in {"http", "https"} or not host or partes.path not in {"", "/"} or partes.query or partes.fragment:
        raise ErrorConfiguracion(f"{variable}: se espera http(s)://host[:puerto] sin ruta")
    if _es_loopback(host):
        return f"{partes.scheme}://{partes.netloc}"
    if partes.scheme != "https" or not host.endswith(".supabase.co") or host[: -len(".supabase.co")] not in refs:
        raise ErrorConfiguracion(f"{variable}: el host no es un proyecto Supabase permitido ni loopback")
    return f"https://{partes.netloc}"


def validar_db_url(url: str, refs: frozenset[str], *, variable: str = "SUPABASE_API_DB_URL") -> str:
    partes = urlsplit(url.strip())
    host = (partes.hostname or "").lower()
    if partes.scheme not in {"postgresql", "postgres"} or not host:
        raise ErrorConfiguracion(f"{variable}: se espera postgresql://usuario:clave@host:puerto/base")
    if _es_loopback(host):
        return url.strip()
    usuario = (partes.username or "").lower()
    directo = host.startswith("db.") and host.endswith(".supabase.co") and host[3 : -len(".supabase.co")] in refs
    pooler = host.endswith(SUFIJO_POOLER) and any(usuario.endswith(f".{ref}") for ref in refs)
    if not (directo or pooler):
        raise ErrorConfiguracion(f"{variable}: el host no es la base ni el pooler de un proyecto permitido ni loopback")
    return url.strip()


def decodificar_clave_recibo(texto: str, *, variable: str = "QTPILLO_API_RECIBO_CLAVE") -> bytes:
    valor = texto.strip()
    clave: bytes | None = None
    for decodificar in (lambda v: base64.b64decode(v, validate=True), lambda v: base64.urlsafe_b64decode(v + "=" * (-len(v) % 4))):
        try:
            clave = decodificar(valor)
            break
        except (binascii.Error, ValueError):
            continue
    if clave is None or len(clave) < LONGITUD_MINIMA_CLAVE_RECIBO:
        raise ErrorConfiguracion(f"{variable}: base64 de al menos {LONGITUD_MINIMA_CLAVE_RECIBO} bytes")
    return clave


def validar_origenes_cors(
    texto: str | None, *, variable: str = "QTPILLO_API_CORS_ORIGENES", por_defecto: str = ORIGEN_POR_DEFECTO
) -> tuple[str, ...]:
    origenes = _lista(texto, por_defecto)
    if not origenes:
        raise ErrorConfiguracion(f"{variable}: al menos un origen")
    normalizados: list[str] = []
    for origen in origenes:
        partes = urlsplit(origen)
        if origen == "*" or partes.scheme not in {"http", "https"} or not partes.netloc or partes.path not in {"", "/"} or partes.query or partes.fragment:
            raise ErrorConfiguracion(f"{variable}: cada origen es esquema://host[:puerto]; `*` no se admite")
        normalizados.append(f"{partes.scheme}://{partes.netloc}")
    return tuple(dict.fromkeys(normalizados))


def validar_calendarios(texto: str | None) -> tuple[str, ...]:
    calendarios: list[str] = []
    for calendario in _lista(texto):
        partes = urlsplit(calendario)
        if partes.scheme not in {"http", "https"} or not partes.netloc:
            raise ErrorConfiguracion("OTS_CALENDARS: cada calendario es una URL http(s)")
        calendarios.append(calendario.rstrip("/"))
    return tuple(dict.fromkeys(calendarios))


def validar_algoritmos(texto: str | None) -> tuple[str, ...]:
    algoritmos = _lista(texto, ALGORITMO_JWT_POR_DEFECTO)
    if not algoritmos or any(algoritmo not in ALGORITMOS_ASIMETRICOS for algoritmo in algoritmos):
        raise ErrorConfiguracion("QTPILLO_JWT_ALGORITMOS: solo algoritmos asimetricos (ES256, RS256, EdDSA...)")
    return tuple(dict.fromkeys(algoritmos))


def destino_innti_aprobado(url: str, *, permitir_loopback: bool = False) -> bool:
    """`True` si la clave de Innti puede viajar a `url`: HTTPS a un host aprobado sin credenciales, consulta, fragmento
    ni puerto; con `permitir_loopback`, también `http(s)://loopback[:puerto]` (pruebas y desarrollo local)."""
    try:
        partes = urlsplit(url)
        puerto = partes.port
    except ValueError:
        return False
    host = (partes.hostname or "").lower()
    if any(ord(caracter) < 33 for caracter in url) or partes.username or partes.password or partes.query or partes.fragment:
        return False
    if permitir_loopback and _es_loopback(host) and partes.scheme in {"http", "https"}:
        return True
    return partes.scheme == "https" and host in HOSTS_APROBADOS_INNTI and puerto is None and "@" not in partes.netloc


def validar_url_innti(url: str, *, permitir_loopback: bool = False, variable: str = "QTPILLO_ASISTENTE_BASE_URL") -> str:
    """URL base del gateway sin barra final; fuera de la lista de hosts aprobados falla nombrando la variable."""
    valor = url.strip().rstrip("/")
    if not destino_innti_aprobado(valor, permitir_loopback=permitir_loopback):
        raise ErrorConfiguracion(f"{variable}: se espera https://<host aprobado>[/ruta] sin credenciales, consulta, fragmento ni puerto")
    return valor


def lista_de_entorno(texto: str | None, por_defecto: str = "") -> list[str]:
    """Lista separada por comas, sin vacíos ni espacios."""
    return _lista(texto, por_defecto)


def es_loopback(host: str | None) -> bool:
    return _es_loopback(host)


__all__ = [
    "ALGORITMOS_ASIMETRICOS",
    "ALGORITMO_JWT_POR_DEFECTO",
    "ErrorConfiguracion",
    "HOSTS_APROBADOS_INNTI",
    "HOSTS_LOOPBACK",
    "HOST_POR_DEFECTO",
    "LONGITUD_MINIMA_CLAVE_RECIBO",
    "NIVELES_LOG",
    "NIVEL_LOG_POR_DEFECTO",
    "ORIGEN_POR_DEFECTO",
    "PATRON_REF",
    "PUERTO_POR_DEFECTO",
    "REF_POR_DEFECTO",
    "SUFIJO_POOLER",
    "URL_INNTI_POR_DEFECTO",
    "decodificar_clave_recibo",
    "destino_innti_aprobado",
    "es_loopback",
    "lista_de_entorno",
    "validar_algoritmos",
    "validar_calendarios",
    "validar_db_url",
    "validar_origenes_cors",
    "validar_refs",
    "validar_url_innti",
    "validar_url_supabase",
]
