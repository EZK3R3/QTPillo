"""Tipos y normalización del contexto geotemporal del reporte en la frontera Worker→persistencia."""

from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import jsonschema

PIPELINE_VERSION = "contexto-geotemporal.v1"
VERSION = "contexto_reporte.v1"
FUENTES = ("solar", "calendario", "open_meteo", "osm_overpass")


def perfil_requiere_contexto_geotemporal_reporte(perfil: Any) -> bool:
    """Devuelve si el perfil declara el productor geotemporal del reporte.

    La obligación se deriva únicamente de la declaración fijada del perfil. Se
    aceptan ambas identidades contractuales para tolerar la proyección del RPC:
    el ``productor_id`` estable y el ``modelo_id`` publicado.
    """
    por_etapa = (
        perfil.get("productores_por_etapa", {})
        if isinstance(perfil, dict)
        else getattr(perfil, "productores_por_etapa", {})
    ) or {}
    declaraciones = (
        por_etapa.get("contexto", ())
        if isinstance(por_etapa, dict)
        else ()
    ) or ()
    for declaracion in declaraciones:
        productor_id = (
            declaracion.get("productor_id")
            if isinstance(declaracion, dict)
            else getattr(declaracion, "productor_id", None)
        )
        modelo_id = (
            declaracion.get("modelo_id")
            if isinstance(declaracion, dict)
            else getattr(declaracion, "modelo_id", None)
        )
        if productor_id == "contexto_geotemporal_reporte" or modelo_id == "contexto-geotemporal-reporte":
            return True
    return False


def _schema() -> dict[str, Any]:
    raiz = Path(__file__).resolve()
    for padre in (raiz, *raiz.parents):
        path = padre / "packages/contracts/schemas/contexto_reporte.v1.json"
        if path.is_file(): return json.loads(path.read_text(encoding="utf-8"))
    return {}


def validar_contexto(contexto: dict[str, Any]) -> dict[str, Any]:
    validator = jsonschema.Draft202012Validator(
        _schema(), format_checker=jsonschema.FormatChecker()
    )
    errores = list(validator.iter_errors(contexto))
    if errores:
        raise errores[0]
    fuentes = contexto.get("fuentes", [])
    nombres = [fuente.get("nombre") for fuente in fuentes]
    if len(nombres) != len(set(nombres)) or set(nombres) != set(FUENTES):
        raise jsonschema.ValidationError("fuentes debe ser único por nombre")
    por_nombre = {fuente["nombre"]: fuente for fuente in fuentes}
    disponibles = {
        nombre for nombre, fuente in por_nombre.items()
        if fuente["estado"] in {"real", "simulada"}
    }
    if contexto["fuentes_disponibles"] != len(disponibles):
        raise jsonschema.ValidationError("fuentes_disponibles no deriva de fuentes")
    if contexto["fuentes_reales"] != sum(
        fuente["estado"] == "real" for fuente in por_nombre.values()
    ):
        raise jsonschema.ValidationError("fuentes_reales no deriva de fuentes")
    presencia = {
        "solar": all(
            contexto[clave] is not None
            for clave in ("posicion_sol", "elevacion_solar_deg", "azimut_solar_deg")
        ),
        "calendario": all(
            contexto[clave] is not None
            for clave in ("hora_local", "es_dia_habil", "es_festivo")
        ),
        "open_meteo": contexto["clima"] is not None,
        "osm_overpass": any(
            contexto[clave] is not None
            for clave in ("osm_tags", "direccion_aproximada", "barrio", "comuna")
        ),
    }
    for nombre, materializado in presencia.items():
        if (por_nombre[nombre]["estado"] in {"real", "simulada"}) != materializado:
            raise jsonschema.ValidationError(
                f"estado/dato incoherente para fuente {nombre}"
            )
    if any(fuente["estado"] == "simulada" for fuente in fuentes) != (
        contexto["origen_dato"] == "simulado"
    ):
        raise jsonschema.ValidationError("origen_dato no coincide con fuentes simuladas")
    try:
        from qtpillo_contratos import ContextoReporteV1
        ContextoReporteV1.model_validate(contexto)
    except ImportError:
        pass
    return contexto


