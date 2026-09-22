"""Límite de llamadas por cliente de integración (cubeta de tokens de FastMCP).

`LimitePorCliente` reutiliza `RateLimitingMiddleware` (su cubeta `TokenBucketRateLimiter` por identificador, con
`get_client_id`) pero solo cuenta `tools/call`: listar herramientas o inicializar la sesión no consume la ráfaga. Al
superarla responde `ToolError("limite_llamadas")` (el middleware de auditoría deja la fila). Cada cliente tiene su
propia cubeta: otro cliente no se ve afectado.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastmcp.server.middleware import CallNext, MiddlewareContext
from fastmcp.server.middleware.rate_limiting import RateLimitingMiddleware
from qtpillo_dominio.identidad import ClienteIntegracion

from qtpillo_mcp.errores import error_tool

SIN_CLIENTE = "sin_cliente"


class LimitePorCliente(RateLimitingMiddleware):
    def __init__(
        self,
        *,
        max_requests_per_second: float,
        burst_capacity: int,
        resolver_cliente: Callable[[], ClienteIntegracion | None],
    ) -> None:
        def identificador(_context: MiddlewareContext[Any]) -> str:
            cliente = resolver_cliente()
            return str(cliente.id) if cliente is not None else SIN_CLIENTE

        super().__init__(
            max_requests_per_second=max_requests_per_second,
            burst_capacity=burst_capacity,
            get_client_id=identificador,
        )

    async def on_request(self, context: MiddlewareContext[Any], call_next: CallNext[Any, Any]) -> Any:
        return await call_next(context)

    async def on_call_tool(self, context: MiddlewareContext[Any], call_next: CallNext[Any, Any]) -> Any:
        if not await self.limiters[self._get_client_identifier(context)].consume():
            raise error_tool("limite_llamadas")
        return await call_next(context)


__all__ = ["SIN_CLIENTE", "LimitePorCliente"]
