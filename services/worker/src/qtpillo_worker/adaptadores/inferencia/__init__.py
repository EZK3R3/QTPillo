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
from .neurocnt_vlm import (
    CLAVE_MODELO_NEUROCNT_VLM,
    ErrorNeuroCNTVLM,
    NeuroCNTVLMInntiDev,
    PROMPT_VERSION_NEUROCNT_VLM,
    REVISION_NEUROCNT_VLM,
)
from .neurocnt_vlm_video import (
    CLAVE_MODELO_NEUROCNT_VLM_VIDEO,
    ErrorNeuroCNTVideo,
    NeuroCNTVLMVideoInntiDev,
    PROMPT_VERSION_NEUROCNT_VLM_VIDEO,
    REVISION_NEUROCNT_VLM_VIDEO,
)
from .runt_mock import (
    CASOS_RUNT,
    MODELO_RUNT_MOCK,
    PRODUCTOR_RUNT_MOCK,
    RUNT_REVISION,
    RuntMockError,
    generar_respuesta_cruda,
    normalizar_ficha,
    productor_runt_desactivado,
    productor_runt_mock,
)

__all__ = [
    "MODELO_IA_GENERADA",
    "MODELO_RECAPTURA",
    "MODELO_RUNT_MOCK",
    "PRODUCTOR_IA_GENERADA",
    "PRODUCTOR_RECAPTURA",
    "PRODUCTOR_RUNT_MOCK",
    "REVISION_IA_GENERADA",
    "REVISION_RECAPTURA",
    "RUNT_REVISION",
    "SENAL_IA_GENERADA",
    "CASOS_RUNT",
    "GobiernoIA",
    "IAGeneradaError",
    "IAGeneradaRemota",
    "ProductorNoDisponible",
    "RecapturaDetectorCPU",
    "RecapturaError",
    "RuntMockError",
    "construir_productores_por_etapa",
    "generar_respuesta_cruda",
    "normalizar_ficha",
    "productor_runt_desactivado",
    "productor_runt_mock",
    "CLAVE_MODELO_NEUROCNT_VLM",
    "CLAVE_MODELO_NEUROCNT_VLM_VIDEO",
    "ErrorNeuroCNTVLM",
    "ErrorNeuroCNTVideo",
    "NeuroCNTVLMInntiDev",
    "NeuroCNTVLMVideoInntiDev",
    "PROMPT_VERSION_NEUROCNT_VLM",
    "PROMPT_VERSION_NEUROCNT_VLM_VIDEO",
    "REVISION_NEUROCNT_VLM",
    "REVISION_NEUROCNT_VLM_VIDEO",
    "productor_ia_generada_desactivado",
    "revision_autorizada",
]
