"""Evaluación pura de EXIF saneado: coherencia interna de 8 campos.

Esta función es determinística y pura: no accede a red, Storage ni base de datos.
No compara contra GPS externo, clima, hora solar ni red.
Solo verifica coherencia interna de los 8 campos autorizados en exif_saneado.v1.

Señales producidas:
  - exif_consistente: true si EXIF es internamente coherente

El evaluador no calcula score ni veto; solo produce hechos.
"""

from __future__ import annotations

import re
from typing import Any, Optional

from ..contratos import HechosExif, sanear_explicacion, validar_detalle_seguro


def evaluar_exif(hechos: HechosExif | dict[str, Any]) -> list[dict[str, Any]]:
    """Evalúa EXIF saneado y produce medición de coherencia interna.
    
    Args:
        hechos: Hechos de EXIF saneado (8 campos de la whitelist).
        
    Returns:
        Lista con una medición: exif_consistente.
    """
    hechos = hechos if isinstance(hechos, HechosExif) else HechosExif.model_validate(hechos)

    if hechos.estado_fuente == "fallida":
        return [
            _medicion(
                clave="exif_consistente",
                familia="metadatos",
                valor_bool=None,
                estado="fallida",
                motivo="recurso_no_accesible",
                origen="real",
                explicacion="parser EXIF no disponible",
                detalle={"no_evaluable": True, "nota": hechos.motivo_fallo or "parser EXIF falló"},
            )
        ]
    
    # EXIF ausente → neutral (valor_bool=null, estado=omitida)
    if hechos.estado_fuente == "ausente" or _exif_ausente(hechos):
        return [
            _medicion(
                clave="exif_consistente",
                familia="metadatos",
                valor_bool=None,
                estado="omitida",
                motivo="dato_ausente",
                origen="real",
                explicacion="EXIF no presente",
                detalle={"no_evaluable": True, "nota": "ausencia neutral"},
            )
        ]
    
    # Verificar coherencia interna
    inconsistencias = _verificar_coherencia(hechos)
    
    if inconsistencias:
        # EXIF presente pero incoherente → false
        return [
            _medicion(
                clave="exif_consistente",
                familia="metadatos",
                valor_bool=False,
                estado="evaluada",
                motivo=None,
                origen="real",
                explicacion=f"EXIF incoherente: {'; '.join(inconsistencias[:2])}",
                detalle={"valida": False, "nota": "; ".join(inconsistencias[:2])},
            )
        ]
    
    # EXIF presente y coherente → true
    return [
        _medicion(
            clave="exif_consistente",
            familia="metadatos",
            valor_bool=True,
            estado="evaluada",
            motivo=None,
            origen="real",
            explicacion="EXIF internamente coherente",
            detalle={"valida": True},
        )
    ]


def _exif_ausente(hechos: HechosExif) -> bool:
    """Retorna True si todos los campos EXIF están ausentes."""
    return all(
        getattr(hechos, campo) is None
        for campo in [
            "make", "model", "datetime_original",
            "gps_lat", "gps_lon", "gps_alt",
            "orientation", "software"
        ]
    )


def _verificar_coherencia(hechos: HechosExif) -> list[str]:
    """Verifica coherencia interna de EXIF.
    
    Retorna lista de inconsistencias encontradas.
    """
    inconsistencias: list[str] = []
    
    # GPS: lat y lon deben venir en pareja
    if (hechos.gps_lat is not None) != (hechos.gps_lon is not None):
        inconsistencias.append("GPS incompleto (lat/lon deben estar ambos)")
    
    # datetime_original: formato ISO básico (YYYY:MM:DD HH:MM:SS)
    if hechos.datetime_original:
        patron = re.compile(r"^\d{4}:\d{2}:\d{2}\s+\d{2}:\d{2}:\d{2}$")
        if not patron.match(hechos.datetime_original):
            inconsistencias.append("datetime_original con formato inválido")
    
    # orientation: ya validado por Pydantic (1-8), pero verificamos
    if hechos.orientation is not None and not 1 <= hechos.orientation <= 8:
        inconsistencias.append(f"orientation {hechos.orientation} fuera de rango")
    
    return inconsistencias


def _medicion(
    clave: str,
    familia: str,
    *,
    valor_bool: Optional[bool],
    estado: str,
    motivo: Optional[str],
    origen: str,
    explicacion: str,
    detalle: dict[str, Any],
) -> dict[str, Any]:
    """Construye una medición con detalle cerrado."""
    detalle_canonico = {"origen_dato": origen, **detalle}
    detalle_canonico = {
        k: v for k, v in detalle_canonico.items()
        if k in {"origen_dato", "valida", "confianza", "no_evaluable", "nota"}
    }
    return {
        "clave": clave,
        "familia": familia,
        "estado": estado,
        "motivo_omision": motivo,
        "valor": None,
        "valor_bool": valor_bool,
        "confianza": 1.0,
        "modelo_id": None,
        "explicacion": sanear_explicacion(explicacion),
        "detalle": validar_detalle_seguro(detalle_canonico),
    }


__all__ = ["evaluar_exif"]
