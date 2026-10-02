"""Video anonimizado temporal (CA-backoffice-visor-secuencia, T4).

Módulos:
- `generador`: genera el mp4 anonimizado bajo demanda (fail-closed), lo sube al bucket
  temporal y purga las copias vencidas; el procesamiento ordinario NUNCA genera mp4.
"""

from __future__ import annotations

from .generador import (
    BUCKET_ORIGINALES,
    BUCKET_TEMPORALES,
    FFMPEG_TIMEOUT_S,
    MODELO_VIDEO,
    TTL_DEFAULT_S,
    DependenciasVideoTemporal,
    ErrorVideoTemporal,
    RepositorioVideoTemporal,
    generar_video_temporal,
    purgar_videos_vencidos,
)

__all__ = [
    "BUCKET_ORIGINALES",
    "BUCKET_TEMPORALES",
    "FFMPEG_TIMEOUT_S",
    "MODELO_VIDEO",
    "TTL_DEFAULT_S",
    "DependenciasVideoTemporal",
    "ErrorVideoTemporal",
    "RepositorioVideoTemporal",
    "generar_video_temporal",
    "purgar_videos_vencidos",
]
