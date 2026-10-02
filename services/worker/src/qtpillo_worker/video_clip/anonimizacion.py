"""Puente de anonimizacion por fotograma de video (CA-worker-video-clip, T3).

Delega en el pipeline NeuralMask/EgoBlur **por fotograma**: deteccion local
EgoBlur Gen2 JIT (runtime aislado; nunca se importa torch en el proceso worker)
-> `decidir_regiones` (fail-closed) -> `redactar` (pixelado + JPEG q92 +
miniatura WEBP q85 desde los pixeles ya protegidos).

Politica (D6 del plan, no reabrir):

- `vehiculos=None` y `ubicacion_objetivo=None` (default de este CA) => TODOS
  los rostros y TODAS las placas se ocultan.
- Solo se conserva una placa si hay EXACTAMENTE un `es_objetivo=true` con `id`
  no vacio y la deteccion vincula ese mismo `vehiculo_id` (logica ya
  implementada, verificada, en `redaccion.decidir_regiones`). Cualquier otro
  caso (cero, dos o mas, id vacio, sin vinculo) oculta todas las placas.
- Sin OCR/VLM ni lectura de texto de placa en este CA.

Errores: `NeuralMaskError` se traduce al envelope cerrado `ErrorVideoClip`
(`egoblur_fallo` reintentable solo para fallos operativos; `salida_invalida`
para entrada/forma invalida), sin PII.
"""

from __future__ import annotations

from typing import Any, Callable

from neuralmask.redaccion import (
    NeuralMaskError,
    clave_modelo,
    decidir_regiones,
    redactar,
)

from .errores import ErrorVideoClip, ref_nueva

MODELO_CLAVE = "redaccion-egoblur-gen2"

#: Motivos cerrados de no-vinculacion de la placa objetivo (CA-worker-clips-automatico T3/D4).
#: - `sin_objetivo`: no hay ningun vehiculo con `es_objetivo=true` para el reporte.
#: - `multiples_objetivos`: hay mas de uno (vinculo ambiguo).
#: - `id_vacio`: el unico objetivo no trae id utilizable.
#: - `sin_vinculo_deteccion`: hay un unico objetivo con id, hay placas detectadas, pero
#:   ninguna deteccion las vincula a ese `vehiculo_id`.
MOTIVOS_NO_VINCULO = (
    "sin_objetivo",
    "multiples_objetivos",
    "id_vacio",
    "sin_vinculo_deteccion",
)

#: Codigos NeuralMask cuyo fallo es operativo/transitorio (reintentable).
_TRANSITORIOS = ("MODELO_NO_DISPONIBLE", "TIMEOUT", "RECURSOS_AGOTADOS", "STORAGE_RECHAZO")


def motivo_no_vinculo(vehiculos: Any, detecciones: Any) -> str | None:
    """Motivo cerrado por el que la placa objetivo no se conserva (o None si el vinculo es inequivoco).

    Es pura: no decide regiones, solo explica el resultado de la politica de `decidir_regiones`
    para dejar constancia (auditoria `clip.no_vinculo`). Sin PII: solo un codigo del enum.
    No registra motivo cuando no hay ninguna placa detectada (no hay nada que preservar).
    """
    objetivos = [
        v for v in (vehiculos or [])
        if isinstance(v, dict) and v.get("es_objetivo") is True
    ]
    if not objetivos:
        return "sin_objetivo"
    if len(objetivos) > 1:
        return "multiples_objetivos"
    oid = objetivos[0].get("id")
    if oid is None or (isinstance(oid, str) and oid.strip() == ""):
        return "id_vacio"
    placas = [
        d for d in (detecciones or [])
        if isinstance(d, dict) and d.get("clase") == "placa"
    ]
    if not placas:
        return None
    if any(
        d.get("vehiculo_id") is not None and str(d.get("vehiculo_id")) == str(oid)
        for d in placas
    ):
        return None
    return "sin_vinculo_deteccion"


