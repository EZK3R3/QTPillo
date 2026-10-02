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
    409: (
        "Conflicto (original_ya_subido | reporte_ya_recibido | evidencia_no_subida | decision_estado_invalido | "
        "score_desactualizado)."
    ),
    413: "Cuerpo rechazado antes de leerlo: original de mas de 1572864 bytes (original_demasiado_grande), clip de mas de 33554432 bytes (clip_demasiado_grande) o solicitud de mas de 65536 bytes (cuerpo_demasiado_grande).",
    415: "MIME no admitido o incoherente con los bytes (mime_no_permitido).",
    422: (
        "No cumple el contrato (contrato_invalido | recibo_original_invalido | recibo_clip_invalido | clip_original_invalido | "
        "clip_duracion_invalida | evidencias_invalidas | ruta_storage_invalida | "
        "metadatos_incoherentes | consentimiento_invalido | aviso_legal_no_vigente | motivo_invalido | "
        "decision_solicitud_invalida)."
    ),
    429: (
        "Limite alcanzado: reportes del autor o del dispositivo (limite_ingesta), originales por sesion o por direccion "
        "(limite_originales), clips por sesion o por direccion (limite_clips) o verificaciones por direccion "
        "(limite_verificacion); cabecera Retry-After en segundos."
    ),
    500: "La salida de la base no cumple el contrato (contrato_salida_invalido).",
    502: "Dependencia no disponible (storage_no_disponible | auditoria_no_disponible | base_datos_no_disponible).",
    503: (
        "El JWKS del proyecto no respondio y el JWT no se pudo verificar (autenticacion_no_disponible); la sesion no es "
        "invalida. Cabecera Retry-After en segundos."
    ),
}


# Espejo REST de integración: solo códigos del catálogo cerrado (`qtpillo_dominio.casos_uso.integracion.CATALOGO`).
DESCRIPCIONES_INTEGRACION: Mapping[int, str] = {
    401: "Api key ausente, mal formada o desconocida (api_key_invalida).",
    403: "Prohibido (scope_insuficiente | validador_invalido | decision_autoevaluacion).",
    404: "El expediente no existe (expediente_inexistente).",
    409: "El reporte no admite esa decision en su estado (decision_estado_invalido).",
    413: "Cuerpo de mas de 65536 bytes rechazado antes de leerlo por el tope comun de la API (cuerpo_demasiado_grande).",
    422: "No cumple el contrato (contrato_invalido).",
    429: (
        "Demasiadas credenciales rechazadas desde la misma direccion (limite_llamadas): 20 por minuto por defecto; se "
        "responde antes de autenticar. Cabecera Retry-After en segundos."
    ),
    500: "Error interno no previsto (error_interno).",
    502: "Dependencia no disponible o salida fuera de contrato (error_interno).",
}


# Asistente: errores antes de empezar a transmitir; después, el stream cierra con un evento `error`.
DESCRIPCIONES_ASISTENTE: Mapping[int, str] = {
    413: "Cuerpo de mas de 65536 bytes rechazado antes de leerlo (cuerpo_demasiado_grande).",
    422: (
        "No cumple asistente_consulta.v1 o las reglas del turno: ultimo mensaje de usuario o herramienta, resultados que "
        "responden a una llamada previa, como maximo 3 rondas de herramientas y resultados de 4 KiB (contrato_invalido)."
    ),
    429: "Demasiados mensajes: 20 por persona en 10 minutos o 60 por minuto en total (limite_asistente); Retry-After en segundos.",
    503: "Hay demasiadas respuestas en curso (asistente_ocupado); Retry-After en segundos.",
}


# Voz (DA-74): errores antes de sintetizar; ninguna descripción repite el texto recibido.
DESCRIPCIONES_VOZ: Mapping[int, str] = {
    413: "Cuerpo de mas de 65536 bytes rechazado antes de leerlo (cuerpo_demasiado_grande).",
    422: (
        "No cumple voz_solicitud.v1, supera max_caracteres de GET /v1/voz, no tiene nada pronunciable o lo que se leeria "
        "ya normalizado supera el tope (contrato_invalido, con la ruta $/texto o $/velocidad en errores; mensajes "
        "no cumple 'maxLength', sin_texto_pronunciable o lectura_demasiado_larga)."
    ),
    429: (
        "Demasiado texto leido: 15000 caracteres normalizados por persona en 10 minutos o 6000 por minuto en total "
        "(limite_voz); Retry-After en segundos."
    ),
    503: (
        "La voz no esta lista, falta el modelo o esta deshabilitada (voz_no_disponible), o la cola esta llena, la "
        "misma persona ya tiene 2 lecturas en curso o el turno no llego en la espera maxima (voz_ocupada, con "
        "Retry-After)."
    ),
}


def respuestas_problema(
    *estados: int, descripciones: Mapping[int, str] | None = None
) -> dict[int | str, dict[str, Any]]:
    """Declara en OpenAPI cada estado de error con el contrato `problema.v1` (el exportador fija `application/problem+json`)."""
    textos = descripciones or DESCRIPCIONES
    return {estado: {"model": ProblemaV1, "description": textos.get(estado, "Error")} for estado in estados}


def json_contrato(modelo: BaseModel, status_code: int, cabeceras: Mapping[str, str] | None = None) -> JSONResponse:
    """Serializa un modelo generado tal cual (los `null` requeridos se conservan)."""
    return JSONResponse(modelo.model_dump(mode="json"), status_code=status_code, headers=dict(cabeceras or {}) or None)


__all__ = [
    "DESCRIPCIONES",
    "DESCRIPCIONES_ASISTENTE",
    "DESCRIPCIONES_INTEGRACION",
    "DESCRIPCIONES_VOZ",
    "json_contrato",
    "respuestas_problema",
]
