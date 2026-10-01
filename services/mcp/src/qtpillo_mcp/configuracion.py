"""Configuración del servidor MCP leída del entorno, con las guardas compartidas de `qtpillo_adaptadores.configuracion`.

- `SUPABASE_URL` solo apunta a `<ref>.supabase.co` con `ref` en `QTPILLO_SUPABASE_REFS_PERMITIDOS` o a loopback; de ella
  salen el JWKS y el emisor con que se verifica el JWT del validador humano (`aprobar`/`rechazar`).
- `SUPABASE_API_DB_URL` solo apunta a la base o al pooler de un proyecto permitido o a loopback; su rol es `qtpillo_api`.
- `QTPILLO_MCP_TRANSPORTE` es `stdio` (defecto, local) o `http` (HTTP streamable detrás de un proxy TLS).
- En `stdio` la identidad del proceso es `QTPILLO_MCP_API_KEY` (forma `qtp_<64 hex>`); en `http` cada petición trae la
  suya en `Authorization: Bearer`.
- `QTPILLO_MCP_ORIGENES_PERMITIDOS` es la lista cerrada de orígenes CORS (coma); `https://` salvo loopback; `*` nunca;
  vacía = sin CORS.
- `QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS` (coma) son los orígenes `https://` exactos a los que el registro dinámico de
  OAuth admite redirigir; además de ellos solo se admite `http` de loopback (`127.0.0.1`, `localhost`, `[::1]`, con
  cualquier puerto), que es lo que usa OpenCode. Vacía = solo loopback.
- `QTPILLO_MCP_HOSTS_PERMITIDOS` (coma) son los valores de `Host` que aceptan las rutas MCP (protección contra DNS
  rebinding); `host:*` admite cualquier puerto. Vacía = el host de `QTPILLO_MCP_PUBLIC_URL` más loopback.
- `QTPILLO_MCP_MAX_CUERPO_BYTES` acota el cuerpo de una petición MCP (64 KiB por defecto); las rutas OAuth tienen su
  propio tope fijo.
- `FORWARDED_ALLOW_IPS` (la variable estándar de uvicorn; IPs o redes, coma) son los proxies de los que se acepta
  `X-Forwarded-For`; por defecto `10.0.1.0/24`, la red overlay de Traefik en Dokploy. `*` nunca.
- `QTPILLO_MCP_RECHAZOS_POR_VENTANA` (20), `QTPILLO_MCP_RECHAZOS_VENTANA_SEGUNDOS` (60) y
  `QTPILLO_MCP_RECHAZOS_AUDITADOS_POR_MINUTO` (600) acotan los rechazos de credenciales por dirección antes del 429.
- `QTPILLO_MCP_OAUTH_ANONIMAS_POR_MINUTO` (30) acota por dirección `POST /oauth/register` y `GET /oauth/authorize`.
- `QTPILLO_DB_*` (pool `qtpillo_api`, compartidas con la API) se leen con `LimitesConexion.desde_entorno`.

Un fallo aborta el arranque con `ErrorConfiguracion` nombrando la variable, nunca su valor; `repr` no lleva secretos.
"""

from __future__ import annotations

import ipaddress
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from qtpillo_adaptadores.configuracion import (
    ALGORITMO_JWT_POR_DEFECTO,
    HOST_POR_DEFECTO,
    NIVEL_LOG_POR_DEFECTO,
    NIVELES_LOG,
    REF_POR_DEFECTO,
    ErrorConfiguracion,
    es_loopback,
    validar_algoritmos,
    validar_calendarios,
    validar_db_url,
    validar_origenes_cors,
    validar_refs,
    validar_url_supabase,
)
from qtpillo_adaptadores.postgres import LimitesConexion
from qtpillo_dominio.casos_uso.integracion import PATRON_API_KEY

from qtpillo_mcp.rechazos import LimitesRechazos

