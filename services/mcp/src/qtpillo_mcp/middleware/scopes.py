"""Defensa de scopes por tool, en todos los transportes (stdio incluido).

FastMCP ofrece `auth=require_scopes(...)`, pero un cliente sin el scope recibe la tool como inexistente
(`Unknown tool`), la tool desaparece de `tools/list` y en stdio no se evalúa. Aquí la tool sigue visible, el cliente
recibe `ToolError("scope_insuficiente")` y el middleware de auditoría deja la fila. La verdad sigue en el dominio
(`cliente.tiene_scope`), que vuelve a comprobarlo.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from fastmcp.server.middleware import CallNext, Middleware, MiddlewareContext
from qtpillo_dominio.casos_uso.integracion import SCOPE_DECIDIR, SCOPE_ESTADISTICAS, SCOPE_INTEGRIDAD, SCOPE_LEER
from qtpillo_dominio.identidad import ClienteIntegracion

from qtpillo_mcp.errores import error_tool

SCOPE_POR_HERRAMIENTA: Mapping[str, str] = {
    "consultar_expediente": SCOPE_LEER,
    "listar_reportes": SCOPE_LEER,
    "aprobar": SCOPE_DECIDIR,
    "rechazar": SCOPE_DECIDIR,
    "verificar_integridad": SCOPE_INTEGRIDAD,
    "estadisticas": SCOPE_ESTADISTICAS,
}
HERRAMIENTAS_DECISION = frozenset({"aprobar", "rechazar"})


class ScopesPorHerramienta(Middleware):
    def __init__(
        self, resolver_cliente: Callable[[], ClienteIntegracion | None], *, inyectar_validador_vacio: bool = True
    ) -> None:
        self._resolver_cliente = resolver_cliente
        self._inyectar = inyectar_validador_vacio

    async def on_call_tool(self, context: MiddlewareContext[Any], call_next: CallNext[Any, Any]) -> Any:
        scope = SCOPE_POR_HERRAMIENTA.get(str(getattr(context.message, "name", "")))
        if scope is not None:
            cliente = self._resolver_cliente()
            if cliente is None:
                raise error_tool("api_key_invalida")
            if not cliente.tiene_scope(scope):
                raise error_tool("scope_insuficiente")
        if not self._inyectar:
            return await call_next(context)
        return await call_next(_validador_ausente_como_vacio(context))


def _validador_ausente_como_vacio(context: MiddlewareContext[Any]) -> MiddlewareContext[Any]:
    """`aprobar`/`rechazar` sin `validador_jwt` (o no texto) llegan al dominio con JWT vacío → `validador_invalido` (E6).

    El argumento es obligatorio en el esquema para que los agentes lo vean; su ausencia no es un error de forma sino
    una decisión sin persona identificada, y así queda auditada.
    """
    mensaje = context.message
    if str(getattr(mensaje, "name", "")) not in HERRAMIENTAS_DECISION:
        return context
    argumentos = dict(getattr(mensaje, "arguments", None) or {})
    if isinstance(argumentos.get("validador_jwt"), str):
        return context
    argumentos["validador_jwt"] = ""
    return context.copy(message=mensaje.model_copy(update={"arguments": argumentos}))


__all__ = ["SCOPE_POR_HERRAMIENTA", "ScopesPorHerramienta"]
