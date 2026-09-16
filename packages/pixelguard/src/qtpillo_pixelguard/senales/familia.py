"""Cálculo determinista de estados de familia y fusión de mediciones.

Cada familia (integridad, captura, exif, c2pa) produce un estado escalar
que se escribe en EtapaResultado.metricas, no como campo en EtapaResultado.

Estados:
  - evaluada: al menos una señal evaluada, ninguna fallida
  - omitida: todas las señales omitidas
  - fallida: al menos una señal fallida

Precedencia: fallida > evaluada > omitida

Métricas escalares reservadas:
  - familia_integridad_estado
  - familia_captura_estado
  - familia_exif_estado
  - familia_c2pa_estado
"""

from __future__ import annotations

from typing import Any, Literal

from ..contratos import ESTADOS_FAMILIA, ResultadoInvalido


FAMILIAS_DETERMINISTAS = ("integridad", "captura", "exif", "c2pa")

# Métricas escalares reservadas para estados de familia
METRICAS_ESTADO_FAMILIA = {
    "integridad": "familia_integridad_estado",
    "captura": "familia_captura_estado",
    "exif": "familia_exif_estado",
    "c2pa": "familia_c2pa_estado",
}

FAMILIA_DETERMINISTA_POR_SENAL = {
    "formato_valido": "integridad",
    "tamano_valido": "integridad",
    "dimensiones_validas": "integridad",
    "hash_coincide": "captura",
    "captura_en_vivo": "captura",
    "precision_gps": "captura",
    "hora_recepcion_servicio_confiable": "captura",
    "exif_consistente": "exif",
    "c2pa_valida": "c2pa",
}


def calcular_estado_familia(mediciones: list[dict[str, Any]]) -> Literal["evaluada", "omitida", "fallida"]:
    """Calcula el estado agregado de una familia según precedencia.
    
    Precedencia: fallida > evaluada > omitida
    
    Args:
        mediciones: Lista de mediciones de señales de una familia.
        
    Returns:
        Estado agregado de la familia.
        
    Raises:
        ResultadoInvalido: Si no hay mediciones o estados inválidos.
    """
    if not mediciones:
        raise ResultadoInvalido("familia sin mediciones no puede calcular estado")
    
    estados = set()
    for med in mediciones:
        estado = med.get("estado")
        if estado not in ESTADOS_FAMILIA:
            raise ResultadoInvalido(
                f"estado de medición inválido: {estado!r} "
                f"(esperado: {ESTADOS_FAMILIA})"
            )
        estados.add(estado)
    
    # Precedencia: fallida > evaluada > omitida
    if "fallida" in estados:
        return "fallida"
    if "evaluada" in estados:
        return "evaluada"
    return "omitida"


def fusionar_mediciones(
    existentes: dict[str, list[dict[str, Any]]],
    nuevas: dict[str, list[dict[str, Any]]],
) -> dict[str, list[dict[str, Any]]]:
    """Fusiona mediciones sin sobrescribir claves (colisión = error).
    
    Una señal pertenece a un único productor. Si dos productores intentan
    producir la misma señal, se rechaza con ResultadoInvalido.
    
    Args:
        existentes: Mediciones por evidencia ya presentes.
        nuevas: Mediciones nuevas por evidencia.
        
    Returns:
        Mediciones fusionadas.
        
    Raises:
        ResultadoInvalido: Si hay colisión de señales para una evidencia.
    """
    resultado: dict[str, list[dict[str, Any]]] = {
        eid: list(meds) for eid, meds in existentes.items()
    }
    
    for eid, meds_nuevas in nuevas.items():
        if eid not in resultado:
            resultado[eid] = list(meds_nuevas)
            continue
        
        # Verificar colisiones
        claves_existentes = {m["clave"] for m in resultado[eid]}
        for med in meds_nuevas:
            clave = med.get("clave")
            if clave in claves_existentes:
                raise ResultadoInvalido(
                    f"colisión de señal {clave!r} en evidencia {eid}: "
                    "una señal pertenece a un único productor"
                )
            resultado[eid].append(med)
    
    return resultado


def metricas_estados_familias(
    mediciones_por_evidencia: dict[str, list[dict[str, Any]]],
    familias_por_senal: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Calcula métricas escalares de estado por familia.
    
    Para cada familia determinista, calcula el estado agregado y lo escribe
    como métrica escalar en el formato `familia_{nombre}_estado`.
    
    Args:
        mediciones_por_evidencia: Mediciones por evidencia.
        familias_por_senal: Mapeo de señal -> familia.
        
    Returns:
        Diccionario de métricas escalares {metrica: valor}.
    """
    metricas: dict[str, Any] = {}
    familias_por_senal = familias_por_senal or FAMILIA_DETERMINISTA_POR_SENAL
    
    # Agrupar mediciones por familia (todas las evidencias)
    mediciones_por_familia: dict[str, list[dict[str, Any]]] = {
        fam: [] for fam in FAMILIAS_DETERMINISTAS
    }
    
    for eid, meds in mediciones_por_evidencia.items():
        for med in meds:
            clave = med.get("clave")
            familia = familias_por_senal.get(clave)
            if familia and familia in mediciones_por_familia:
                mediciones_por_familia[familia].append(med)
    
    # Calcular estado por familia
    for familia in FAMILIAS_DETERMINISTAS:
        meds_fam = mediciones_por_familia.get(familia, [])
        if meds_fam:
            estado = calcular_estado_familia(meds_fam)
            metrica_key = METRICAS_ESTADO_FAMILIA[familia]
            metricas[metrica_key] = estado
    
    return metricas


__all__ = [
    "FAMILIAS_DETERMINISTAS",
    "METRICAS_ESTADO_FAMILIA",
    "FAMILIA_DETERMINISTA_POR_SENAL",
    "calcular_estado_familia",
    "fusionar_mediciones",
    "metricas_estados_familias",
]