Transporte = Literal["stdio", "http"]
TRANSPORTES: tuple[str, ...] = ("stdio", "http")
PUERTO_MCP_POR_DEFECTO = 8100
RUTA_MCP_POR_DEFECTO = "/mcp"
RUTA_OPENCODE_POR_DEFECTO = "/mcp/opencode"
RPS_POR_DEFECTO = 5.0
RAFAGA_POR_DEFECTO = 10
PATRON_RUTA = re.compile(r"^/[a-z0-9_-]{1,40}$")
VARIABLE_ORIGENES = "QTPILLO_MCP_ORIGENES_PERMITIDOS"
VARIABLE_PUBLIC_URL = "QTPILLO_MCP_PUBLIC_URL"
VARIABLE_BACKOFFICE_URL = "QTPILLO_MCP_BACKOFFICE_URL"
OAUTH_ACCESS_TTL_POR_DEFECTO = 300
OAUTH_REFRESH_TTL_POR_DEFECTO = 28800
OAUTH_CODIGO_TTL_POR_DEFECTO = 120
CONFIRMACION_TTL_POR_DEFECTO = 600
VARIABLE_REDIRECTS = "QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS"
VARIABLE_HOSTS = "QTPILLO_MCP_HOSTS_PERMITIDOS"
VARIABLE_PROXIES = "FORWARDED_ALLOW_IPS"
MAX_CUERPO_POR_DEFECTO = 64 * 1024
PROXIES_POR_DEFECTO = ("10.0.1.0/24",)
HOSTS_LOOPBACK_MCP = ("127.0.0.1", "127.0.0.1:*", "localhost", "localhost:*", "[::1]", "[::1]:*")
PATRON_HOST = re.compile(r"^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]{1,253})(:([0-9]{1,5}|\*))?$")


def _url_publica(texto: str | None, *, variable: str, con_ruta: bool) -> str | None:
    """URL base HTTPS sin query/fragment; loopback permitido solo en desarrollo; `None` si vacía."""
    if not (texto or "").strip():
        return None
    valor = texto.strip().rstrip("/")
    partes = urlsplit(valor)
    if not partes.hostname:
        raise ErrorConfiguracion(f"{variable}: URL con origen")
    if partes.scheme != "https" and not es_loopback(partes.hostname):
        raise ErrorConfiguracion(f"{variable}: https:// obligatorio salvo loopback")
    if partes.query or partes.fragment:
        raise ErrorConfiguracion(f"{variable}: sin query ni fragment")
    if not con_ruta and partes.path not in ("", "/"):
        raise ErrorConfiguracion(f"{variable}: solo el origen, sin ruta")
    return valor


def _origenes(texto: str | None) -> tuple[str, ...]:
    """Lista cerrada de orígenes; `https://` obligatorio salvo loopback (desarrollo local)."""
    if not (texto or "").strip():
        return ()
    origenes = validar_origenes_cors(texto, variable=VARIABLE_ORIGENES, por_defecto="")
    for origen in origenes:
        partes = urlsplit(origen)
        if partes.scheme != "https" and not es_loopback(partes.hostname):
            raise ErrorConfiguracion(f"{VARIABLE_ORIGENES}: cada origen usa https:// salvo loopback")
    return origenes


def _redirects_permitidos(texto: str | None) -> tuple[str, ...]:
    """Orígenes `https://host[:puerto]` exactos (sin ruta, query ni fragment); vacía = solo loopback."""
    origenes: list[str] = []
    for crudo in (texto or "").split(","):
        valor = crudo.strip().rstrip("/")
        if not valor:
            continue
        partes = urlsplit(valor)
        if (
            partes.scheme != "https"
            or not partes.hostname
            or "*" in valor
            or partes.path
            or partes.query
            or partes.fragment
            or partes.username
            or partes.password
        ):
            raise ErrorConfiguracion(f"{VARIABLE_REDIRECTS}: cada valor es un origen https:// exacto, sin ruta")
        origenes.append(f"{partes.scheme}://{partes.netloc.lower()}")
    return tuple(dict.fromkeys(origenes))


def _hosts_permitidos(texto: str | None, public_url: str | None) -> tuple[str, ...]:
    """Valores de `Host` admitidos en las rutas MCP; por defecto el host público y loopback."""
    if (texto or "").strip():
        hosts = [h.strip().lower() for h in (texto or "").split(",") if h.strip()]
        if not hosts or any(h == "*" or not PATRON_HOST.fullmatch(h) for h in hosts):
            raise ErrorConfiguracion(f"{VARIABLE_HOSTS}: host o host:puerto (o host:*), sin comodines de host")
        return tuple(dict.fromkeys(hosts))
    propios = [urlsplit(public_url).netloc.lower()] if public_url else []
    return tuple(dict.fromkeys([*propios, *HOSTS_LOOPBACK_MCP]))


