"""Agregación multiimagen `minimo_con_consenso` y evidencia determinante."""

from __future__ import annotations

from typing import Any

from .contratos import (
    METODO_AGREGACION,
    AgregacionInvalida,
    ResultadoInvalido,
    CorridaIncompleta,
)


def agregar(
    evidencias: list[dict[str, Any]],
    perfil: Any,
) -> dict[str, Any]:
    """Regla oficial `minimo_con_consenso`.

    score=min(scores), bruto=min(brutos), promedio=avg, divergencia=promedio-min,
    revision=(n>1 and divergencia>max), determinante=evidencia del mínimo,
    plagio_reporte=max, fraude=null sin calibración, unión de vetos con evidencia_id.
    """
    if getattr(perfil, "metodo_agregacion", None) != METODO_AGREGACION:
        raise AgregacionInvalida(
            f"método {getattr(perfil, 'metodo_agregacion', None)!r}: "
            f"solo {METODO_AGREGACION}"
        )
    if not 1 <= len(evidencias) <= 3:
        raise ResultadoInvalido("agregación: 1..3 evidencias")
    for evidencia in evidencias:
        if evidencia.get("estado") == "incompleta" or evidencia.get("outcome") == "incompleta":
            error = evidencia.get("error") or {
                "codigo": "corrida_incompleta",
                "mensaje": "evidencia incompleta",
            }
            raise CorridaIncompleta(
                error.get("mensaje", "evidencia incompleta"),
                evidencia_id=evidencia.get("evidencia_id"),
                senal=error.get("senal"),
                etapa=error.get("etapa"),
            )
    scores = [float(e["score"]) for e in evidencias]
    brutos = [float(e["score_bruto"]) for e in evidencias]
    score = min(scores)
    bruto = min(brutos)
    promedio = sum(scores) / len(scores)
    divergencia = promedio - score
    n = len(evidencias)
    revision = bool(n > 1 and divergencia > float(perfil.divergencia_max_puntos))
    # Determinante: primera evidencia que fijó el mínimo (estable).
    determinante = next(e["evidencia_id"] for e in evidencias if float(e["score"]) == score)
    plagios = [e.get("probabilidad_plagio") for e in evidencias]
    plagios_validos = [p for p in plagios if p is not None]
    prob_plagio = max(plagios_validos) if plagios_validos else None
    prob_fraude = None  # sin calibración: score no es probabilidad
    vetos_union: list[dict[str, Any]] = []
    omitidas_union: list[dict[str, Any]] = []
    for ev in evidencias:
        for veto in ev.get("vetos_aplicados", []) or []:
            vetos_union.append({"evidencia_id": ev["evidencia_id"], **veto})
        for omit in ev.get("senales_omitidas", []) or []:
            omitidas_union.append({"evidencia_id": ev["evidencia_id"], **omit})

    return {
        "metodo": METODO_AGREGACION,
        "promedio": round(promedio, 2),
        "divergencia": round(divergencia, 2),
        "revision_sugerida": revision,
        "evidencia_determinante_id": determinante,
        "score": round(score, 2),
        "score_bruto": round(bruto, 2),
        "probabilidad_plagio": prob_plagio,
        "probabilidad_fraude": prob_fraude,
        "vetos_union": vetos_union,
        "omitidas_union": omitidas_union,
        "n_evidencias": n,
    }
