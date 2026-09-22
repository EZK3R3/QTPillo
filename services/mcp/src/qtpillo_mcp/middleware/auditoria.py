"""Una fila de `auditoria_log` por llamada a una tool (DA-51), en dos capas.

1. El caso de uso de `qtpillo_dominio` audita su invocación (éxito, scope, validación, error) a través de `AuditorMcp`,
   que fija `accion = 'mcp.<tool>'`, completa `duracion_ms` y `detalle.transporte`, normaliza el resultado al catálogo
   y marca la llamada como auditada.
2. `AuditoriaPorLlamada.on_call_tool` abre la llamada, ejecuta la cadena y, en `finally`, inserta la fila SOLO si el
   dominio no llegó a auditar (límite de llamadas, scope negado por la defensa, argumentos fuera de forma, excepción).

También traduce cualquier desenlace a `ToolError("<code>")` del catálogo y escribe una línea de log estructurada sin
datos personales ni secretos (nunca argumentos, motivo, JWT ni api key).
"""

from __future__ import annotations

import logging
import time
from collections.abc import Mapping
from contextvars import ContextVar
from dataclasses import dataclass, field, replace
from typing import Any
from uuid import UUID

import anyio
from fastmcp.exceptions import NotFoundError, ToolError
from fastmcp.exceptions import ValidationError as ErrorValidacionFastmcp
from fastmcp.server.middleware import CallNext, Middleware, MiddlewareContext
from pydantic import ValidationError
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
HERRAMIENTAS: frozenset[str] = frozenset(
    {"consultar_expediente", "listar_reportes", "aprobar", "rechazar", "verificar_integridad", "estadisticas"}
)


@dataclass
class LlamadaMcp:
    """Estado de una llamada; la misma instancia llega al hilo de la tool (el contexto se copia, el objeto no)."""

    herramienta: str
    transporte: str
    cliente: ClienteIntegracion | None
    inicio: float = field(default_factory=time.monotonic)
    auditado: bool = False
    detalle: dict[str, object] = field(default_factory=dict)

    @property
    def accion(self) -> str:
        return PREFIJO_ACCION + self.herramienta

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
        self._base.auditar(
            replace(
                registro,
                accion=self._llamada.accion,
                resultado=resultado_catalogo(registro.resultado),
                duracion_ms=registro.duracion_ms if registro.duracion_ms else self._llamada.duracion_ms(),
                detalle=detalle,
            )
        )


class AuditoriaPorLlamada(Middleware):
    """Middleware exterior de `tools/call`: abre la `LlamadaMcp`, traduce errores y garantiza la fila de auditoría."""

    def __init__(self, auditor: Auditor, resolver_cliente: Any) -> None:
        self._auditor = auditor
        self._resolver_cliente = resolver_cliente

    async def on_call_tool(self, context: MiddlewareContext[Any], call_next: CallNext[Any, Any]) -> Any:
        nombre = str(getattr(context.message, "name", ""))
        argumentos: Mapping[str, object] = getattr(context.message, "arguments", None) or {}
        transporte = _transporte(context)
        llamada = LlamadaMcp(herramienta=nombre, transporte=transporte, cliente=self._resolver_cliente())
        numero = numero_si_valido(argumentos.get("numero_expediente"))
        if numero is not None:
            llamada.detalle["numero_expediente"] = numero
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
            if not por_dominio and nombre in HERRAMIENTAS:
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
        await anyio.to_thread.run_sync(lambda: auditar_sin_fallar(self._auditor, registro))


def _transporte(context: MiddlewareContext[Any]) -> str:
    fastmcp_context = context.fastmcp_context
    transporte = getattr(fastmcp_context, "transport", None) if fastmcp_context is not None else None
    return {"streamable-http": "http", "stdio": "stdio", "sse": "sse"}.get(str(transporte), "memoria")


__all__ = [
    "HERRAMIENTAS",
    "PREFIJO_ACCION",
    "AuditorMcp",
    "AuditoriaPorLlamada",
    "LlamadaMcp",
    "llamada_actual",
    "numero_si_valido",
    "resultado_catalogo",
]
