"""Clientes de modelos y fábrica fail-closed de productores PixelGuard."""

from .productores import (
    ProductorNoDisponible,
    construir_productores_por_etapa,
)
from .recaptura import (
    MODELO_RECAPTURA,
    PRODUCTOR_RECAPTURA,
    REVISION_RECAPTURA,
    RecapturaDetectorCPU,
    RecapturaError,
)

__all__ = [
    "MODELO_RECAPTURA",
    "PRODUCTOR_RECAPTURA",
    "REVISION_RECAPTURA",
    "ProductorNoDisponible",
    "RecapturaDetectorCPU",
    "RecapturaError",
    "construir_productores_por_etapa",
]
