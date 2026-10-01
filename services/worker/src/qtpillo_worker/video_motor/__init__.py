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

__all__ = [
    "DURACION_MAX_MS",
    "DURACION_MIN_MS",
    "MAX_CLIP_BYTES",
    "ResultadoAnalisisVideo",
    "analizar_clip_video",
]
