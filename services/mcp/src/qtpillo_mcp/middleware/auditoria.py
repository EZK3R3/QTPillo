"""Una fila de `auditoria_log` por llamada atendida (DA-52), en dos capas.

1. El caso de uso de `qtpillo_dominio` audita su invocación (éxito, scope, validación, error) a través de `AuditorMcp`,
   que fija `accion = 'mcp.<tool>'`, completa `duracion_ms` y `detalle.transporte`, normaliza el resultado al catálogo
   y marca la llamada como auditada.
2. `AuditoriaPorLlamada.on_call_tool` abre la llamada, ejecuta la cadena y, en `finally`, inserta la fila SOLO si el
   dominio no llegó a auditar (límite de llamadas, scope negado por la defensa, argumentos fuera de forma, excepción).

Ningún desenlace queda sin rastro: una tool que no existe se audita como `mcp.desconocida` (el nombre pedido va en
`detalle.herramienta` solo si es un identificador corto) y `resources/read` se audita como `mcp.recurso` desde
`on_read_resource`. Una llamada, una fila.

Sobre HTTP la fila lleva además el origen de red en sus columnas propias (`ip`, `user_agent`), como el espejo REST:
la IP del par TCP —nunca `X-Forwarded-For` de un origen que no sea un proxy de `FORWARDED_ALLOW_IPS`, porque el
cliente la controla— y el user agent recortado a
`LONGITUD_USER_AGENT`. Ninguna otra cabecera se registra y nada de esto entra en `detalle`; la retención anula ambas
columnas a los 90 días. En stdio no hay origen de red que registrar y las columnas quedan nulas.

También traduce cualquier desenlace a `ToolError("<code>")` del catálogo y escribe una línea de log estructurada sin
datos personales ni secretos (nunca argumentos, motivo, JWT ni api key).
"""

from __future__ import annotations

import logging
import re
import time
from collections.abc import Mapping
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from typing import Any
from uuid import UUID

import anyio
from fastmcp.exceptions import NotFoundError, ToolError
from fastmcp.exceptions import ValidationError as ErrorValidacionFastmcp
from fastmcp.server.dependencies import get_http_request
from fastmcp.server.middleware import CallNext, Middleware, MiddlewareContext
from pydantic import ValidationError
from starlette.datastructures import Headers
from starlette.types import Scope
from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.casos_uso.integracion import CATALOGO, al_catalogo
from qtpillo_dominio.casos_uso.verificacion import PATRON_EXPEDIENTE
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import Auditor

from qtpillo_mcp.errores import ERROR_INTERNO, codigo_de, error_tool

_log = logging.getLogger("qtpillo_mcp.llamadas")
PREFIJO_ACCION = "mcp."
ACCION_DESCONOCIDA = PREFIJO_ACCION + "desconocida"
ACCION_RECURSO = PREFIJO_ACCION + "recurso"
LONGITUD_USER_AGENT = 200
TRANSPORTES_CON_RED: frozenset[str] = frozenset({"http", "sse"})
PATRON_NOMBRE_SEGURO = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
PATRON_URI_SEGURA = re.compile(r"^[a-z][a-z0-9+.-]{0,15}://[A-Za-z0-9/_.:-]{1,60}$")
HERRAMIENTAS: frozenset[str] = frozenset(
    {"consultar_expediente", "listar_reportes", "aprobar", "rechazar", "verificar_integridad", "estadisticas"}
)


def accion_de(herramienta: str) -> str:
    """`mcp.<tool>` para las seis del contrato; cualquier otro nombre es `mcp.desconocida` (el CHECK de la base solo
    admite `^[a-z_.]{3,60}$`, y el nombre lo elige el cliente)."""
    return PREFIJO_ACCION + herramienta if herramienta in HERRAMIENTAS else ACCION_DESCONOCIDA


@dataclass(frozen=True)
class ContextoRed:
    """Origen de red de una llamada HTTP; vacío en stdio y en el transporte en memoria de las pruebas."""

    ip: str | None = None
    user_agent: str | None = None

    @property
    def vacio(self) -> bool:
        return self.ip is None and self.user_agent is None


SIN_RED = ContextoRed()


def contexto_red(transporte: str) -> ContextoRed:
    """IP del par TCP y user agent recortado de la petición en curso; `SIN_RED` fuera de HTTP o sin petición."""
    if transporte not in TRANSPORTES_CON_RED:
        return SIN_RED
    try:
        peticion = get_http_request()
    except (RuntimeError, LookupError):
        return SIN_RED
    ip = peticion.client.host if peticion.client is not None else None
    user_agent = peticion.headers.get("user-agent")
    return ContextoRed(ip=ip or None, user_agent=user_agent[:LONGITUD_USER_AGENT] if user_agent else None)


