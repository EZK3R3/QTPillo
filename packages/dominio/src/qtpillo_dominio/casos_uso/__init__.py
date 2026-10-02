"""Casos de uso de QTPillo, uno por módulo: ingesta (E1, E2), evidencias (E3), decisiones (E4), verificación (E5), integración (E6 y las tools del MCP) y ficha integrada (DA-96).

Todos reciben sus puertos por palabra clave y devuelven modelos generados de `qtpillo_contratos`; ninguno conoce HTTP,
SQL ni criptografía.
"""

from __future__ import annotations

from qtpillo_dominio.casos_uso.decisiones import registrar_decision
from qtpillo_dominio.casos_uso.evidencias import url_evidencia
from qtpillo_dominio.casos_uso.ficha_integrada import consultar_ficha_integrada
from qtpillo_dominio.casos_uso.ingesta import ingerir_reporte, recibir_original
from qtpillo_dominio.casos_uso.integracion import (
    autenticar_cliente,
    consultar_expediente,
    decidir_integracion,
    estadisticas,
    listar_reportes,
    verificar_integridad_integracion,
)
from qtpillo_dominio.casos_uso.verificacion import verificar_expediente

__all__ = [
    "autenticar_cliente",
    "consultar_expediente",
    "consultar_ficha_integrada",
    "decidir_integracion",
    "estadisticas",
    "ingerir_reporte",
    "listar_reportes",
    "recibir_original",
    "registrar_decision",
    "url_evidencia",
    "verificar_expediente",
    "verificar_integridad_integracion",
]
