"""Worker de video (CA-worker-video-clip): procesamiento del clip y fotogramas anonimizados.

Modulos:
- `ffmpeg`: sondaje/remux-copy/extraccion de 5 fotogramas clave (binario real).
- `anonimizacion`: EgoBlur Gen2 por fotograma, fail-closed de placas.
- `caso_uso`: orquestacion con puertos inyectables (hash, idempotencia, cierre).
- `persistencia`: repositorio Postgres de `clips_fotogramas` (lote 124).
- `orquestacion`: integracion end-to-end (Storage + repositorio + T1-T3).
- `lectura`: resultado observable y fotogramas por `reporte_id`.
- `errores`: envelope cerrado sin PII y observabilidad `[VideoWorker]`.
"""

from __future__ import annotations

from .anonimizacion import anonimizar_fotograma_clip, regiones_ocultas
from .caso_uso import (
    MODELO_CLAVE,
    NUM_FOTOGRAMAS_CLAVE,
    FotogramaClave,
    PuertosClip,
    ResultadoProcesamientoClip,
    procesar_clip_video,
)
from .errores import CODIGOS_ERROR, ETAPAS, ErrorVideoClip, log_video_worker, ref_nueva
from .ffmpeg import (
    FFMPEG_TIMEOUT_S,
    detectar_contenedor,
    extraer_fotogramas_clave,
    preparar_fotogramas_clave,
    remuxar_clip,
    sondar_clip,
)
from .lectura import ESTADO_NO_ENCONTRADO, obtener_resultado_clip
from .orquestacion import (
    BUCKET_DERIVADAS,
    BUCKET_ORIGINALES,
    BUCKET_RECIBIDOS,
    DependenciasClip,
    construir_dependencias_clip,
    construir_puertos_clip,
    ejecutar_procesamiento_clip,
)
from .persistencia import RepositorioClips

__all__ = [
    "BUCKET_DERIVADAS",
    "BUCKET_ORIGINALES",
    "BUCKET_RECIBIDOS",
    "CODIGOS_ERROR",
    "ESTADO_NO_ENCONTRADO",
    "ETAPAS",
    "DependenciasClip",
    "ErrorVideoClip",
    "FFMPEG_TIMEOUT_S",
    "FotogramaClave",
    "MODELO_CLAVE",
    "NUM_FOTOGRAMAS_CLAVE",
    "PuertosClip",
    "RepositorioClips",
    "ResultadoProcesamientoClip",
    "anonimizar_fotograma_clip",
    "construir_dependencias_clip",
    "construir_puertos_clip",
    "detectar_contenedor",
    "ejecutar_procesamiento_clip",
    "extraer_fotogramas_clave",
    "log_video_worker",
    "obtener_resultado_clip",
    "preparar_fotogramas_clave",
    "procesar_clip_video",
    "ref_nueva",
    "regiones_ocultas",
    "remuxar_clip",
    "sondar_clip",
]
