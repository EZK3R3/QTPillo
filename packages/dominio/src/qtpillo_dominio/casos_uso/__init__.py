"""Casos de uso de QTPillo, uno por módulo: ingesta (E1, E2), evidencias (E3), decisiones (E4), verificación (E5) e integración (E6).

Todos reciben sus puertos por palabra clave y devuelven modelos generados de `qtpillo_contratos`; ninguno conoce HTTP,
SQL ni criptografía.
"""

from __future__ import annotations

from qtpillo_dominio.casos_uso.decisiones import registrar_decision
from qtpillo_dominio.casos_uso.evidencias import url_evidencia
from qtpillo_dominio.casos_uso.ingesta import ingerir_reporte, recibir_original
from qtpillo_dominio.casos_uso.integracion import autenticar_cliente, verificar_integridad_integracion
from qtpillo_dominio.casos_uso.verificacion import verificar_expediente

__all__ = [
    "autenticar_cliente",
    "ingerir_reporte",
    "recibir_original",
    "registrar_decision",
    "url_evidencia",
    "verificar_expediente",
    "verificar_integridad_integracion",
]
