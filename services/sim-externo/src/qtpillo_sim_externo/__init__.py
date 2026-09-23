"""Simulador de SSDD/Dei: cliente externo real del servidor MCP y del espejo REST de QTPillo (DA-43).

Ejecuta los escenarios de `packages/contracts/examples/escenarios/` con una api key de integración, igual que lo haría
un sistema externo: MCP por HTTP streamable con el SDK cliente oficial y REST con `httpx`. No toca la base ni importa
código de QTPillo salvo los contratos publicados. QTPillo no emite webhooks: el receptor local solo registra lo que el
sistema externo recibió.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

VERSION = "0.1.0"
TRANSPORTES: tuple[str, ...] = ("mcp", "rest")


@dataclass(frozen=True)
class Respuesta:
    """Desenlace de una llamada por cualquier transporte.

    `codigo` es `None` si la llamada terminó bien; si no, el código del catálogo que devolvió el servidor (o uno local
    `transporte_*` si ni siquiera hubo respuesta). `datos` es la salida estructurada del contrato; nunca contiene
    credenciales porque el servidor no las devuelve.
    """

    codigo: str | None
    datos: dict[str, Any] | None
    duracion_ms: int
    http_estado: int | None = None


__all__ = ["TRANSPORTES", "VERSION", "Respuesta"]
