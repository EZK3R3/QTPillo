"""Las seis tools del contrato 5↔6, fachada de `qtpillo_dominio` (ninguna regla de negocio vive aquí).

| tool | scope | salida |
|---|---|---|
| `consultar_expediente` | `expedientes:leer` (+ `datos_personales:leer` opcional) | `expediente_integracion.v1` |
| `listar_reportes` | `expedientes:leer` | `listado_reportes.v1` |
| `aprobar` / `rechazar` | `expedientes:decidir` + JWT de validador humano | `decision_integracion.v1` |
| `verificar_integridad` | `integridad:verificar` | `verificacion_expediente.v1` |
| `estadisticas` | `estadisticas:leer` | `estadisticas_integracion.v1` |

`outputSchema` es el JSON Schema literal de `packages/contracts` (`qtpillo_contratos.ESQUEMAS`), no uno derivado.
Las tools son síncronas (FastMCP las ejecuta en un hilo con el contexto copiado) porque los adaptadores lo son.
"""

from __future__ import annotations

from fastmcp import FastMCP

from qtpillo_mcp.herramientas import decisiones, estadisticas, expedientes, guia, integridad
from qtpillo_mcp.herramientas.comun import Dependencias

NOMBRES: tuple[str, ...] = (
    "consultar_expediente",
    "listar_reportes",
    "aprobar",
    "rechazar",
    "verificar_integridad",
    "estadisticas",
)


def registrar_herramientas(servidor: FastMCP, dependencias: Dependencias) -> None:
    expedientes.registrar(servidor, dependencias)
    decisiones.registrar(servidor, dependencias)
    integridad.registrar(servidor, dependencias)
    estadisticas.registrar(servidor, dependencias)
    guia.registrar(servidor)


__all__ = ["NOMBRES", "Dependencias", "registrar_herramientas"]
