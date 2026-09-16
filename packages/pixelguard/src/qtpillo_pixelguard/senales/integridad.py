"""Evaluación pura de hechos locales de integridad y coherencia básica."""

from __future__ import annotations

from typing import Any

from ..contratos import HechosInspeccion, sanear_explicacion, validar_detalle_seguro

MAX_BYTES = 2_097_152
MAX_DIMENSION = 4096
FORMATOS_VALIDOS = ("jpeg", "png", "webp", "heic")


def _medicion(clave: str, familia: str, *, valor: float | None = None,
              valor_bool: bool | None = None, estado: str = "evaluada",
              motivo: str | None = None, origen: str, explicacion: str,
              detalle: dict[str, Any] | None = None) -> dict[str, Any]:
    # `detalle` is a public, closed schema.  Only keys already present in
    # senal_detalle.v1 are allowed here; measurement facts stay internal.
    detalle_canonico = {"origen_dato": origen, **(detalle or {})}
    detalle_canonico = {
        clave_detalle: valor_detalle
        for clave_detalle, valor_detalle in detalle_canonico.items()
        if clave_detalle in {"origen_dato", "valida", "confianza", "no_evaluable", "nota"}
    }
    payload = {
        "clave": clave, "familia": familia, "estado": estado,
        "motivo_omision": motivo, "valor": valor, "valor_bool": valor_bool,
        "confianza": 1.0, "modelo_id": None,
        "explicacion": sanear_explicacion(explicacion),
        "detalle": validar_detalle_seguro(detalle_canonico),
    }
    return payload


def evaluar_integridad(hechos: HechosInspeccion | dict[str, Any]) -> list[dict[str, Any]]:
    """Devuelve cinco mediciones determinísticas, sin score ni defaults de negocio."""
    hechos = hechos if isinstance(hechos, HechosInspeccion) else HechosInspeccion.model_validate(hechos)
    if hechos.estado in {"ausente", "ilegible", "incompatible", "transitorio"}:
        motivo = "recurso_no_accesible" if hechos.estado == "transitorio" else "dato_ausente"
        return [
            _medicion("formato_valido", "calidad", estado="fallida", motivo=motivo,
                      origen=hechos.origen_dato, explicacion="original no evaluable",
                      detalle={"no_evaluable": True, "nota": "original no evaluable"}),
            _medicion("tamano_valido", "calidad", estado="fallida", motivo=motivo,
                      origen=hechos.origen_dato, explicacion="tamaño no evaluable"),
            _medicion("dimensiones_validas", "calidad", estado="fallida", motivo=motivo,
                      origen=hechos.origen_dato, explicacion="dimensiones no evaluables"),
        ]

    formato_ok = hechos.formato in FORMATOS_VALIDOS
    tamano_ok = hechos.tamano_bytes is not None and 1 <= hechos.tamano_bytes <= MAX_BYTES
    dimensiones_ok = (
        hechos.ancho_px is not None and hechos.alto_px is not None
        and 1 <= hechos.ancho_px <= MAX_DIMENSION
        and 1 <= hechos.alto_px <= MAX_DIMENSION
    )
    metadatos_ok = bool(hechos.metadatos.get("coherentes", True))
    return [
        _medicion("formato_valido", "calidad", valor_bool=formato_ok, origen=hechos.origen_dato,
                  explicacion="formato permitido" if formato_ok else "formato incompatible",
                   detalle={"valida": formato_ok, "nota": "formato inspeccionado"}),
        _medicion("tamano_valido", "calidad", valor_bool=tamano_ok, origen=hechos.origen_dato,
                  explicacion="tamaño dentro del límite" if tamano_ok else "tamaño fuera del límite",
                   detalle={"valida": tamano_ok, "nota": "tamaño inspeccionado"}),
        _medicion("dimensiones_validas", "calidad", valor_bool=dimensiones_ok, origen=hechos.origen_dato,
                  explicacion="dimensiones válidas" if dimensiones_ok else "dimensiones fuera del límite",
                   detalle={"valida": dimensiones_ok, "nota": "dimensiones inspeccionadas"}),
        _medicion("procedencia_original", "procedencia", valor_bool=hechos.origen_dato == "real",
                  origen=hechos.origen_dato, explicacion="procedencia declarada"),
        _medicion("metadatos_coherentes", "metadatos",
                  valor_bool=metadatos_ok if metadatos_ok else None,
                  estado="evaluada" if metadatos_ok else "omitida",
                  motivo=None if metadatos_ok else "dato_ausente",
                  origen=hechos.origen_dato,
                   explicacion="metadatos coherentes" if metadatos_ok else "metadatos inconsistentes",
                   detalle={"valida": metadatos_ok}),
    ]


def mediciones_compatibles_con_perfil(
    mediciones: list[dict[str, Any]], perfil: Any,
) -> list[dict[str, Any]]:
    """Conserva solo señales configuradas, sin crear pesos ni umbrales.

    La inspección puede producir hechos de diagnóstico que el perfil vigente
    no pondera. Solo la coherencia de metadatos tiene una señal configurada
    con semántica equivalente (`exif_consistente`); las demás quedan fuera de
    la composición hasta que un perfil las declare explícitamente.
    """
    configuradas = set(getattr(perfil, "umbrales", {}))
    claves_presentes = {m.get("clave") for m in mediciones}
    salida = []
    for medicion in mediciones:
        if medicion["clave"] == "metadatos_coherentes":
            if "exif_consistente" in claves_presentes:
                continue
            adaptada = dict(medicion)
            adaptada["clave"] = "exif_consistente"
            adaptada["familia"] = "metadatos"
            if "exif_consistente" in configuradas:
                salida.append(adaptada)
        elif medicion["clave"] in configuradas:
            salida.append(medicion)
    return salida


def origen_de_mediciones(mediciones: list[dict[str, Any]]) -> str:
    """No permite elevar una corrida simulada a real."""
    origenes = {m.get("detalle", {}).get("origen_dato") for m in mediciones}
    return "real" if origenes == {"real"} else "simulado"


__all__ = ["FORMATOS_VALIDOS", "MAX_BYTES", "MAX_DIMENSION", "evaluar_integridad", "origen_de_mediciones", "mediciones_compatibles_con_perfil"]
