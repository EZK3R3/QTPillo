"""Señales puras de duplicado exacto y similitud perceptual.

Este módulo solo consume bytes y diccionarios ya preparados por el Worker. No
calcula pHash ni abre recursos externos: Pillow vive deliberadamente en
``services/worker``.
"""

from __future__ import annotations

import hashlib
from typing import Any

from ..contratos import sanear_explicacion, validar_detalle_seguro


_MOTIVO_NO_EVALUABLE = "recurso_no_accesible"
_CLAVES_DETALLE = {
    "evidencia_similar_id", "reporte_similar_id", "hamming", "umbral",
    "confianza", "no_evaluable", "nota", "origen_dato",
}


def _origen(ctx: dict[str, Any]) -> str:
    origen = ctx.get("origen_dato")
    return origen if origen in ("real", "simulado") else "simulado"


def _medicion(
    clave: str,
    *,
    estado: str = "evaluada",
    valor: float | None = None,
    valor_bool: bool | None = None,
    motivo: str | None = None,
    confianza: float | None = 1.0,
    explicacion: str,
    detalle: dict[str, Any] | None = None,
    origen: str = "simulado",
) -> dict[str, Any]:
    detalle_seguro = {
        "origen_dato": origen,
        **{
            k: v for k, v in (detalle or {}).items()
            if k in _CLAVES_DETALLE and v is not None
        },
    }
    return {
        "clave": clave,
        "familia": "duplicado",
        "estado": estado,
        "motivo_omision": motivo,
        "valor": valor,
        "valor_bool": valor_bool,
        "confianza": confianza,
        "modelo_id": None,
        "explicacion": sanear_explicacion(explicacion),
        "detalle": validar_detalle_seguro(detalle_seguro),
    }


def _vecinos(ctx: dict[str, Any]) -> tuple[str, list[dict[str, Any]], dict[str, Any]]:
    raw = ctx.get("vecinos")
    if not isinstance(raw, dict):
        return "no_evaluable", [], {}
    estado = raw.get("estado")
    candidatos = raw.get("candidatos", [])
    if estado != "ok" or not isinstance(candidatos, list):
        return "no_evaluable", [], raw
    return "ok", [c for c in candidatos if isinstance(c, dict)], raw


def _no_evaluable(clave: str, ctx: dict[str, Any], nota: str) -> dict[str, Any]:
    return _medicion(
        clave,
        estado="fallida",
        motivo=_MOTIVO_NO_EVALUABLE,
        confianza=None,
        explicacion=f"{clave} no evaluable",
        detalle={"no_evaluable": True, "nota": nota},
        origen=_origen(ctx),
    )


def evaluar_duplicado_exacto(ctx: dict[str, Any], perfil: Any) -> dict[str, Any]:
    """Compara SHA-256 local contra hashes de vecinos estructurados.

    Una consulta estructurada válida sin candidatos es un ``false`` válido. La
    lista legacy o un vecino sin SHA nunca se convierte en falso negativo.
    """
    del perfil  # La política se aplica en score; aquí solo se mide.
    if not isinstance(ctx, dict) or not isinstance(ctx.get("original"), (bytes, bytearray)):
        return _no_evaluable("sha256_dup", ctx if isinstance(ctx, dict) else {}, "original no disponible")
    estado, candidatos, _raw = _vecinos(ctx)
    if estado != "ok":
        return _no_evaluable("sha256_dup", ctx, "consulta de vecinos no evaluable")
    digest = hashlib.sha256(bytes(ctx["original"])).hexdigest()
    for candidato in candidatos:
        sha = candidato.get("sha256_servidor")
        if not isinstance(sha, str) or len(sha) != 64:
            continue
        if sha.lower() != digest:
            continue
        evidencia_id = candidato.get("evidencia_id") or candidato.get("origen_evidencia_id")
        reporte_id = candidato.get("reporte_id")
        return _medicion(
            "sha256_dup",
            valor_bool=True,
            explicacion="SHA-256 coincide con una evidencia histórica",
            detalle={
                "evidencia_similar_id": str(evidencia_id) if evidencia_id else None,
                "reporte_similar_id": str(reporte_id) if reporte_id else None,
                "nota": "coincidencia exacta",
            },
            origen=_origen(ctx),
        )
    return _medicion(
        "sha256_dup",
        valor_bool=False,
        explicacion="SHA-256 no coincide con evidencias históricas",
        detalle={"nota": "sin coincidencia exacta"},
        origen=_origen(ctx),
    )


def _phash_int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int) and 0 <= value < (1 << 64):
        return value
    if isinstance(value, str) and len(value) == 16:
        try:
            result = int(value, 16)
        except ValueError:
            return None
        return result if 0 <= result < (1 << 64) else None
    if isinstance(value, str) and len(value) == 64 and set(value) <= {"0", "1"}:
        return int(value, 2)
    return None


def evaluar_phash(ctx: dict[str, Any], perfil: Any, evidencia_id: str) -> dict[str, Any]:
    """Emite la distancia mínima pHash usando valores precomputados por Worker."""
    estado, candidatos, vecinos = _vecinos(ctx if isinstance(ctx, dict) else {})
    if estado != "ok":
        return _no_evaluable("phash_dup", ctx if isinstance(ctx, dict) else {}, "consulta de vecinos no evaluable")
    actual = _phash_int(vecinos.get("phash_actual"))
    if actual is None:
        por_evidencia = vecinos.get("phash_por_evidencia")
        if isinstance(por_evidencia, dict):
            actual = _phash_int(por_evidencia.get(evidencia_id))
    distancias: list[tuple[int, int, dict[str, Any]]] = []
    for indice, candidato in enumerate(candidatos):
        vecino = _phash_int(candidato.get("phash"))
        if vecino is not None:
            distancias.append(((actual ^ vecino).bit_count() if actual is not None else 0, indice, candidato))
    if actual is None or not distancias:
        return _medicion(
            "phash_dup",
            estado="omitida",
            motivo="dato_ausente",
            confianza=None,
            explicacion="pHash no disponible para comparar",
            detalle={"no_evaluable": True, "nota": "sin pHash histórica"},
            origen=_origen(ctx),
        )
    distancia, _indice, candidato = min(distancias, key=lambda item: (item[0], item[1]))
    limite = getattr(perfil, "phash_hamming_max", None)
    detalle = {
        "hamming": distancia,
        "umbral": float(limite) if isinstance(limite, int) else None,
        "evidencia_similar_id": str(candidato.get("evidencia_id") or candidato.get("origen_evidencia_id"))
        if (candidato.get("evidencia_id") or candidato.get("origen_evidencia_id")) else None,
        "reporte_similar_id": str(candidato["reporte_id"]) if candidato.get("reporte_id") else None,
        "nota": "distancia perceptual informativa",
    }
    return _medicion(
        "phash_dup",
        valor=float(distancia),
        explicacion=f"distancia pHash mínima: {distancia}",
        detalle=detalle,
        origen=_origen(ctx),
    )


def mediciones_compatibles_con_perfil_duplicados(
    mediciones: list[dict[str, Any]], perfil: Any,
) -> list[dict[str, Any]]:
    """Filtra señales de duplicado que el perfil fijado realmente declara."""
    configuradas = set(getattr(perfil, "umbrales", {}) or {})
    return [
        medicion for medicion in mediciones
        if medicion.get("clave") not in {"sha256_dup", "phash_dup"}
        or medicion.get("clave") in configuradas
    ]


__all__ = [
    "evaluar_duplicado_exacto",
    "evaluar_phash",
    "mediciones_compatibles_con_perfil_duplicados",
]
