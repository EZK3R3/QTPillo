"""Composición del servidor MCP: `crear_servidor(config, adaptadores)` para pruebas y `crear_servidor_desde_entorno()`.

- Middleware MCP (de fuera hacia dentro): `AuditoriaPorLlamada` → `LimitePorCliente` → `ScopesPorHerramienta` → tool.
- HTTP (`crear_app_http`): `POST {path}` JSON-RPC streamable sin estado (`stateless_http=True`), `GET /salud` sin
  autenticación, `CORSMiddleware` con la lista cerrada `QTPILLO_MCP_ORIGENES_PERMITIDOS` (nunca `*`) por fuera y
  `SinApiKey`, que responde 401 `api_key_invalida` (y audita) cuando el Bearer no autentica.
- stdio: el cliente se autentica una vez al arrancar (`autenticar_cliente_stdio`) y se fija para todo el proceso.
- Origen de red: `red_de_scope` toma del scope ASGI la IP del par TCP y el user agent recortado para la fila de
  auditoria del 401; el resto de las llamadas lo toma `contexto_red` del middleware. Ninguna otra cabecera se registra.

Sin clave de servicio de Supabase: la única credencial de base es `SUPABASE_API_DB_URL` (rol `qtpillo_api`), una conexión por llamada
con `connect_timeout=5` y `statement_timeout=15000`.
"""

from __future__ import annotations

import functools
import json
import logging
from collections.abc import Callable
from contextlib import AsyncExitStack, asynccontextmanager
from datetime import timedelta
from typing import Any

import anyio
import fastmcp
import httpx
import psycopg
from fastmcp import FastMCP
from mcp.server.auth.middleware.bearer_auth import AuthenticatedUser
from qtpillo_adaptadores.firma import FirmadorEd25519
from qtpillo_adaptadores.huella import HuellaSha256
from qtpillo_adaptadores.jwt import VerificadorJwt
from qtpillo_adaptadores.postgres import RepositorioPostgres
from qtpillo_adaptadores.reloj import RelojSistema
from qtpillo_adaptadores.sellos import TIMEOUT_SEGUNDOS, CalendarioOts
from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.casos_uso.integracion import autenticar_cliente
from qtpillo_dominio.identidad import ClienteIntegracion
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import Auditor
from starlette.applications import Starlette
from starlette.middleware import Middleware as MiddlewareAsgi
from starlette.middleware.cors import CORSMiddleware
from starlette.datastructures import Headers
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse
from starlette.routing import Mount
from starlette.types import ASGIApp, Receive, Scope, Send

from qtpillo_mcp import __version__
from qtpillo_mcp.autenticacion import (
    CabeceraIntegracion,
    VerificadorApiKey,
    cliente_de_peticion,
    cliente_integracion_actual,
    usuario_de_peticion,
)
from qtpillo_mcp.configuracion import ConfiguracionMcp
from qtpillo_mcp.herramientas import registrar_herramientas
from qtpillo_mcp.herramientas.comun import Adaptadores, Dependencias
from qtpillo_mcp.middleware import AuditoriaPorLlamada, LimitePorCliente, ScopesPorHerramienta
from qtpillo_mcp.middleware.auditoria import LONGITUD_USER_AGENT, AuditorConRed, ContextoRed
from qtpillo_mcp.oauth import CABECERA_INTEGRACION, BrokerOAuth, VerificadorOAuthOpenCode

NOMBRE = "qtpillo"
INSTRUCCIONES = (
    "Servidor MCP de QTPillo (reportes ciudadanos de infracciones de tránsito con cadena de custodia). "
    "Consulta y lista expedientes minimizados, verifica su integridad, lee estadísticas del piloto y registra "
    "decisiones SOLO en nombre de un validador humano de QTPillo (argumento validador_jwt). Nunca devuelve datos "
    "personales sin scope. Los errores llegan como texto con un código del catálogo; la guía está en el recurso "
    "qtpillo://integracion/guia."
)
METODOS_CORS = ("GET", "POST", "OPTIONS", "DELETE")
CABECERAS_CORS = ("Authorization", "Content-Type", "Accept", "Mcp-Protocol-Version", "Mcp-Session-Id", CABECERA_INTEGRACION)
CABECERAS_EXPUESTAS = ("Mcp-Session-Id",)
MAX_AGE_CORS = 600
ACCION_AUTENTICACION = "mcp.autenticacion"
INSTRUCCIONES_OPENCODE = (
    "Servidor MCP de QTPillo para OpenCode (reportes ciudadanos de infracciones de tránsito con cadena de custodia). "
    "La persona se identifica con OAuth de QTPillo; el cliente de integración viaja en X-Qtpillo-Integracion-Key. "
    "Consulta y lista expedientes minimizados, verifica su integridad, lee estadísticas del piloto y aprueba o "
    "rechaza SOLO con confirmación humana explícita: ante confirmacion_requerida, la persona abre /confirmar-decision, "
    "confirma el expediente y la acción, y el agente reintenta la misma llamada. Nunca se copia ni se pasa un JWT. "
    "La guía está en el recurso qtpillo://integracion/guia."
)
CONNECT_TIMEOUT_SEGUNDOS = 5
STATEMENT_TIMEOUT_MS = 15000
_log = logging.getLogger("qtpillo_mcp")