def red_de_scope(scope: Scope) -> ContextoRed:
    """Origen de red del scope ASGI: IP del par TCP y user agent recortado; ninguna otra cabecera se registra.

    Detrás de Traefik, uvicorn reescribe `scope["client"]` con `X-Forwarded-For` solo si el par TCP es un proxy de
    `FORWARDED_ALLOW_IPS`; es la misma IP que usan el límite por IP y la auditoría.
    """
    par = scope.get("client")
    ip = par[0] if isinstance(par, (tuple, list)) and par else None
    user_agent = Headers(scope=scope).get("user-agent")
    return ContextoRed(ip=ip or None, user_agent=user_agent[:LONGITUD_USER_AGENT] if user_agent else None)


def escribir_auditoria(auditor: Auditor, registro: RegistroAuditoria, red: ContextoRed = SIN_RED) -> None:
    """Escribe la fila; con origen de red usa `auditar_con_contexto` del adaptador, igual que el espejo REST."""
    con_contexto = getattr(auditor, "auditar_con_contexto", None)
    if red.vacio or not callable(con_contexto):
        auditor.auditar(registro)
        return
    con_contexto(registro, ip=red.ip, user_agent=red.user_agent)


@dataclass(frozen=True)
class AuditorConRed:
    """`Auditor` que añade el origen de red; deja que `auditar_sin_fallar` siga siendo el único que traga el fallo."""

    base: Auditor
    red: ContextoRed = SIN_RED

    def auditar(self, registro: RegistroAuditoria) -> None:
        escribir_auditoria(self.base, registro, self.red)


@dataclass
class LlamadaMcp:
    """Estado de una llamada; la misma instancia llega al hilo de la tool (el contexto se copia, el objeto no)."""

    herramienta: str
    transporte: str
    cliente: ClienteIntegracion | None
    accion: str = ""
    red: ContextoRed = SIN_RED
    inicio: float = field(default_factory=time.monotonic)
    auditado: bool = False
    detalle: dict[str, object] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.accion:
            self.accion = accion_de(self.herramienta)

    def duracion_ms(self) -> int:
        return max(0, int((time.monotonic() - self.inicio) * 1000))


_llamada: ContextVar[LlamadaMcp | None] = ContextVar("qtpillo_mcp_llamada", default=None)


def llamada_actual() -> LlamadaMcp | None:
    return _llamada.get()


def resultado_catalogo(resultado: str) -> str:
    """`ok` o un code del catálogo; los codes de la verificación pública se traducen como en el espejo REST."""
    if resultado == "ok" or resultado in CATALOGO:
        return resultado
    try:
        return al_catalogo(ErrorDominio(resultado, "dependencia")).code
    except ValueError:
        return ERROR_INTERNO


def numero_si_valido(valor: object) -> str | None:
    return valor if isinstance(valor, str) and PATRON_EXPEDIENTE.fullmatch(valor) else None


class AuditorMcp:
    """Puerto `Auditor` que reciben los casos de uso dentro de una tool: misma fila, con la acción y el canal del MCP."""

    def __init__(self, base: Auditor, llamada: LlamadaMcp) -> None:
        self._base = base
        self._llamada = llamada

    def auditar(self, registro: RegistroAuditoria) -> None:
        self._llamada.auditado = True
        detalle: dict[str, object] = {**self._llamada.detalle, **registro.detalle, "transporte": self._llamada.transporte}
        escribir_auditoria(
            self._base,
            replace(
                registro,
                accion=self._llamada.accion,
                resultado=resultado_catalogo(registro.resultado),
                duracion_ms=registro.duracion_ms if registro.duracion_ms else self._llamada.duracion_ms(),
                detalle=detalle,
            ),
            self._llamada.red,
        )


