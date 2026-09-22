"""Tool `estadisticas` (scope `estadisticas:leer`): métricas del piloto y conteos, de un solo origen por consulta."""

# Sin `from __future__ import annotations`: FastMCP lee las anotaciones de estas funciones anidadas en tiempo de registro.

from typing import Annotated

from fastmcp import FastMCP
from pydantic import Field
from qtpillo_contratos import EstadisticasIntegracionV1
from qtpillo_dominio.casos_uso.integracion import estadisticas
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp.errores import desde_error_dominio
from qtpillo_mcp.herramientas.comun import LECTURA, Dependencias, esquema_salida

OrigenEstadisticas = EstadisticasIntegracionV1.model_fields["origen"].annotation

DESCRIPCION_ESTADISTICAS = (
    "Devuelve las métricas del piloto (contrato estadisticas_integracion.v1): cobertura de corridas reales y "
    "simuladas; con origen=real, precisión/recall/F1 anti-fraude por categoría, accuracy del código de infracción, "
    "exactitud OCR, latencias p50/p95, integridad de las cadenas y guardrails; y conteos por estado y por código. "
    "Nunca mezcla orígenes: origen=simulado devuelve metricas null. Scope: estadisticas:leer. Sin datos personales. "
    'Ejemplo: {"origen": "real"}. Errores: api_key_invalida, scope_insuficiente, contrato_invalido, limite_llamadas, '
    "error_interno."
)


def registrar(servidor: FastMCP, dependencias: Dependencias) -> None:
    @servidor.tool(
        name="estadisticas",
        title="Estadísticas del piloto",
        description=DESCRIPCION_ESTADISTICAS,
        annotations=LECTURA,
        output_schema=esquema_salida("qtpillo_contratos.estadisticas_integracion_v1.EstadisticasIntegracionV1"),
        tags={"estadisticas:leer"},
    )
    def estadisticas_tool(
        origen: Annotated[OrigenEstadisticas, Field(description="real (defecto) o simulado.")] = "real",  # type: ignore[valid-type]
    ) -> EstadisticasIntegracionV1:
        try:
            return estadisticas(
                dependencias.cliente(),
                origen,
                servicio=dependencias.adaptadores.servicio,
                auditor=dependencias.auditor(),
                reloj=dependencias.adaptadores.reloj,
            )
        except ErrorDominio as exc:
            raise desde_error_dominio(exc) from exc


__all__ = ["DESCRIPCION_ESTADISTICAS", "registrar"]