class _SinTrazasDeArgumentos(logging.Filter):
    """FastMCP registra con `logger.exception` los fallos de validación y de tool: la traza de Pydantic repetiría los
    argumentos (motivo, `validador_jwt`). Se conserva la línea y se quita la traza."""

    def filter(self, record: logging.LogRecord) -> bool:
        record.exc_info = None
        record.exc_text = None
        return True


def proteger_logs_fastmcp() -> None:
    """Quita las trazas de FastMCP y sube `sse_starlette` a INFO: en DEBUG registra cada respuesta SSE completa, que con
    `datos_personales:leer` lleva placa y ubicación."""
    registro = logging.getLogger("fastmcp.server.server")
    if not any(isinstance(f, _SinTrazasDeArgumentos) for f in registro.filters):
        registro.addFilter(_SinTrazasDeArgumentos())
    sse = logging.getLogger("sse_starlette")
    if sse.level < logging.INFO:
        sse.setLevel(logging.INFO)


def crear_servidor(
    config: ConfiguracionMcp, adaptadores: Adaptadores, *, cliente_fijo: ClienteIntegracion | None = None
) -> FastMCP:
    """Servidor con las seis tools, la guía, el middleware y `/salud`. `cliente_fijo` solo en stdio (o pruebas)."""
    proteger_logs_fastmcp()
    resolver: Callable[[], ClienteIntegracion | None] = functools.partial(cliente_de_peticion, cliente_fijo)
    servidor = FastMCP(
        NOMBRE,
        instructions=INSTRUCCIONES,
        version=__version__,
        auth=VerificadorApiKey(adaptadores.servicio),
        mask_error_details=True,
        strict_input_validation=False,
        on_duplicate="error",
    )
    servidor.add_middleware(AuditoriaPorLlamada(adaptadores.servicio, resolver))
    servidor.add_middleware(
        LimitePorCliente(max_requests_per_second=config.rps, burst_capacity=config.burst, resolver_cliente=resolver)
    )
    servidor.add_middleware(ScopesPorHerramienta(resolver))
    registrar_herramientas(servidor, Dependencias(adaptadores=adaptadores, resolver_cliente=resolver))

    @servidor.custom_route("/salud", methods=["GET"], include_in_schema=False)
    async def salud(_request: Request) -> JSONResponse:
        return JSONResponse(
            {"estado": "ok", "version": __version__, "transporte": config.transporte, "fastmcp": fastmcp.__version__},
            headers={"Cache-Control": "no-store"},
        )

    return servidor


def red_de_scope(scope: Scope) -> ContextoRed:
    """Origen de red del scope ASGI: IP del par TCP y user agent recortado; ninguna otra cabecera se registra."""
    par = scope.get("client")
    ip = par[0] if isinstance(par, (tuple, list)) and par else None
    user_agent = Headers(scope=scope).get("user-agent")
    return ContextoRed(ip=ip or None, user_agent=user_agent[:LONGITUD_USER_AGENT] if user_agent else None)


