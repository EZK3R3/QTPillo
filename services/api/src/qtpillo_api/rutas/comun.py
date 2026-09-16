"""Utilidades de las rutas: respuestas de error declaradas en OpenAPI y serialización JSON de los contratos."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from fastapi.responses import JSONResponse
from pydantic import BaseModel

from qtpillo_contratos import ProblemaV1

DESCRIPCIONES: Mapping[int, str] = {
    400: "Solicitud mal formada (contrato_invalido).",
    401: "Credencial ausente o invalida (token_invalido | api_key_invalida | decision_sin_identidad).",
    403: "Prohibido (ruta_ajena | acceso_denegado | decision_no_autorizada | decision_autoevaluacion | scope_insuficiente).",
    404: "No encontrado (evidencia_no_encontrada | reporte_no_encontrado | expediente_no_encontrado).",
    409: "Conflicto (original_ya_subido | reporte_ya_recibido | decision_estado_invalido | score_desactualizado).",
    413: "Cuerpo rechazado antes de leerlo: original de mas de 1572864 bytes (original_demasiado_grande) o solicitud de mas de 65536 bytes (cuerpo_demasiado_grande).",
    415: "MIME no admitido o incoherente con los bytes (mime_no_permitido).",
    422: "No cumple el contrato (contrato_invalido | recibo_original_invalido | motivo_invalido | decision_solicitud_invalida).",
    429: "Limite de ingesta alcanzado (limite_ingesta); cabecera Retry-After en segundos.",
    500: "La salida de la base no cumple el contrato (contrato_salida_invalido).",
    502: "Dependencia no disponible (storage_no_disponible | auditoria_no_disponible | base_datos_no_disponible).",
}


def respuestas_problema(*estados: int) -> dict[int | str, dict[str, Any]]:
    """Declara en OpenAPI cada estado de error con el contrato `problema.v1` (el exportador fija `application/problem+json`)."""
    return {estado: {"model": ProblemaV1, "description": DESCRIPCIONES.get(estado, "Error")} for estado in estados}


def json_contrato(modelo: BaseModel, status_code: int, cabeceras: Mapping[str, str] | None = None) -> JSONResponse:
    """Serializa un modelo generado tal cual (los `null` requeridos se conservan)."""
    return JSONResponse(modelo.model_dump(mode="json"), status_code=status_code, headers=dict(cabeceras or {}) or None)


__all__ = ["DESCRIPCIONES", "json_contrato", "respuestas_problema"]
