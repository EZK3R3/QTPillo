"""Recurso MCP `qtpillo://integracion/guia`: catálogo de tools, scopes y errores en Markdown, estático y sin datos."""

from __future__ import annotations

from fastmcp import FastMCP

from qtpillo_mcp.errores import SIGNIFICADO
from qtpillo_mcp.middleware.scopes import SCOPE_POR_HERRAMIENTA

URI_GUIA = "qtpillo://integracion/guia"


def texto_guia() -> str:
    filas_tools = "\n".join(f"| `{tool}` | `{scope}` |" for tool, scope in SCOPE_POR_HERRAMIENTA.items())
    filas_errores = "\n".join(f"| `{code}` | {texto} |" for code, texto in SIGNIFICADO.items())
    return (
        "# QTPillo — guía de integración MCP\n\n"
        "Autenticación: `Authorization: Bearer qtp_<64 hex>` (HTTP) o `QTPILLO_MCP_API_KEY` (stdio). "
        "Un agente no decide: `aprobar` y `rechazar` exigen `validador_jwt`, el JWT de un validador humano de QTPillo. "
        "Nunca se devuelven datos personales sin `datos_personales:leer` (no se concede por defecto).\n\n"
        "| tool | scope |\n|---|---|\n" + filas_tools + "\n\n"
        "Un error llega como resultado `isError: true` cuyo texto es el código.\n\n"
        "| código | significado |\n|---|---|\n" + filas_errores + "\n"
    )


def registrar(servidor: FastMCP) -> None:
    @servidor.resource(
        URI_GUIA,
        name="guia_integracion",
        description="Catálogo de tools, scopes y códigos de error del servidor MCP de QTPillo (sin datos).",
        mime_type="text/markdown",
    )
    def guia() -> str:
        return texto_guia()


__all__ = ["URI_GUIA", "registrar", "texto_guia"]
