"""Motor de video NeuroCNT (CA-motor-video-hechos): análisis del clip por el VLM de video.

Expone el caso de uso `analizar_clip_video` con tristate observable y fallos seguros, sin DDL ni
publicación de propuestas. El adaptador del proveedor vive en `adaptadores.inferencia`.
"""

from __future__ import annotations

from .analizar_clip import (
    DURACION_MAX_MS,
    DURACION_MIN_MS,
    MAX_CLIP_BYTES,
    ResultadoAnalisisVideo,
    analizar_clip_video,
)
from .flujo_normativo_video import (
    PROMPT_VERSION_EVALUACION_VIDEO,
    ResultadoNormativoVideo,
    ejecutar_normativo_video,
)

__all__ = [
    "DURACION_MAX_MS",
    "DURACION_MIN_MS",
    "MAX_CLIP_BYTES",
    "PROMPT_VERSION_EVALUACION_VIDEO",
    "ResultadoAnalisisVideo",
    "ResultadoNormativoVideo",
    "analizar_clip_video",
    "ejecutar_normativo_video",
]
