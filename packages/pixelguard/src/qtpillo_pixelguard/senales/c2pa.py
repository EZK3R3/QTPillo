"""Evaluación pura de C2PA: verificación local de manifiesto.

Esta función es determinística y pura: no accede a red, Storage ni base de datos.
La verificación es local mediante c2pa-python (sin trust roots remotos).

Señales producidas:
  - c2pa_valida: true si manifiesto presente y válido
                  false si manifiesto presente e inválido
                  omitida (dato_ausente) si manifiesto ausente (no penaliza)

El evaluador no calcula score ni veto; solo produce hechos.
Nunca guarda el manifiesto completo, certificados privados o credenciales.
"""

from __future__ import annotations

from typing import Any, Optional

from ..contratos import HechosC2PA, sanear_explicacion, validar_detalle_seguro


def evaluar_c2pa(hechos: HechosC2PA | dict[str, Any]) -> list[dict[str, Any]]:
    """Evalúa resumen C2PA y produce medición de procedencia.
    
    Args:
        hechos: Hechos de resumen C2PA (presente, valida, emisor, etc).
        
    Returns:
        Lista con una medición: c2pa_valida.
    """
    hechos = hechos if isinstance(hechos, HechosC2PA) else HechosC2PA.model_validate(hechos)

    if hechos.estado_verificacion == "fallida":
        return [
            _medicion(
                clave="c2pa_valida",
                familia="procedencia",
                valor_bool=None,
                estado="fallida",
                motivo="recurso_no_accesible",
                origen=hechos.origen_dato,
                explicacion="verificador C2PA falló",
                detalle={"no_evaluable": True, "nota": hechos.nota or "verificación fallida"},
            )
        ]
    
    # Manifiesto ausente → sin dato: se omite con motivo y no penaliza. El
    # contrato de la base exige `valor_bool` para una booleana evaluada, así que
    # una ausencia no puede persistirse como evaluada; se alinea con `evaluar_exif`.
    if not hechos.presente:
        return [
            _medicion(
                clave="c2pa_valida",
                familia="procedencia",
                valor_bool=None,
                estado="omitida",
                motivo="dato_ausente",
                origen=hechos.origen_dato,
                explicacion="manifiesto C2PA ausente (sin dato)",
                detalle={"presente": False, "nota": "ausencia no penaliza"},
            )
        ]
    
    # Manifiesto presente y válido/inválido
    detalle_resumen = _detalle_seguro(hechos)
    
    return [
        _medicion(
            clave="c2pa_valida",
            familia="procedencia",
            valor_bool=hechos.valida,
            estado="evaluada",
            motivo=None,
            origen=hechos.origen_dato,
            explicacion=(
                f"manifiesto C2PA {'válido' if hechos.valida else 'inválido'}"
                if hechos.valida is not None
                else "estado C2PA no determinado"
            ),
            detalle=detalle_resumen,
        )
    ]


def _detalle_seguro(hechos: HechosC2PA) -> dict[str, Any]:
    """Construye detalle seguro con solo campos autorizados."""
    detalle: dict[str, Any] = {"presente": hechos.presente}
    
    if hechos.valida is not None:
        detalle["valida"] = hechos.valida
    
    if hechos.emisor and len(hechos.emisor) <= 100:
        detalle["emisor"] = hechos.emisor[:100]
    
    if hechos.claim_generator and len(hechos.claim_generator) <= 100:
        detalle["claim_generator"] = hechos.claim_generator[:100]
    
    if hechos.fuente and len(hechos.fuente) <= 50:
        detalle["fuente"] = hechos.fuente[:50]
    
    if hechos.nota and len(hechos.nota) <= 200:
        detalle["nota"] = hechos.nota[:200]
    
    if hechos.confianza is not None:
        detalle["confianza"] = hechos.confianza
    
    return detalle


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
    # Filtrar claves permitidas en senal_detalle.v1
    claves_permitidas = {
        "origen_dato", "presente", "valida", "emisor",
        "claim_generator", "fuente", "nota", "confianza", "no_evaluable"
    }
    detalle_canonico = {k: v for k, v in detalle_canonico.items() if k in claves_permitidas}
    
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


__all__ = ["evaluar_c2pa"]