def _traducir(exc: NeuralMaskError, ref: str) -> ErrorVideoClip:
    """Traduce un `NeuralMaskError` al envelope cerrado de video (sin PII)."""
    if getattr(exc, "codigo", None) in _TRANSITORIOS:
        return ErrorVideoClip("egoblur_fallo", True, ref, "anonimizacion")
    return ErrorVideoClip("salida_invalida", False, ref, "anonimizacion")


def _invocar_detector(detector: Any, jpeg_bytes: bytes, ref: str) -> list:
    """Invoca el detector inyectado (funcion u objeto con `.detectar`) o el local."""
    if detector is None:
        from neuralmask.deteccion import detectar as detectar_local

        return detectar_local(jpeg_bytes, ref_ejecucion=ref)
    if hasattr(detector, "detectar") and callable(detector.detectar):
        return detector.detectar(jpeg_bytes, ref_ejecucion=ref)
    try:
        return detector(jpeg_bytes, ref_ejecucion=ref)
    except TypeError:
        return detector(jpeg_bytes)


def anonimizar_fotograma_clip(
    jpeg_bytes: bytes,
    *,
    vehiculos: Any = None,
    ubicacion_objetivo: Any = None,
    detector: Any = None,
    ref_ejecucion: str = "",
) -> dict:
    """Anonimiza un fotograma JPEG y devuelve sus artefactos protegidos.

    Retorna `{anonimizada_jpg, miniatura_webp, regiones, meta, detecciones}`.
    `regiones` son las bboxes OCULTAS (rostro/placa), nunca texto de placa.
    Falla cerrado: cualquier incertidumbre lanza `ErrorVideoClip` sin entregar
    una imagen parcialmente protegida como valida.
    """
    ref = ref_ejecucion or ref_nueva()
    if not jpeg_bytes:
        raise ErrorVideoClip("salida_invalida", False, ref, "anonimizacion")
    try:
        detecciones = _invocar_detector(detector, jpeg_bytes, ref)
        redactada, miniatura, regiones, meta = redactar(
            jpeg_bytes, detecciones, vehiculos, ref, ubicacion_objetivo
        )
    except ErrorVideoClip:
        raise
    except NeuralMaskError as exc:
        raise _traducir(exc, ref) from exc
    except Exception as exc:  # noqa: BLE001 - fallo inesperado del detector: fail-closed
        raise ErrorVideoClip("egoblur_fallo", True, ref, "anonimizacion") from exc
    if not redactada or not miniatura:
        raise ErrorVideoClip("salida_invalida", False, ref, "anonimizacion")
    return {
        "anonimizada_jpg": redactada,
        "miniatura_webp": miniatura,
        "regiones": regiones,
        "meta": dict(meta, modelo_clave=meta.get("modelo_clave") or clave_modelo()),
        "detecciones": detecciones,
        "motivo_no_vinculo": motivo_no_vinculo(vehiculos, detecciones),
    }


def regiones_ocultas(
    jpeg_bytes: bytes,
    *,
    vehiculos: Any = None,
    ubicacion_objetivo: Any = None,
    detector: Any = None,
    ref_ejecucion: str = "",
) -> list:
    """Calcula solo las regiones a ocultar (sin IO de imagen), pura via detector+decidir_regiones."""
    ref = ref_ejecucion or ref_nueva()
    try:
        detecciones = _invocar_detector(detector, jpeg_bytes, ref)
        return decidir_regiones(detecciones, vehiculos, ubicacion_objetivo)
    except NeuralMaskError as exc:
        raise _traducir(exc, ref) from exc
    except Exception as exc:  # noqa: BLE001
        raise ErrorVideoClip("egoblur_fallo", True, ref, "anonimizacion") from exc


__all__ = [
    "MODELO_CLAVE",
    "MOTIVOS_NO_VINCULO",
    "anonimizar_fotograma_clip",
    "motivo_no_vinculo",
    "regiones_ocultas",
]
