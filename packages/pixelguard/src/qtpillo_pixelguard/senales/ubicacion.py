"""Señales de ubicación del reporte: ciudad activa y desvío GPS EXIF vs. navegador.

Evaluación pura y determinística sobre hechos que ya calculó la base o el worker:

  - ``gps_en_ciudad``: la base asigna ``reportes.ciudad_id`` con
    ``ST_Contains(ciudades.limite, ubicacion)`` al crear el reporte; aquí solo se
    lee ese hecho (``ciudad_asignada``). Sin GPS del reporte o sin el hecho
    calculado, la señal se omite por dato ausente: nunca se fabrica un falso.
  - ``exif_gps_desvio``: distancia en metros entre el GPS del EXIF saneado
    (``exif_saneado.v1``) y el GPS que declaró el navegador. Sin GPS en el EXIF,
    omitida por dato ausente.

No calcula puntaje, umbral ni veto: la normalización (``escalon``/``rampa``) y los
topes salen del perfil de la corrida.
"""

from __future__ import annotations

import math
from typing import Any

from ..contratos import sanear_explicacion, validar_detalle_seguro

FAMILIA = "gps_hora"
# Radio medio terrestre (IUGG, metros): constante geodésica de la distancia de
# gran círculo, no un parámetro de scoring.
RADIO_MEDIO_TIERRA_M = 6_371_008.8


def _numero(valor: Any) -> float | None:
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        return None
    numero = float(valor)
    return numero if math.isfinite(numero) else None


def _coordenadas(lat: Any, lon: Any) -> tuple[float, float] | None:
    lat_n, lon_n = _numero(lat), _numero(lon)
    if lat_n is None or lon_n is None:
        return None
    if not (-90.0 <= lat_n <= 90.0 and -180.0 <= lon_n <= 180.0):
        return None
    return lat_n, lon_n


def distancia_gran_circulo_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    """Distancia haversine en metros entre dos puntos (lat, lon) en grados."""
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    h = (math.sin((lat2 - lat1) / 2) ** 2
         + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2)
    return 2 * RADIO_MEDIO_TIERRA_M * math.asin(min(1.0, math.sqrt(h)))


def _medicion(
    clave: str, *, estado: str, origen: str, explicacion: str,
    valor: float | None = None, valor_bool: bool | None = None,
    motivo: str | None = None, detalle: dict[str, Any] | None = None,
) -> dict[str, Any]:
    return {
        "clave": clave,
        "familia": FAMILIA,
        "estado": estado,
        "motivo_omision": motivo,
        "valor": valor,
        "valor_bool": valor_bool,
        # Medición determinística sobre hechos exactos: la confianza es plena.
        "confianza": 1.0 if estado == "evaluada" else None,
        "explicacion": sanear_explicacion(explicacion),
        "detalle": validar_detalle_seguro({"origen_dato": origen, **(detalle or {})}),
    }


def _origen(ctx: dict[str, Any]) -> str:
    return "simulado" if ctx.get("origen_dato") == "simulado" else "real"


def evaluar_gps_en_ciudad(metadatos: Any, origen: str = "real") -> dict[str, Any]:
    """``gps_en_ciudad`` a partir de la asignación de ciudad que hizo la base."""
    meta = metadatos if isinstance(metadatos, dict) else {}
    punto = _coordenadas(meta.get("gps_lat"), meta.get("gps_lon"))
    asignada = meta.get("ciudad_asignada")
    if punto is None or not isinstance(asignada, bool):
        return _medicion(
            "gps_en_ciudad", estado="omitida", motivo="dato_ausente", origen=origen,
            explicacion="gps_en_ciudad no evaluable: sin GPS del reporte o sin ciudad calculada",
            detalle={"no_evaluable": True},
        )
    return _medicion(
        "gps_en_ciudad", estado="evaluada", valor_bool=asignada, origen=origen,
        explicacion=("el GPS cae dentro de una ciudad activa del piloto" if asignada
                     else "el GPS cae fuera de todas las ciudades activas del piloto"),
    )


def evaluar_exif_gps_desvio(metadatos: Any, origen: str = "real") -> dict[str, Any]:
    """``exif_gps_desvio``: metros entre el GPS del EXIF y el del navegador."""
    meta = metadatos if isinstance(metadatos, dict) else {}
    exif = meta.get("exif_saneado") if isinstance(meta.get("exif_saneado"), dict) else {}
    punto_exif = _coordenadas(exif.get("gps_lat"), exif.get("gps_lon"))
    punto_navegador = _coordenadas(meta.get("gps_lat"), meta.get("gps_lon"))
    if punto_exif is None or punto_navegador is None:
        return _medicion(
            "exif_gps_desvio", estado="omitida", motivo="dato_ausente", origen=origen,
            explicacion="exif_gps_desvio no evaluable: la foto no trae GPS en el EXIF",
            detalle={"no_evaluable": True},
        )
    distancia = round(distancia_gran_circulo_m(punto_exif, punto_navegador), 1)
    return _medicion(
        "exif_gps_desvio", estado="evaluada", valor=distancia, origen=origen,
        explicacion=f"el GPS del EXIF está a {distancia:.0f} m del GPS del navegador",
        detalle={"distancia_m": distancia},
    )


def productor_ubicacion_reporte(contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """Productor de la etapa del perfil que declara ``gps_en_ciudad`` y ``exif_gps_desvio``.

    Solo consume el insumo ``metadatos``. ``gps_en_ciudad`` es de ámbito reporte y
    se replica por evidencia con el mismo valor.
    """
    mediciones: dict[str, list[dict[str, Any]]] = {}
    evaluadas = 0
    for evidencia_id, ctx in contextos.items():
        ctx = ctx if isinstance(ctx, dict) else {}
        origen = _origen(ctx)
        par = [evaluar_gps_en_ciudad(ctx.get("metadatos"), origen),
               evaluar_exif_gps_desvio(ctx.get("metadatos"), origen)]
        evaluadas += sum(1 for med in par if med["estado"] == "evaluada")
        mediciones[evidencia_id] = par
    return {"mediciones_por_evidencia": mediciones,
            "metricas": {"senales_ubicacion_evaluadas": evaluadas}}


__all__ = [
    "RADIO_MEDIO_TIERRA_M",
    "distancia_gran_circulo_m",
    "evaluar_exif_gps_desvio",
    "evaluar_gps_en_ciudad",
    "productor_ubicacion_reporte",
]