def evaluar_precondiciones(datos: dict[str, Any]) -> dict[str, Any]:
    """Evalúa ubicación e instante por separado.

    La separación es parte del contrato: OSM solo depende de ubicación, mientras
    solar/clima/calendario también dependen del instante.  Un único ``None``
    hacía imposible conservar esa independencia y producía causas falsas.
    """
    resultado: dict[str, Any] = {
        "ubicacion_valida": False,
        "instante_valido": False,
        "latitud": None,
        "longitud": None,
        "instante": None,
        "causa_ubicacion": "precondicion_ubicacion",
        "causa_instante": "precondicion_instante",
    }
    try:
        lat, lon = float(datos.get("latitud")), float(datos.get("longitud"))
        precision = datos.get("precision_gps_m")
        if -90 <= lat <= 90 and -180 <= lon <= 180 and precision is not None and 0 <= float(precision) <= 100:
            resultado.update(ubicacion_valida=True, latitud=lat, longitud=lon)
    except (TypeError, ValueError, OverflowError):
        pass
    try:
        capturado = datos.get("capturado_en")
        recibido = datos.get("recibido_en")
        instante = capturado if isinstance(capturado, datetime) else datetime.fromisoformat(str(capturado).replace("Z", "+00:00"))
        recibo = recibido if isinstance(recibido, datetime) else datetime.fromisoformat(str(recibido).replace("Z", "+00:00"))
        if instante.tzinfo is not None and recibo.tzinfo is not None:
            instante_utc = instante.astimezone(timezone.utc)
            recibo_utc = recibo.astimezone(timezone.utc)
            if instante_utc <= recibo_utc + timedelta(seconds=300):
                resultado.update(instante_valido=True, instante=instante)
    except (TypeError, ValueError, OverflowError):
        pass
    return resultado


def precondiciones(datos: dict[str, Any]) -> tuple[float, float, datetime] | None:
    """Compatibilidad para callers antiguos; no oculta la matriz nueva."""
    estado = evaluar_precondiciones(datos)
    if not estado["ubicacion_valida"] or not estado["instante_valido"]:
        return None
    return estado["latitud"], estado["longitud"], estado["instante"]


def fuente_vacia(nombre: str, causa: str, objetivo: datetime | None = None) -> dict[str, Any]:
    from .adaptadores.fuentes.geotemporal import procedencia
    return procedencia(nombre, "qtpillo", "no_aplicable", causa, objetivo=objetivo)


def construir_contexto_geotemporal_reporte(datos: dict[str, Any], *, posicion: dict[str, Any] | None = None, clima: dict[str, Any] | None = None, osm: dict[str, Any] | None = None, fuentes: list[dict[str, Any]] | None = None, calculado_en: datetime | None = None) -> dict[str, Any]:
    """Construye una forma cerrada; las claves no previstas se descartan aquí."""
    objetivo = None
    try:
        capturado = datos.get("capturado_en")
        objetivo = capturado if isinstance(capturado, datetime) else datetime.fromisoformat(str(capturado).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        pass
    timezone_name = datos.get("timezone") if isinstance(datos.get("timezone"), str) else None
    fuentes_canonicas = list(fuentes or [])
    presentes = {f.get("nombre") for f in fuentes_canonicas if isinstance(f, dict)}
    for nombre in FUENTES:
        if nombre not in presentes:
            fuentes_canonicas.append(fuente_vacia(nombre, "precondicion_instante", objetivo))
    salida = {
        "version": VERSION, "direccion_aproximada": None, "barrio": None, "comuna": None,
        "es_dia_habil": datos.get("es_dia_habil"), "es_festivo": datos.get("es_festivo"),
        "hora_local": datos.get("hora_local"), "posicion_sol": None,
        "elevacion_solar_deg": None, "azimut_solar_deg": None, "clima": clima,
        "osm_tags": None, "mapillary": None, "fuentes": fuentes_canonicas[:4],
        "origen_dato": "real", "calculado_en": (calculado_en or datetime.now(timezone.utc)).isoformat().replace("+00:00", "Z"),
        "pipeline_version": PIPELINE_VERSION, "instante_objetivo": objetivo.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") if objetivo and objetivo.tzinfo else None,
        "timezone": timezone_name, "fuentes_disponibles": 0, "fuentes_reales": 0,
    }
    if posicion:
        salida.update({clave: posicion.get(clave) for clave in ("posicion_sol", "elevacion_solar_deg", "azimut_solar_deg")})
    if osm:
        salida.update({clave: osm.get(clave) for clave in ("direccion_aproximada", "barrio", "comuna", "osm_tags")})
    disponibles = [f for f in salida["fuentes"] if f.get("estado") in {"real", "simulada"}]
    salida["fuentes_disponibles"] = len(disponibles)
    salida["fuentes_reales"] = sum(f.get("estado") == "real" for f in disponibles)
    if any(f.get("estado") == "simulada" for f in salida["fuentes"]): salida["origen_dato"] = "simulado"
    return validar_contexto(salida)


__all__ = [
    "PIPELINE_VERSION", "VERSION", "FUENTES", "perfil_requiere_contexto_geotemporal_reporte",
    "evaluar_precondiciones", "precondiciones", "construir_contexto_geotemporal_reporte", "validar_contexto",
]