class SinApiKey:
    """ASGI: en `{path}` una petición sin cliente autenticado recibe 401 `api_key_invalida` y deja su fila de auditoría.

    Va por dentro del `AuthenticationMiddleware` de FastMCP (que ya resolvió el Bearer) y por fuera de la ruta
    protegida, cuyo 401 genérico sustituye; el preflight `OPTIONS` lo responde antes `CORSMiddleware`.
    """

    def __init__(self, app: ASGIApp, *, path: str, auditor: Auditor) -> None:
        self.app = app
        self.path = path.rstrip("/")
        self.auditor = auditor

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope.get("method") == "OPTIONS"
            or scope.get("path", "").rstrip("/") != self.path
            or isinstance(scope.get("user"), AuthenticatedUser)
        ):
            await self.app(scope, receive, send)
            return
        registro = RegistroAuditoria(
            accion=ACCION_AUTENTICACION, actor_tipo="integracion", resultado="api_key_invalida", detalle={"transporte": "http"}
        )
        auditor = AuditorConRed(self.auditor, red_de_scope(scope))
        await anyio.to_thread.run_sync(lambda: auditar_sin_fallar(auditor, registro))
        _log.info("llamada rechazada resultado=api_key_invalida transporte=http")
        cuerpo = json.dumps({"error": "invalid_token", "error_description": "api_key_invalida", "code": "api_key_invalida"})
        await send(
            {
                "type": "http.response.start",
                "status": 401,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(cuerpo)).encode()),
                    (b"www-authenticate", b'Bearer error="invalid_token", error_description="api_key_invalida"'),
                    (b"cache-control", b"no-store"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": cuerpo.encode()})


class CorsListaCerrada(CORSMiddleware):
    """`CORSMiddleware` que a un origen no listado no le da ninguna cabecera CORS (E11).

    Starlette añade `Access-Control-Expose-Headers` a toda respuesta con `Origin` y `Allow-Methods`/`Allow-Headers`/
    `Max-Age` al preflight rechazado; aquí el preflight de un origen ajeno es 400 sin cabeceras CORS y el resto de sus
    peticiones pasan sin tocar. Los orígenes listados reciben exactamente el comportamiento de Starlette.
    """

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            cabeceras = Headers(scope=scope)
            origen = cabeceras.get("origin")
            if origen is not None and not self.is_allowed_origin(origen):
                if scope["method"] == "OPTIONS" and "access-control-request-method" in cabeceras:
                    rechazo = PlainTextResponse("Disallowed CORS origin", status_code=400, headers={"Vary": "Origin"})
                    await rechazo(scope, receive, send)
                    return
                await self.app(scope, receive, send)
                return
        await super().__call__(scope, receive, send)


def crear_servidor_opencode(config: ConfiguracionMcp, adaptadores: Adaptadores) -> FastMCP:
    """Servidor del canal OpenCode: bearer OAuth + api key en cabecera, seis tools sin `validador_jwt`."""
    proteger_logs_fastmcp()
    resolver = cliente_integracion_actual
    servidor = FastMCP(
        NOMBRE,
        instructions=INSTRUCCIONES_OPENCODE,
        version=__version__,
        auth=VerificadorOAuthOpenCode(adaptadores.servicio),
        mask_error_details=True,
        strict_input_validation=False,
        on_duplicate="error",
    )
    servidor.add_middleware(AuditoriaPorLlamada(adaptadores.servicio, resolver))
    servidor.add_middleware(
        LimitePorCliente(max_requests_per_second=config.rps, burst_capacity=config.burst, resolver_cliente=resolver)
    )
    servidor.add_middleware(ScopesPorHerramienta(resolver, inyectar_validador_vacio=False))
    registrar_herramientas(
        servidor,
        Dependencias(
            adaptadores=adaptadores,
            resolver_cliente=resolver,
            resolver_usuario=usuario_de_peticion,
            perfil="opencode",
            confirmacion_vigencia=timedelta(seconds=config.confirmacion_ttl),
        ),
    )

    @servidor.custom_route("/salud", methods=["GET"], include_in_schema=False)
    async def salud(_request: Request) -> JSONResponse:
        return JSONResponse(
            {"estado": "ok", "version": __version__, "transporte": "http", "canal": "opencode", "fastmcp": fastmcp.__version__},
            headers={"Cache-Control": "no-store"},
        )

    return servidor


def middleware_http(config: ConfiguracionMcp, auditor: Auditor) -> list[MiddlewareAsgi]:
    capas: list[MiddlewareAsgi] = []
    if config.origenes_permitidos:
        capas.append(
            MiddlewareAsgi(
                CorsListaCerrada,
                allow_origins=list(config.origenes_permitidos),
                allow_methods=list(METODOS_CORS),
                allow_headers=list(CABECERAS_CORS),
                expose_headers=list(CABECERAS_EXPUESTAS),
                allow_credentials=False,
                max_age=MAX_AGE_CORS,
            )
        )
    capas.append(MiddlewareAsgi(SinApiKey, path=config.path, auditor=auditor))
    return capas


def crear_app_http(servidor: FastMCP, config: ConfiguracionMcp, auditor: Auditor) -> Any:
    """Aplicación Starlette del transporte HTTP streamable (sin estado) con CORS cerrado y `/salud`."""
    return servidor.http_app(path=config.path, middleware=middleware_http(config, auditor), stateless_http=True)


class SinOAuth:
    """ASGI: en `{path}` una petición sin el bearer OAuth recibe 401 con `resource_metadata` (nunca `api_key_invalida`).

    Activa el flujo OAuth de OpenCode: el 401 lleva `WWW-Authenticate: Bearer resource_metadata="<público>/…"`
    y `Cache-Control: no-store`. Deja su fila `mcp.autenticacion` como el canal legado.
    """

    def __init__(self, app: ASGIApp, *, path: str, auditor: Auditor, resource_metadata: str) -> None:
        self.app = app
        self.path = path.rstrip("/")
        self.auditor = auditor
        self.resource_metadata = resource_metadata

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope.get("method") == "OPTIONS"
            or scope.get("path", "").rstrip("/") != self.path
            or isinstance(scope.get("user"), AuthenticatedUser)
        ):
            await self.app(scope, receive, send)
            return
        registro = RegistroAuditoria(
            accion=ACCION_AUTENTICACION, actor_tipo="integracion", resultado="token_invalido",
            detalle={"transporte": "http", "canal": "opencode"},
        )
        auditor = AuditorConRed(self.auditor, red_de_scope(scope))
        await anyio.to_thread.run_sync(lambda: auditar_sin_fallar(auditor, registro))
        _log.info("llamada rechazada resultado=token_invalido canal=opencode")
        cuerpo = json.dumps({"error": "invalid_token"})
        await send(
            {
                "type": "http.response.start",
                "status": 401,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(cuerpo)).encode()),
                    (b"www-authenticate", f'Bearer resource_metadata="{self.resource_metadata}"'.encode()),
                    (b"cache-control", b"no-store"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": cuerpo.encode()})


def middleware_opencode(config: ConfiguracionMcp, broker: BrokerOAuth, auditor: Auditor) -> list[MiddlewareAsgi]:
    capas: list[MiddlewareAsgi] = []
    if config.origenes_permitidos:
        capas.append(
            MiddlewareAsgi(
                CorsListaCerrada,
                allow_origins=list(config.origenes_permitidos),
                allow_methods=list(METODOS_CORS),
                allow_headers=list(CABECERAS_CORS),
                expose_headers=list(CABECERAS_EXPUESTAS),
                allow_credentials=False,
                max_age=MAX_AGE_CORS,
            )
        )
    capas.append(MiddlewareAsgi(CabeceraIntegracion, servicio=broker.servicio, cabecera=CABECERA_INTEGRACION))
    capas.append(MiddlewareAsgi(SinOAuth, path=config.ruta_opencode, auditor=auditor, resource_metadata=broker.metadata_recurso_url))
    return capas


class EnrutadorCanal:
    """Envía cada petición al FastMCP que corresponde por prefijo de ruta (`/mcp/opencode` vs legado)."""

    def __init__(self, ruta_opencode: str, app_opencode: ASGIApp, app_legacy: ASGIApp) -> None:
        self.ruta_opencode = ruta_opencode.rstrip("/")
        self.app_opencode = app_opencode
        self.app_legacy = app_legacy

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path", "").startswith(self.ruta_opencode):
            await self.app_opencode(scope, receive, send)
            return
        await self.app_legacy(scope, receive, send)


def crear_app_http(
    servidor: FastMCP,
    config: ConfiguracionMcp,
    auditor: Auditor,
    *,
    opencode: FastMCP | None = None,
    broker: BrokerOAuth | None = None,
) -> Any:
    """Root ASGI: del transporte legado, o dual (legado + OpenCode + rutas OAuth) si se compone OpenCode."""
    legacy = servidor.http_app(path=config.path, middleware=middleware_http(config, auditor), stateless_http=True)
    if opencode is None or broker is None or not config.opencode_habilitado:
        return legacy
    app_opencode = opencode.http_app(
        path=config.ruta_opencode, middleware=middleware_opencode(config, broker, auditor), stateless_http=True
    )
    enrutador = EnrutadorCanal(config.ruta_opencode, app_opencode, legacy)

    @asynccontextmanager
    async def lifespan(_app: Any):
        async with AsyncExitStack() as pila:
            await pila.enter_async_context(legacy.router.lifespan_context(legacy))
            await pila.enter_async_context(app_opencode.router.lifespan_context(app_opencode))
            yield

    return Starlette(routes=[*broker.rutas(), Mount("/", app=enrutador)], lifespan=lifespan)


def _conectar_con_limites(dsn: str, **opciones: Any) -> Any:
    return psycopg.connect(
        dsn, connect_timeout=CONNECT_TIMEOUT_SEGUNDOS, options=f"-c statement_timeout={STATEMENT_TIMEOUT_MS}", **opciones
    )


def crear_adaptadores(config: ConfiguracionMcp) -> Adaptadores:
    firmador = None
    if config.firma_privada_path is not None:
        firmador = FirmadorEd25519.desde_pem(config.firma_privada_path)
        _log.info("clave de firma cargada huella=%s", firmador.huella)
    else:
        _log.warning("sin QTPILLO_FIRMA_PRIVADA_PATH: las decisiones quedaran con firma pendiente")
    calendario = None
    if config.ots_calendars:
        calendario = CalendarioOts(config.ots_calendars, httpx.Client(timeout=TIMEOUT_SEGUNDOS))
    return Adaptadores(
        servicio=RepositorioPostgres(config.supabase_api_db_url, conectar=_conectar_con_limites),
        verificador_jwt=VerificadorJwt.desde_configuracion(config.jwks_url, config.jwt_issuer, config.jwt_algoritmos),
        reloj=RelojSistema(),
        huella=HuellaSha256(),
        firmador=firmador,
        calendario=calendario,
    )


def autenticar_cliente_stdio(config: ConfiguracionMcp, adaptadores: Adaptadores) -> ClienteIntegracion:
    """Cliente del proceso stdio; `ErrorDominio('api_key_invalida')` si la clave no autentica (el proceso termina)."""
    assert config.api_key_stdio is not None
    return autenticar_cliente(config.api_key_stdio, servicio=adaptadores.servicio)


def crear_servidor_desde_entorno() -> tuple[ConfiguracionMcp, Adaptadores, FastMCP]:
    config = ConfiguracionMcp.desde_entorno()
    logging.basicConfig(level=config.log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    _log.info("configuracion cargada %r", config)
    adaptadores = crear_adaptadores(config)
    cliente = autenticar_cliente_stdio(config, adaptadores) if config.transporte == "stdio" else None
    if cliente is not None:
        _log.info("cliente stdio autenticado cliente=%s scopes=%s", cliente.id, sorted(cliente.scopes))
    return config, adaptadores, crear_servidor(config, adaptadores, cliente_fijo=cliente)


def crear_broker(config: ConfiguracionMcp, adaptadores: Adaptadores) -> BrokerOAuth:
    """Broker OAuth del canal OpenCode con los adaptadores reales (JWT de Supabase y base `qtpillo_api`)."""
    return BrokerOAuth(config, adaptadores.servicio, adaptadores.verificador_jwt, adaptadores.reloj)


def crear_app_desde_entorno(config: ConfiguracionMcp, adaptadores: Adaptadores, servidor: FastMCP) -> Any:
    """Root HTTP: dual (legado + OpenCode + OAuth) si el canal está configurado; si no, solo el legado."""
    if config.transporte != "http" or not config.opencode_habilitado:
        return crear_app_http(servidor, config, adaptadores.servicio)
    opencode = crear_servidor_opencode(config, adaptadores)
    return crear_app_http(
        servidor, config, adaptadores.servicio, opencode=opencode, broker=crear_broker(config, adaptadores)
    )


__all__ = [
    "ACCION_AUTENTICACION",
    "CABECERAS_CORS",
    "CABECERAS_EXPUESTAS",
    "INSTRUCCIONES",
    "INSTRUCCIONES_OPENCODE",
    "CorsListaCerrada",
    "EnrutadorCanal",
    "METODOS_CORS",
    "NOMBRE",
    "SinApiKey",
    "SinOAuth",
    "autenticar_cliente_stdio",
    "crear_adaptadores",
    "crear_app_desde_entorno",
    "crear_app_http",
    "crear_broker",
    "crear_servidor",
    "crear_servidor_desde_entorno",
    "crear_servidor_opencode",
    "middleware_http",
    "middleware_opencode",
    "proteger_logs_fastmcp",
    "red_de_scope",
]