class AuditoriaPorLlamada(Middleware):
    """Middleware exterior de `tools/call` y `resources/read`: abre la `LlamadaMcp`, traduce los errores de tool y
    garantiza la fila de auditoría de todo desenlace atendido."""

    def __init__(self, auditor: Auditor, resolver_cliente: Any) -> None:
        self._auditor = auditor
        self._resolver_cliente = resolver_cliente

    async def on_call_tool(self, context: MiddlewareContext[Any], call_next: CallNext[Any, Any]) -> Any:
        nombre = str(getattr(context.message, "name", ""))
        argumentos: Mapping[str, object] = getattr(context.message, "arguments", None) or {}
        transporte = _transporte(context)
        llamada = LlamadaMcp(
            herramienta=nombre,
            transporte=transporte,
            cliente=self._resolver_cliente(),
            red=contexto_red(transporte),
        )
        numero = numero_si_valido(argumentos.get("numero_expediente"))
        if numero is not None:
            llamada.detalle["numero_expediente"] = numero
        if nombre not in HERRAMIENTAS and PATRON_NOMBRE_SEGURO.fullmatch(nombre):
            llamada.detalle["herramienta"] = nombre
        token = _llamada.set(llamada)
        resultado = "ok"
        try:
            return await call_next(context)
        except NotFoundError:
            resultado = "contrato_invalido"
            raise
        except (ValidationError, ErrorValidacionFastmcp) as exc:
            resultado = "contrato_invalido"
            raise error_tool(resultado) from exc
        except ToolError as exc:
            resultado = codigo_de(exc)
            raise error_tool(resultado) from exc
        except ErrorDominio as exc:
            resultado = codigo_de(exc)
            raise error_tool(resultado) from exc
        except Exception as exc:  # noqa: BLE001 — sin trazas hacia el cliente; el log solo lleva el tipo
            resultado = ERROR_INTERNO
            _log.error("error interno herramienta=%s tipo=%s", nombre, type(exc).__name__)
            raise error_tool(ERROR_INTERNO) from exc
        finally:
            _llamada.reset(token)
            por_dominio = llamada.auditado
            if not por_dominio:
                await self._auditar_respaldo(llamada, resultado)
            _log.info(
                "llamada herramienta=%s cliente=%s transporte=%s resultado=%s duracion_ms=%d auditada_por=%s",
                nombre if nombre in HERRAMIENTAS else "desconocida",
                llamada.cliente.id if llamada.cliente else "-",
                transporte,
                resultado,
                llamada.duracion_ms(),
                "dominio" if por_dominio else ("middleware" if llamada.auditado else "ninguna"),
            )

    async def on_read_resource(self, context: MiddlewareContext[Any], call_next: CallNext[Any, Any]) -> Any:
        """`resources/read` deja su propia fila `mcp.recurso`: la guía es pública para un cliente autenticado, pero
        leerla es actividad del cliente y no puede quedar fuera del registro. No traduce el error (los recursos son
        estáticos y FastMCP ya enmascara el detalle); solo lo clasifica para la fila."""
        uri = str(getattr(context.message, "uri", ""))
        transporte = _transporte(context)
        llamada = LlamadaMcp(
            herramienta="",
            transporte=transporte,
            cliente=self._resolver_cliente(),
            accion=ACCION_RECURSO,
            red=contexto_red(transporte),
        )
        if PATRON_URI_SEGURA.fullmatch(uri):
            llamada.detalle["recurso"] = uri
        resultado = "ok"
        try:
            return await call_next(context)
        except (NotFoundError, ValidationError, ErrorValidacionFastmcp):
            resultado = "contrato_invalido"
            raise
        except (ToolError, ErrorDominio) as exc:
            resultado = codigo_de(exc)
            raise
        except Exception as exc:  # noqa: BLE001 — el log solo lleva el tipo; FastMCP enmascara el detalle
            resultado = ERROR_INTERNO
            _log.error("error interno recurso tipo=%s", type(exc).__name__)
            raise
        finally:
            await self._auditar_respaldo(llamada, resultado)
            _log.info(
                "recurso cliente=%s transporte=%s resultado=%s duracion_ms=%d",
                llamada.cliente.id if llamada.cliente else "-",
                transporte,
                resultado,
                llamada.duracion_ms(),
            )

    async def _auditar_respaldo(self, llamada: LlamadaMcp, resultado: str) -> None:
        cliente_id: UUID | None = llamada.cliente.id if llamada.cliente else None
        registro = RegistroAuditoria(
            accion=llamada.accion,
            actor_tipo="integracion",
            resultado=resultado_catalogo(resultado),
            cliente_integracion_id=cliente_id,
            detalle={**llamada.detalle, "transporte": llamada.transporte},
            duracion_ms=llamada.duracion_ms(),
        )
        llamada.auditado = True
        auditor = AuditorConRed(self._auditor, llamada.red)
        await anyio.to_thread.run_sync(lambda: auditar_sin_fallar(auditor, registro))


def _transporte(context: MiddlewareContext[Any]) -> str:
    fastmcp_context = context.fastmcp_context
    transporte = getattr(fastmcp_context, "transport", None) if fastmcp_context is not None else None
    return {"streamable-http": "http", "stdio": "stdio", "sse": "sse"}.get(str(transporte), "memoria")


__all__ = [
    "ACCION_DESCONOCIDA",
    "ACCION_RECURSO",
    "HERRAMIENTAS",
    "LONGITUD_USER_AGENT",
    "PREFIJO_ACCION",
    "SIN_RED",
    "AuditorConRed",
    "AuditorMcp",
    "AuditoriaPorLlamada",
    "ContextoRed",
    "LlamadaMcp",
    "accion_de",
    "contexto_red",
    "escribir_auditoria",
    "llamada_actual",
    "numero_si_valido",
    "red_de_scope",
    "resultado_catalogo",
]
