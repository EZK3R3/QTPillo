"""Middleware MCP de QTPillo, de fuera hacia dentro: auditoría por llamada → límite por cliente → scopes → tool."""

from qtpillo_mcp.middleware.auditoria import (
    ACCION_DESCONOCIDA,
    ACCION_RECURSO,
    SIN_RED,
    AuditorConRed,
    AuditoriaPorLlamada,
    AuditorMcp,
    ContextoRed,
    LlamadaMcp,
    escribir_auditoria,
    llamada_actual,
)
from qtpillo_mcp.middleware.limites import LimitePorCliente
from qtpillo_mcp.middleware.scopes import SCOPE_POR_HERRAMIENTA, ScopesPorHerramienta

__all__ = [
    "ACCION_DESCONOCIDA",
    "ACCION_RECURSO",
    "SCOPE_POR_HERRAMIENTA",
    "SIN_RED",
    "AuditorConRed",
    "AuditorMcp",
    "AuditoriaPorLlamada",
    "ContextoRed",
    "LimitePorCliente",
    "LlamadaMcp",
    "ScopesPorHerramienta",
    "escribir_auditoria",
    "llamada_actual",
]
