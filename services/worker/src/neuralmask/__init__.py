"""NeuralMask: redaccion y handoff solo-derivada.

Contrato: CA-neuralmask-contrato-persistencia-y-privacidad.
Todo consumidor ordinario (VLM, OCR, backoffice) usa la derivada protegida.
El original solo se toca para generar la derivada o por acceso excepcional
solo-A con motivo codificado (ver migracion 20260909000100).
"""

from .redaccion import (
    CODIGOS_ERROR,
    NeuralMaskError,
    decidir_regiones,
    error_seguro,
    preparar_fila_derivada,
    procesar_con_idempotencia,
    redactar,
    resolver_idempotencia,
    verificar_reconciliacion,
)

try:
    from .handoff import (
        encolar_reintento,
        obtener_para_ocr,
        obtener_para_vlm,
        resolver_fallo,
    )
except ImportError:  # T3: handoff se crea en T4; la redaccion no depende de el.
    encolar_reintento = None  # type: ignore
    obtener_para_ocr = None  # type: ignore
    obtener_para_vlm = None  # type: ignore
    resolver_fallo = None  # type: ignore

__all__ = [
    "CODIGOS_ERROR",
    "NeuralMaskError",
    "decidir_regiones",
    "encolar_reintento",
    "error_seguro",
    "obtener_para_ocr",
    "obtener_para_vlm",
    "preparar_fila_derivada",
    "procesar_con_idempotencia",
    "redactar",
    "resolver_fallo",
    "resolver_idempotencia",
    "verificar_reconciliacion",
]
