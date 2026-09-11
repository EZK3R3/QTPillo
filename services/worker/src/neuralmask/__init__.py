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
        CapacidadDerivada,
        afirmar_capacidad,
        emitir_capacidad_derivada,
        encolar_reintento,
        obtener_para_ocr,
        obtener_para_ocr_con_capacidad,
        obtener_para_vlm,
        resolver_fallo,
    )
except ImportError:  # T3: handoff se crea en T4; la redaccion no depende de el.
    CapacidadDerivada = None  # type: ignore
    afirmar_capacidad = None  # type: ignore
    emitir_capacidad_derivada = None  # type: ignore
    encolar_reintento = None  # type: ignore
    obtener_para_ocr = None  # type: ignore
    obtener_para_ocr_con_capacidad = None  # type: ignore
    obtener_para_vlm = None  # type: ignore
    resolver_fallo = None  # type: ignore

try:
    from .pipeline import (
        CODIGO_ENTREGA_PREPARADA,
        CONSUMIDORES_MANIFIESTO,
        ORDEN_ETAPAS,
        procesar_imagen,
        procesar_lote,
    )
except ImportError:  # CA blur: pipeline se crea en T1; sin el no hay orquestador.
    CODIGO_ENTREGA_PREPARADA = None  # type: ignore
    CONSUMIDORES_MANIFIESTO = None  # type: ignore
    ORDEN_ETAPAS = None  # type: ignore
    procesar_imagen = None  # type: ignore
    procesar_lote = None  # type: ignore

try:
    from .deteccion import (
        DetectorRostrosPlacas,
        detectar,
        validar_detecciones,
    )
except ImportError:  # Sin deteccion local no hay inferencia real.
    DetectorRostrosPlacas = None  # type: ignore
    detectar = None  # type: ignore
    validar_detecciones = None  # type: ignore

__all__ = [
    "CODIGOS_ERROR",
    "CODIGO_ENTREGA_PREPARADA",
    "CONSUMIDORES_MANIFIESTO",
    "CapacidadDerivada",
    "NeuralMaskError",
    "ORDEN_ETAPAS",
    "DetectorRostrosPlacas",
    "afirmar_capacidad",
    "decidir_regiones",
    "detectar",
    "emitir_capacidad_derivada",
    "encolar_reintento",
    "error_seguro",
    "obtener_para_ocr",
    "obtener_para_ocr_con_capacidad",
    "obtener_para_vlm",
    "preparar_fila_derivada",
    "procesar_con_idempotencia",
    "procesar_imagen",
    "procesar_lote",
    "redactar",
    "resolver_fallo",
    "resolver_idempotencia",
    "validar_detecciones",
    "verificar_reconciliacion",
]
