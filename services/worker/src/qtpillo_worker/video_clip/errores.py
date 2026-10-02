"""Errores cerrados y observabilidad del worker de video (CA-worker-video-clip).

Espeja el envelope seguro de NeuralMask (`{codigo, reintentable, ref_ejecucion}`)
sin PII: nunca placa, bbox, ruta completa, bytes, URL ni credencial. Los codigos
son un enum cerrado (D10 del plan): un codigo fuera del conjunto es un bug de
programacion, no un dato de entrada.
"""

from __future__ import annotations

import datetime
import logging
import uuid

_log = logging.getLogger("video_worker")

#: Enum cerrado de codigos de fallo del procesamiento de clip (D10).
#: `runtime_ausente` (CA-worker-clips-automatico T4): falta un binario/insumo del runtime
#: operativo (ffmpeg/ffprobe); es una falla del worker, distinguible del error del clip y
#: NO reintentable cuando el binario no existe en la imagen.
CODIGOS_ERROR = (
    "hash_mismatch",
    "hash_no_verificable",
    "ffmpeg_fallo",
    "egoblur_fallo",
    "storage_fallo",
    "persistencia_fallo",
    "salida_invalida",
    "runtime_ausente",
)

#: Etapas reconocibles del pipeline de video (para observabilidad sin PII).
ETAPAS = (
    "idempotencia",
    "descarga",
    "hash",
    "sondaje",
    "remux",
    "extraccion",
    "anonimizacion",
    "persistencia",
    "reconciliacion",
    "cierre",
)


class ErrorVideoClip(Exception):
    """Fallo fail-closed del procesamiento de video con envelope seguro (sin PII)."""

    def __init__(self, codigo: str, reintentable: bool, ref_ejecucion: str, etapa: str = "desconocida"):
        if codigo not in CODIGOS_ERROR:
            raise ValueError("codigo fuera del enum cerrado: %r" % (codigo,))
        if etapa not in ETAPAS and etapa != "desconocida":
            # La etapa es diagnostico interno; no se rechaza un valor nuevo, solo se normaliza.
            etapa = "desconocida"
        super().__init__(codigo)
        self.codigo = codigo
        self.reintentable = bool(reintentable)
        self.ref_ejecucion = ref_ejecucion
        self.etapa = etapa

    def envelope(self) -> dict:
        return {
            "codigo": self.codigo,
            "reintentable": self.reintentable,
            "ref_ejecucion": self.ref_ejecucion,
            "etapa": self.etapa,
        }


def ref_nueva() -> str:
    """Referencia de ejecucion opaca (sin PII)."""
    return str(uuid.uuid4())


def log_video_worker(
    etapa: str,
    ref_ejecucion: str,
    *,
    reporte_id: str | None = None,
    estado: str = "ok",
    dur_ms: float = 0.0,
    codigo: str | None = None,
) -> str:
    """Emite y retorna una linea de log sin PII (patron `[NeuralMask]`).

    Nunca incluye placa, bbox, ruta completa, bytes, URL, IP ni credencial.
    """
    ts = datetime.datetime.now(datetime.timezone.utc).isoformat()
    partes = [
        "[VideoWorker]",
        ts,
        "ref=%s" % ref_ejecucion,
        "etapa=%s" % etapa,
        "estado=%s" % estado,
        "dur_ms=%d" % int(dur_ms),
    ]
    if reporte_id:
        partes.append("reporte=%s" % reporte_id)
    if codigo:
        partes.append("codigo=%s" % codigo)
    linea = " ".join(partes)
    _log.info(linea)
    return linea


__all__ = [
    "CODIGOS_ERROR",
    "ETAPAS",
    "ErrorVideoClip",
    "log_video_worker",
    "ref_nueva",
]
