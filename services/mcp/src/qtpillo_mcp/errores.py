"""Errores de las tools: el texto de `ToolError` es SIEMPRE un `code` del catálogo cerrado, sin SQL, trazas ni valores.

El cliente MCP recibe `CallToolResult{isError: true, content: [{type: "text", text: "<code>"}]}`; `fastmcp.Client`
lo levanta como `ToolError("<code>")`. El catálogo es el de `qtpillo_dominio.casos_uso.integracion.CATALOGO`, el
mismo que el espejo REST devuelve en `problema.v1.code`.
"""

from __future__ import annotations

from collections.abc import Mapping

from fastmcp.exceptions import ToolError
from qtpillo_dominio.casos_uso.integracion import CATALOGO, al_catalogo
from qtpillo_dominio.errores import ErrorDominio

CODIGOS: tuple[str, ...] = tuple(CATALOGO)
ERROR_INTERNO = "error_interno"

# Descripción de cada código para agentes y para la guía `qtpillo://integracion/guia` (sin datos).
SIGNIFICADO: Mapping[str, str] = {
    "api_key_invalida": "La api key falta, no tiene la forma qtp_<64 hex>, no existe, está desactivada o venció.",
    "scope_insuficiente": "El cliente de integración no tiene el scope que exige la herramienta.",
    "expediente_inexistente": "No hay un expediente con ese número.",
    "decision_estado_invalido": "El expediente no admite esa decisión en su estado actual o su score cambió.",
    "limite_llamadas": "El cliente superó su ráfaga de llamadas; reintentar más tarde.",
    "validador_invalido": "Falta el JWT del validador humano, es inválido o la persona no es validador/administrador.",
    "contrato_invalido": "Los argumentos no cumplen el esquema de la herramienta.",
    "decision_autoevaluacion": "La persona validadora es la autora del reporte y no puede decidirlo.",
    "confirmacion_requerida": "La persona debe confirmar el expediente y la acción en /confirmar-decision y reintentar la misma llamada.",
    "confirmacion_rechazada": "La persona canceló la confirmación de esa decisión.",
    "error_interno": "Fallo interno o de una dependencia; no se expone el detalle.",
}


def codigo_de(exc: BaseException) -> str:
    """Code del catálogo para cualquier excepción; lo no previsto es `error_interno`."""
    if isinstance(exc, ToolError):
        texto = str(exc)
        return texto if texto in CATALOGO else ERROR_INTERNO
    return al_catalogo(exc).code


def error_tool(code: str) -> ToolError:
    return ToolError(code if code in CATALOGO else ERROR_INTERNO)


def desde_error_dominio(exc: ErrorDominio) -> ToolError:
    return error_tool(al_catalogo(exc).code)


__all__ = ["CODIGOS", "ERROR_INTERNO", "SIGNIFICADO", "codigo_de", "desde_error_dominio", "error_tool"]
