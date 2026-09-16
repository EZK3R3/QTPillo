"""Evaluación pura de hechos de captura: hash, cliente, GPS, bandas y hora de servicio.

Esta función es determinística y pura: no accede a red, Storage ni base de datos.
Todos los hechos llegan como parámetros serializables.

Señales producidas:
  - hash_coincide: true si hash_cliente == hash_servidor == hash_recibido
  - captura_en_vivo: true si el origen es live, el cliente es compatible y hay GPS
  - precision_gps: metros de precisión GPS (null si ausente)
  - hora_recepcion_servicio_confiable: true si hora_recepcion_servicio presente

El evaluador no calcula score ni veto; solo produce hechos.
"""

from __future__ import annotations

from typing import Any, Optional

from ..contratos import (
    ConfiguracionCaptura,
    HechosCaptura,
    ResultadoInvalido,
    sanear_explicacion,
    validar_detalle_seguro,
)


def evaluar_captura(
    hechos: HechosCaptura | dict[str, Any],
    configuracion: ConfiguracionCaptura | dict[str, Any],
) -> list[dict[str, Any]]:
    """Evalúa hechos de captura y produce mediciones determinísticas.
    
    Args:
        hechos: Hechos de captura (cliente, hash, GPS, etc).
        configuracion: Configuración con clientes_compatibles y bandas_precision_gps.
        
    Returns:
        Lista de mediciones: hash_coincide, captura_en_vivo, precision_gps.
        
    Raises:
        ResultadoInvalido: Si la configuración es inválida.
    """
    hechos = hechos if isinstance(hechos, HechosCaptura) else HechosCaptura.model_validate(hechos)
    try:
        config = (
            configuracion
            if isinstance(configuracion, ConfiguracionCaptura)
            else ConfiguracionCaptura.model_validate(configuracion)
        )
    except Exception as exc:
        raise ResultadoInvalido(f"configuración de captura inválida: {exc}") from exc
    
    mediciones: list[dict[str, Any]] = []
    origen = "real"
    
    # 1. hash_coincide: true si los tres hashes coinciden
    hash_coincide_val: Optional[bool] = None
    if hechos.hash_cliente and hechos.hash_servidor and hechos.hash_recibido:
        hash_coincide_val = (
            hechos.hash_cliente == hechos.hash_servidor == hechos.hash_recibido
        )
    
    mediciones.append(
        _medicion(
            clave="hash_coincide",
            familia="hash_cliente",  # Según mapeo en perfil (SENALES_FAMILIA)
            valor_bool=hash_coincide_val,
            estado="evaluada" if hash_coincide_val is not None else "omitida",
            motivo="dato_ausente" if hash_coincide_val is None else None,
            origen=origen,
            explicacion=(
                "hashes coinciden" if hash_coincide_val is True
                else "hashes no coinciden" if hash_coincide_val is False
                else "hash no evaluable"
            ),
            detalle={"valida": hash_coincide_val} if hash_coincide_val is not None else {},
        )
    )
    
    # 2. captura_en_vivo: el origen declarado debe ser live y el cliente debe
    # pertenecer a la lista explícita. Un identificador compatible también
    # acepta su versión separada por '/'.
    cliente_compatible: Optional[bool] = None
    if hechos.cliente_version is not None:
        cliente_compatible = any(
            hechos.cliente_version == cliente
            or hechos.cliente_version.startswith(f"{cliente}/")
            for cliente in config.clientes_compatibles
        )
    gps_disponible = (
        hechos.gps_lat is not None
        and hechos.gps_lon is not None
        and hechos.precision_gps_m is not None
    )
    captura_en_vivo: Optional[bool] = None
    if hechos.origen_captura is not None and cliente_compatible is not None:
        captura_en_vivo = (
            hechos.origen_captura == "live"
            and cliente_compatible
            and gps_disponible
        )
    mediciones.append(
        _medicion(
            clave="captura_en_vivo",
            familia="captura",
            valor_bool=captura_en_vivo,
            estado="evaluada" if captura_en_vivo is not None else "omitida",
            motivo=None if captura_en_vivo is not None else "dato_ausente",
            origen=origen,
            explicacion=(
                "captura live de cliente compatible con GPS"
                if captura_en_vivo is True
                else "captura no live, cliente no compatible o GPS ausente"
                if captura_en_vivo is False
                else "origen o cliente no disponible"
            ),
            detalle={"valida": captura_en_vivo} if captura_en_vivo is not None else {},
        )
    )
    
    # 3. precision_gps: metros de precisión
    precision_estado = "evaluada" if hechos.precision_gps_m is not None else "omitida"
    banda = next(
        (b.nombre for b in config.bandas_precision_gps
         if hechos.precision_gps_m is not None and hechos.precision_gps_m <= b.max_m),
        None,
    )
    mediciones.append(
        _medicion(
            clave="precision_gps",
            familia="captura",
            valor=hechos.precision_gps_m,
            estado=precision_estado,
            motivo=None if hechos.precision_gps_m is not None else "dato_ausente",
            origen=origen,
            explicacion=(
                f"precisión GPS clasificada en {banda or 'fuera_de_bandas'}"
                if hechos.precision_gps_m is not None
                else "GPS no disponible"
            ),
            detalle={"nota": banda or "fuera_de_bandas"}
            if hechos.precision_gps_m is not None else {},
        )
    )
    
    # 4. hora_recepcion_servicio_confiable: métrica escalar
    if hechos.hora_recepcion_servicio:
        mediciones.append(
            _medicion(
                clave="hora_recepcion_servicio_confiable",
                familia="captura",
                valor_bool=True,
                estado="evaluada",
                motivo=None,
                origen=origen,
                explicacion="hora de recepción del servicio disponible",
                detalle={"valida": True},
            )
        )
    
    return mediciones


def _medicion(
    clave: str,
    familia: str,
    *,
    valor: float | None = None,
    valor_bool: bool | None = None,
    estado: str = "evaluada",
    motivo: str | None = None,
    origen: str,
    explicacion: str,
    detalle: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Construye una medición con detalle cerrado."""
    detalle_canonico = {"origen_dato": origen, **(detalle or {})}
    detalle_canonico = {
        k: v for k, v in detalle_canonico.items()
        if k in {"origen_dato", "valida", "confianza", "no_evaluable", "nota"}
    }
    return {
        "clave": clave,
        "familia": familia,
        "estado": estado,
        "motivo_omision": motivo,
        "valor": valor,
        "valor_bool": valor_bool,
        "confianza": 1.0,
        "modelo_id": None,
        "explicacion": sanear_explicacion(explicacion),
        "detalle": validar_detalle_seguro(detalle_canonico),
    }


__all__ = ["evaluar_captura"]
