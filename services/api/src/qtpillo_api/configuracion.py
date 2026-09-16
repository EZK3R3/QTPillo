"""Configuración de la API leída del entorno (§9 del anexo), con guardas de proyecto y sin secretos en su representación.

Reglas que se aplican al cargar:
- `SUPABASE_URL` solo puede apuntar a `<ref>.supabase.co` con `ref` en `QTPILLO_SUPABASE_REFS_PERMITIDOS` o a loopback.
- `SUPABASE_API_DB_URL` solo puede apuntar a `db.<ref>.supabase.co`, al pooler de Supavisor con usuario `<rol>.<ref>`
  o a loopback; el rol de esa credencial es `qtpillo_api`.
- `QTPILLO_API_RECIBO_CLAVE` es base64 de al menos 32 bytes.
- `QTPILLO_API_CORS_ORIGENES` no admite `*`.
- `QTPILLO_JWT_ALGORITMOS` solo admite algoritmos asimétricos (defecto `ES256`); no existe secreto compartido (DA-25).
"""

from __future__ import annotations

import base64
import binascii
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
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


def validar_origenes_cors(texto: str | None) -> tuple[str, ...]:
    origenes = _lista(texto, ORIGEN_POR_DEFECTO)
    if not origenes:
        raise ErrorConfiguracion("QTPILLO_API_CORS_ORIGENES: al menos un origen")
    normalizados: list[str] = []
    for origen in origenes:
        partes = urlsplit(origen)
        if origen == "*" or partes.scheme not in {"http", "https"} or not partes.netloc or partes.path not in {"", "/"} or partes.query or partes.fragment:
            raise ErrorConfiguracion("QTPILLO_API_CORS_ORIGENES: cada origen es esquema://host[:puerto]; `*` no se admite")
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


@dataclass(frozen=True, repr=False)
class Configuracion:
    """Valores ya validados. Los secretos (`anon_key`, `service_role_key`, `db_url`, `recibo_clave`) no aparecen en `repr`."""

    supabase_url: str
    supabase_anon_key: str = field(repr=False)
    supabase_service_role_key: str = field(repr=False)
    supabase_api_db_url: str = field(repr=False)
    recibo_clave: bytes = field(repr=False)
    firma_privada_path: Path | None = None
    ots_calendars: tuple[str, ...] = ()
    cors_origenes: tuple[str, ...] = (ORIGEN_POR_DEFECTO,)
    host: str = HOST_POR_DEFECTO
    port: int = PUERTO_POR_DEFECTO
    log_level: str = NIVEL_LOG_POR_DEFECTO
    refs_permitidos: frozenset[str] = frozenset({REF_POR_DEFECTO})
    jwt_algoritmos: tuple[str, ...] = (ALGORITMO_JWT_POR_DEFECTO,)

    @property
    def jwks_url(self) -> str:
        return f"{self.supabase_url}/auth/v1/.well-known/jwks.json"

    @property
    def jwt_issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"

    def __repr__(self) -> str:
        return (
            f"Configuracion(supabase_url={self.supabase_url!r}, firma_privada_path={self.firma_privada_path!r}, "
            f"ots_calendars={self.ots_calendars!r}, cors_origenes={self.cors_origenes!r}, host={self.host!r}, "
            f"port={self.port}, log_level={self.log_level!r}, refs_permitidos={sorted(self.refs_permitidos)!r}, "
            f"jwt_algoritmos={self.jwt_algoritmos!r})"
        )

    __str__ = __repr__

    @classmethod
    def desde_entorno(cls, entorno: Mapping[str, str] | None = None) -> Configuracion:
        env = os.environ if entorno is None else entorno

        def requerido(nombre: str) -> str:
            valor = (env.get(nombre) or "").strip()
            if not valor:
                raise ErrorConfiguracion(f"{nombre}: obligatoria")
            return valor

        refs = validar_refs(env.get("QTPILLO_SUPABASE_REFS_PERMITIDOS"))
        ruta_firma = (env.get("QTPILLO_FIRMA_PRIVADA_PATH") or "").strip()
        try:
            puerto = int((env.get("QTPILLO_API_PORT") or str(PUERTO_POR_DEFECTO)).strip())
        except ValueError as exc:
            raise ErrorConfiguracion("QTPILLO_API_PORT: entero entre 1 y 65535") from exc
        if not 1 <= puerto <= 65535:
            raise ErrorConfiguracion("QTPILLO_API_PORT: entero entre 1 y 65535")
        nivel = (env.get("QTPILLO_API_LOG_LEVEL") or NIVEL_LOG_POR_DEFECTO).strip().upper()
        if nivel not in NIVELES_LOG:
            raise ErrorConfiguracion("QTPILLO_API_LOG_LEVEL: DEBUG, INFO, WARNING o ERROR")
        host = (env.get("QTPILLO_API_HOST") or HOST_POR_DEFECTO).strip()
        if not host or any(caracter.isspace() for caracter in host):
            raise ErrorConfiguracion("QTPILLO_API_HOST: nombre de host o direccion")

        return cls(
            supabase_url=validar_url_supabase(requerido("SUPABASE_URL"), refs),
            supabase_anon_key=requerido("SUPABASE_ANON_KEY"),
            supabase_service_role_key=requerido("SUPABASE_SERVICE_ROLE_KEY"),
            supabase_api_db_url=validar_db_url(requerido("SUPABASE_API_DB_URL"), refs),
            recibo_clave=decodificar_clave_recibo(requerido("QTPILLO_API_RECIBO_CLAVE")),
            firma_privada_path=Path(ruta_firma) if ruta_firma else None,
            ots_calendars=validar_calendarios(env.get("OTS_CALENDARS")),
            cors_origenes=validar_origenes_cors(env.get("QTPILLO_API_CORS_ORIGENES")),
            host=host,
            port=puerto,
            log_level=nivel,
            refs_permitidos=refs,
            jwt_algoritmos=validar_algoritmos(env.get("QTPILLO_JWT_ALGORITMOS")),
        )

    @classmethod
    def para_documentacion(cls) -> Configuracion:
        """Valores ficticios de forma valida (loopback) para exportar OpenAPI sin entorno ni red."""
        return cls(
            supabase_url="http://127.0.0.1:54321",
            supabase_anon_key="anon-documentacion",
            supabase_service_role_key="service-role-documentacion",
            supabase_api_db_url="postgresql://qtpillo_api:documentacion@127.0.0.1:54322/postgres",
            recibo_clave=b"\x00" * LONGITUD_MINIMA_CLAVE_RECIBO,
        )


__all__ = [
    "ALGORITMOS_ASIMETRICOS",
    "Configuracion",
    "ErrorConfiguracion",
    "HOSTS_LOOPBACK",
    "LONGITUD_MINIMA_CLAVE_RECIBO",
    "ORIGEN_POR_DEFECTO",
    "REF_POR_DEFECTO",
    "decodificar_clave_recibo",
    "validar_algoritmos",
    "validar_calendarios",
    "validar_db_url",
    "validar_origenes_cors",
    "validar_refs",
    "validar_url_supabase",
]
