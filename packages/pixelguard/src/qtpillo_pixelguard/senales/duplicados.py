"""Señales puras de duplicado exacto y similitud perceptual.

Este módulo solo consume bytes y diccionarios ya preparados por el Worker. No
calcula pHash ni abre recursos externos: Pillow vive deliberadamente en
``services/worker``.
"""

from __future__ import annotations

import hashlib
import math
from datetime import datetime, timezone
from typing import Any

from ..contratos import ResultadoInvalido, sanear_explicacion, validar_detalle_seguro, validar_uuid


_MOTIVO_NO_EVALUABLE = "recurso_no_accesible"
_CLAVES_DETALLE = {
    "evidencia_similar_id", "reporte_similar_id", "hamming", "umbral",
    "confianza", "no_evaluable", "nota", "origen_dato",
    "similitud", "modelo", "revision_modelo", "candidatos",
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
    modelo_id: str | None = None,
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
        "modelo_id": modelo_id,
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


def evaluar_near_duplicates(
    ctx: dict[str, Any], perfil: Any, evidencia_id: str,
) -> dict[str, Any]:
    """Materializa ``embedding_near_dup`` desde candidatos ya calculados por SQL.

    No calcula cosenos ni conoce propietarios. Una respuesta no ``ok`` es un
    fallo, nunca una lista vacía; una respuesta ``ok`` vacía es evaluada con
    valor cero. El máximo y el desempate son deterministas.
    """
    if not isinstance(ctx, dict):
        return _no_evaluable("embedding_near_dup", {}, "consulta near-duplicate no disponible")
    consulta = ctx.get("near_duplicates")
    if not isinstance(consulta, dict) or consulta.get("estado") != "ok":
        return _no_evaluable("embedding_near_dup", ctx, "consulta near-duplicate no evaluable")
    candidatos = consulta.get("candidatos", [])
    if not isinstance(candidatos, list) or len(candidatos) > 5:
        raise ResultadoInvalido("embedding_near_dup: máximo cinco candidatos")
    modelo_id = consulta.get("modelo_id")
    revision = consulta.get("revision_modelo")
    if not isinstance(modelo_id, str) or not isinstance(revision, str) or not revision.strip():
        raise ResultadoInvalido("embedding_near_dup: modelo/revisión ausentes")
    validar_uuid(modelo_id, "modelo_id")
    validar_uuid(evidencia_id, "evidencia_id")
    validados: list[dict[str, Any]] = []
    for indice, candidato in enumerate(candidatos):
        if not isinstance(candidato, dict):
            raise ResultadoInvalido(f"embedding_near_dup: candidato {indice} inválido")
        ev_id = candidato.get("evidencia_similar_id", candidato.get("evidencia_id"))
        rep_id = candidato.get("reporte_similar_id", candidato.get("reporte_id"))
        similitud = candidato.get("similitud")
        if not isinstance(ev_id, str) or not isinstance(rep_id, str):
            raise ResultadoInvalido("embedding_near_dup: candidato sin identificadores")
        validar_uuid(ev_id, "evidencia_similar_id")
        validar_uuid(rep_id, "reporte_similar_id")
        if isinstance(similitud, bool) or not isinstance(similitud, (int, float)):
            raise ResultadoInvalido("embedding_near_dup: similitud no numérica")
        similitud = float(similitud)
        if not math.isfinite(similitud) or not -1.0 <= similitud <= 1.0:
            raise ResultadoInvalido("embedding_near_dup: similitud fuera de [-1,1]")
        candidato_modelo = candidato.get("modelo_id", modelo_id)
        candidato_revision = candidato.get("revision_modelo", revision)
        if candidato_modelo != modelo_id or candidato_revision != revision:
            raise ResultadoInvalido("embedding_near_dup: mezcla de modelo o revisión")
        validados.append({
            "evidencia_similar_id": ev_id,
            "reporte_similar_id": rep_id,
            "similitud": similitud,
            "creado_en": candidato.get("creado_en"),
        })
    if not validados:
        return _medicion(
            "embedding_near_dup", valor=0.0, confianza=1.0,
            explicacion="sin near-duplicate detectado",
            detalle={"similitud": 0.0, "modelo": modelo_id,
                     "revision_modelo": revision, "candidatos": []},
            origen=_origen(ctx), modelo_id=modelo_id,
        )
    max_similitud = max(item["similitud"] for item in validados)
    empatados = [item for item in validados if item["similitud"] == max_similitud]
    max_creado = max(_timestamp_sql(item.get("creado_en")) for item in empatados)
    mejor = min(
        (item for item in empatados if _timestamp_sql(item.get("creado_en")) == max_creado),
        key=lambda item: (item["evidencia_similar_id"], item["reporte_similar_id"]),
    )
    return _medicion(
        "embedding_near_dup", valor=mejor["similitud"], confianza=1.0,
        explicacion="similitud visual máxima con evidencia histórica",
        detalle={"evidencia_similar_id": mejor["evidencia_similar_id"],
                 "reporte_similar_id": mejor["reporte_similar_id"],
                 "similitud": mejor["similitud"], "modelo": modelo_id,
                 "revision_modelo": revision,
                 "candidatos": [
                     {clave: candidato[clave] for clave in (
                         "evidencia_similar_id", "reporte_similar_id", "similitud"
                     )}
                     for candidato in validados
                 ]},
        origen=_origen(ctx), modelo_id=modelo_id,
    )


def _timestamp_sql(value: Any) -> float:
    """Normaliza ``creado_en`` para replicar ``ORDER BY DESC, evidencia ASC``."""
    if isinstance(value, datetime):
        instante = value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
        return instante.timestamp()
    if isinstance(value, str):
        try:
            instante = datetime.fromisoformat(value.replace("Z", "+00:00"))
            instante = instante if instante.tzinfo is not None else instante.replace(tzinfo=timezone.utc)
            return instante.timestamp()
        except ValueError:
            pass
    return float("-inf")


evaluar_embedding_near_dup = evaluar_near_duplicates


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
    "evaluar_near_duplicates",
    "evaluar_embedding_near_dup",
    "mediciones_compatibles_con_perfil_duplicados",
]