def _proxies(texto: str | None) -> tuple[str, ...]:
    """IPs o redes de confianza para `X-Forwarded-For`; `*` nunca (cualquiera podría falsear su IP)."""
    if not (texto or "").strip():
        return PROXIES_POR_DEFECTO
    redes: list[str] = []
    for crudo in (texto or "").split(","):
        valor = crudo.strip()
        if not valor:
            continue
        try:
            redes.append(str(ipaddress.ip_network(valor, strict=False)))
        except ValueError as exc:
            raise ErrorConfiguracion(f"{VARIABLE_PROXIES}: IPs o redes CIDR separadas por coma, sin *") from exc
    if not redes:
        raise ErrorConfiguracion(f"{VARIABLE_PROXIES}: IPs o redes CIDR separadas por coma, sin *")
    return tuple(dict.fromkeys(redes))


@dataclass(frozen=True, repr=False)
class ConfiguracionMcp:
    """Valores ya validados. `supabase_api_db_url` y `api_key_stdio` son secretos y no aparecen en `repr`."""

    supabase_url: str
    supabase_api_db_url: str = field(repr=False)
    transporte: Transporte = "stdio"
    api_key_stdio: str | None = field(default=None, repr=False)
    host: str = HOST_POR_DEFECTO
    port: int = PUERTO_MCP_POR_DEFECTO
    path: str = RUTA_MCP_POR_DEFECTO
    rps: float = RPS_POR_DEFECTO
    burst: int = RAFAGA_POR_DEFECTO
    origenes_permitidos: tuple[str, ...] = ()
    firma_privada_path: Path | None = None
    ots_calendars: tuple[str, ...] = ()
    log_level: str = NIVEL_LOG_POR_DEFECTO
    refs_permitidos: frozenset[str] = frozenset({REF_POR_DEFECTO})
    jwt_algoritmos: tuple[str, ...] = (ALGORITMO_JWT_POR_DEFECTO,)
    public_url: str | None = None
    backoffice_url: str | None = None
    oauth_access_ttl: int = OAUTH_ACCESS_TTL_POR_DEFECTO
    oauth_refresh_ttl: int = OAUTH_REFRESH_TTL_POR_DEFECTO
    oauth_codigo_ttl: int = OAUTH_CODIGO_TTL_POR_DEFECTO
    confirmacion_ttl: int = CONFIRMACION_TTL_POR_DEFECTO
    redirects_permitidos: tuple[str, ...] = ()
    hosts_permitidos: tuple[str, ...] = HOSTS_LOOPBACK_MCP
    max_cuerpo_bytes: int = MAX_CUERPO_POR_DEFECTO
    proxies_confiables: tuple[str, ...] = PROXIES_POR_DEFECTO
    rechazos: LimitesRechazos = field(default_factory=LimitesRechazos)
    postgres: LimitesConexion = field(default_factory=LimitesConexion)
    oauth_anonimas_por_minuto: int = 30

    @property
    def ruta_opencode(self) -> str:
        return RUTA_OPENCODE_POR_DEFECTO

    @property
    def opencode_habilitado(self) -> bool:
        return bool(self.public_url and self.backoffice_url)

    @property
    def jwks_url(self) -> str:
        return f"{self.supabase_url}/auth/v1/.well-known/jwks.json"

    @property
    def jwt_issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"

    def __repr__(self) -> str:
        return (
            f"ConfiguracionMcp(supabase_url={self.supabase_url!r}, transporte={self.transporte!r}, "
            f"api_key_stdio={'<definida>' if self.api_key_stdio else None!r}, host={self.host!r}, port={self.port}, "
            f"path={self.path!r}, rps={self.rps}, burst={self.burst}, origenes_permitidos={self.origenes_permitidos!r}, "
            f"firma_privada_path={self.firma_privada_path!r}, ots_calendars={self.ots_calendars!r}, "
            f"log_level={self.log_level!r}, refs_permitidos={sorted(self.refs_permitidos)!r}, "
            f"jwt_algoritmos={self.jwt_algoritmos!r}, public_url={self.public_url!r}, "
            f"backoffice_url={self.backoffice_url!r}, oauth_access_ttl={self.oauth_access_ttl}, "
            f"oauth_refresh_ttl={self.oauth_refresh_ttl}, oauth_codigo_ttl={self.oauth_codigo_ttl}, "
            f"confirmacion_ttl={self.confirmacion_ttl}, redirects_permitidos={self.redirects_permitidos!r}, "
            f"hosts_permitidos={self.hosts_permitidos!r}, max_cuerpo_bytes={self.max_cuerpo_bytes}, "
            f"proxies_confiables={self.proxies_confiables!r}, rechazos={self.rechazos!r}, postgres={self.postgres!r}, "
            f"oauth_anonimas_por_minuto={self.oauth_anonimas_por_minuto})"
        )

    __str__ = __repr__

    @classmethod
    def desde_entorno(cls, entorno: Mapping[str, str] | None = None) -> ConfiguracionMcp:
        env = os.environ if entorno is None else entorno

        def texto(nombre: str) -> str:
            return (env.get(nombre) or "").strip()

        def requerido(nombre: str) -> str:
            valor = texto(nombre)
            if not valor:
                raise ErrorConfiguracion(f"{nombre}: obligatoria")
            return valor

        def numero(nombre: str, por_defecto: float, minimo: float, maximo: float, entero: bool) -> float:
            crudo = texto(nombre) or str(por_defecto)
            try:
                valor = int(crudo) if entero else float(crudo)
            except ValueError as exc:
                raise ErrorConfiguracion(f"{nombre}: numero entre {minimo:g} y {maximo:g}") from exc
            if not minimo <= valor <= maximo:
                raise ErrorConfiguracion(f"{nombre}: numero entre {minimo:g} y {maximo:g}")
            return valor

        refs = validar_refs(env.get("QTPILLO_SUPABASE_REFS_PERMITIDOS"))
        transporte = texto("QTPILLO_MCP_TRANSPORTE").lower() or "stdio"
        if transporte not in TRANSPORTES:
            raise ErrorConfiguracion("QTPILLO_MCP_TRANSPORTE: stdio o http")
        api_key = texto("QTPILLO_MCP_API_KEY") or None
        if transporte == "stdio":
            if api_key is None:
                raise ErrorConfiguracion("QTPILLO_MCP_API_KEY: obligatoria con QTPILLO_MCP_TRANSPORTE=stdio")
            if not PATRON_API_KEY.fullmatch(api_key):
                raise ErrorConfiguracion("QTPILLO_MCP_API_KEY: forma qtp_<64 hex>")
        else:
            api_key = None  # en http la identidad llega por petición; una clave de proceso sería un cliente implícito
        host = texto("QTPILLO_MCP_HOST") or HOST_POR_DEFECTO
        if any(caracter.isspace() for caracter in host):
            raise ErrorConfiguracion("QTPILLO_MCP_HOST: nombre de host o direccion")
        ruta = texto("QTPILLO_MCP_PATH") or RUTA_MCP_POR_DEFECTO
        if not PATRON_RUTA.fullmatch(ruta) or ruta == "/salud":
            raise ErrorConfiguracion("QTPILLO_MCP_PATH: /segmento en minusculas, distinto de /salud")
        nivel = (texto("QTPILLO_MCP_LOG_LEVEL") or NIVEL_LOG_POR_DEFECTO).upper()
        if nivel not in NIVELES_LOG:
            raise ErrorConfiguracion("QTPILLO_MCP_LOG_LEVEL: DEBUG, INFO, WARNING o ERROR")
        ruta_firma = texto("QTPILLO_FIRMA_PRIVADA_PATH")
        public_url = _url_publica(texto(VARIABLE_PUBLIC_URL), variable=VARIABLE_PUBLIC_URL, con_ruta=True)

        return cls(
            supabase_url=validar_url_supabase(requerido("SUPABASE_URL"), refs),
            supabase_api_db_url=validar_db_url(requerido("SUPABASE_API_DB_URL"), refs),
            transporte=transporte,  # type: ignore[arg-type]
            api_key_stdio=api_key,
            host=host,
            port=int(numero("QTPILLO_MCP_PORT", PUERTO_MCP_POR_DEFECTO, 1, 65535, entero=True)),
            path=ruta,
            rps=float(numero("QTPILLO_MCP_RPS", RPS_POR_DEFECTO, 0.1, 1000, entero=False)),
            burst=int(numero("QTPILLO_MCP_BURST", RAFAGA_POR_DEFECTO, 1, 10000, entero=True)),
            origenes_permitidos=_origenes(env.get(VARIABLE_ORIGENES)),
            firma_privada_path=Path(ruta_firma) if ruta_firma else None,
            ots_calendars=validar_calendarios(env.get("OTS_CALENDARS")),
            log_level=nivel,
            refs_permitidos=refs,
            jwt_algoritmos=validar_algoritmos(env.get("QTPILLO_JWT_ALGORITMOS")),
            public_url=public_url,
            backoffice_url=_url_publica(texto(VARIABLE_BACKOFFICE_URL), variable=VARIABLE_BACKOFFICE_URL, con_ruta=False),
            oauth_access_ttl=int(numero("QTPILLO_MCP_OAUTH_ACCESS_TTL_SEGUNDOS", OAUTH_ACCESS_TTL_POR_DEFECTO, 60, 900, entero=True)),
            oauth_refresh_ttl=int(numero("QTPILLO_MCP_OAUTH_REFRESH_TTL_SEGUNDOS", OAUTH_REFRESH_TTL_POR_DEFECTO, 900, 86400, entero=True)),
            oauth_codigo_ttl=int(numero("QTPILLO_MCP_OAUTH_CODIGO_TTL_SEGUNDOS", OAUTH_CODIGO_TTL_POR_DEFECTO, 30, 300, entero=True)),
            confirmacion_ttl=int(numero("QTPILLO_MCP_CONFIRMACION_TTL_SEGUNDOS", CONFIRMACION_TTL_POR_DEFECTO, 60, 1800, entero=True)),
            redirects_permitidos=_redirects_permitidos(env.get(VARIABLE_REDIRECTS)),
            hosts_permitidos=_hosts_permitidos(env.get(VARIABLE_HOSTS), public_url),
            max_cuerpo_bytes=int(numero("QTPILLO_MCP_MAX_CUERPO_BYTES", MAX_CUERPO_POR_DEFECTO, 1024, 1048576, entero=True)),
            proxies_confiables=_proxies(env.get(VARIABLE_PROXIES)),
            rechazos=LimitesRechazos(
                por_ventana=int(numero("QTPILLO_MCP_RECHAZOS_POR_VENTANA", 20, 1, 10_000, entero=True)),
                ventana_segundos=int(numero("QTPILLO_MCP_RECHAZOS_VENTANA_SEGUNDOS", 60, 10, 3_600, entero=True)),
                auditados_por_minuto=int(numero("QTPILLO_MCP_RECHAZOS_AUDITADOS_POR_MINUTO", 600, 1, 100_000, entero=True)),
            ),
            postgres=LimitesConexion.desde_entorno(env),
            oauth_anonimas_por_minuto=int(numero("QTPILLO_MCP_OAUTH_ANONIMAS_POR_MINUTO", 30, 1, 10_000, entero=True)),
        )


__all__ = [
    "CONFIRMACION_TTL_POR_DEFECTO",
    "HOSTS_LOOPBACK_MCP",
    "MAX_CUERPO_POR_DEFECTO",
    "PROXIES_POR_DEFECTO",
    "OAUTH_ACCESS_TTL_POR_DEFECTO",
    "OAUTH_CODIGO_TTL_POR_DEFECTO",
    "OAUTH_REFRESH_TTL_POR_DEFECTO",
    "PUERTO_MCP_POR_DEFECTO",
    "RAFAGA_POR_DEFECTO",
    "RPS_POR_DEFECTO",
    "RUTA_MCP_POR_DEFECTO",
    "RUTA_OPENCODE_POR_DEFECTO",
    "TRANSPORTES",
    "ConfiguracionMcp",
    "ErrorConfiguracion",
    "Transporte",
]
