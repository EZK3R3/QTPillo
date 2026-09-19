"""Clientes de modelos y fábrica fail-closed de productores PixelGuard."""

from .productores import (
    ProductorNoDisponible,
    construir_productores_por_etapa,
)
from .ia_generada import (
    MODELO_IA_GENERADA,
    PRODUCTOR_IA_GENERADA,
    REVISION_IA_GENERADA,
    SENAL_IA_GENERADA,
    GobiernoIA,
    IAGeneradaError,
    IAGeneradaRemota,
    productor_ia_generada_desactivado,
    revision_autorizada,
)
from .recaptura import (
    MODELO_RECAPTURA,
    PRODUCTOR_RECAPTURA,
    REVISION_RECAPTURA,
    RecapturaDetectorCPU,
    RecapturaError,
)

__all__ = [
    "MODELO_IA_GENERADA",
    "MODELO_RECAPTURA",
    "PRODUCTOR_IA_GENERADA",
    "PRODUCTOR_RECAPTURA",
    "REVISION_IA_GENERADA",
    "REVISION_RECAPTURA",
    "SENAL_IA_GENERADA",
    "GobiernoIA",
    "IAGeneradaError",
    "IAGeneradaRemota",
    "ProductorNoDisponible",
    "RecapturaDetectorCPU",
    "RecapturaError",
    "construir_productores_por_etapa",
    "productor_ia_generada_desactivado",
    "revision_autorizada",
]
