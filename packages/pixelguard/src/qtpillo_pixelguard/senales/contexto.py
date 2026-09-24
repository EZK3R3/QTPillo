"""Señales geotemporales del reporte: no evaluables sin observación visual."""

from __future__ import annotations

from typing import Any

from ..contratos import sanear_explicacion, validar_detalle_seguro

_SENALES = ("hora_vs_sol", "clima_coherente", "osm_coherente")
_FUENTES = {
    "hora_vs_sol": "solar",
    "clima_coherente": "open_meteo",
    "osm_coherente": "osm_overpass",
}
# Familia canónica por señal según el catálogo del perfil (RPC `perfil_por_id`).
# El score exige que `medicion.familia` coincida con `perfil.umbrales[clave].familia`.
_FAMILIAS = {
    "hora_vs_sol": "gps_hora",
    "clima_coherente": "contexto",
    "osm_coherente": "contexto",
}


def _fuente(contexto: dict[str, Any], nombre: str) -> dict[str, Any] | None:
    for fuente in contexto.get("fuentes", []) if isinstance(contexto, dict) else []:
        if isinstance(fuente, dict) and fuente.get("nombre") == nombre:
            return fuente
    return None


def _medicion(clave: str, contexto: dict[str, Any]) -> dict[str, Any]:
    fuente = _fuente(contexto, _FUENTES[clave])
    estado_fuente = fuente.get("estado") if fuente else "no_aplicable"
    if estado_fuente in {"real", "simulada"}:
        motivo = "observacion_visual_ausente"
    elif estado_fuente == "no_disponible":
        motivo = "fuente_externa_no_disponible"
    else:
        motivo = "dato_ausente"
    detalle = validar_detalle_seguro({"fuente": _FUENTES[clave], "estado_fuente": estado_fuente})
    return {
        "clave": clave,
        "familia": _FAMILIAS[clave],
        "estado": "omitida",
        "motivo_omision": motivo,
        "valor": None,
        "valor_bool": None,
        "confianza": None,
        "explicacion": sanear_explicacion(f"{clave} no evaluable: {motivo}"),
        "detalle": detalle,
    }


def evaluar_contexto_geotemporal(contexto: dict[str, Any] | None, perfil: Any = None, evidencia_id: str | None = None) -> list[dict[str, Any]]:
    """Produce exactamente las tres señales geotemporales, siempre omitidas."""
    del perfil, evidencia_id
    return [_medicion(clave, contexto if isinstance(contexto, dict) else {}) for clave in _SENALES]


def productor_contexto_geotemporal_reporte(contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
    return {"mediciones_por_evidencia": {
        evidencia_id: evaluar_contexto_geotemporal(contexto)
        for evidencia_id, contexto in contextos.items()
    }, "metricas": {"senales_contexto_omitidas": len(contextos) * 3}}


evaluar_contexto = evaluar_contexto_geotemporal

__all__ = ["evaluar_contexto_geotemporal", "productor_contexto_geotemporal_reporte", "evaluar_contexto"]
