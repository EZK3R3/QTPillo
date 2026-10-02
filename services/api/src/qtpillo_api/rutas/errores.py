"""Errores RFC 9457 (`application/problem+json`, contrato `problema.v1`): sin trazas, sin SQL y sin valores de entrada.

Mapa `tipo` → estado: invalido 422, no_autenticado 401, prohibido 403, no_encontrado 404, conflicto 409, limite 429
(+ `Retry-After` = `ventana_minutos × 60`), dependencia 502. Excepciones por `code`: `original_demasiado_grande` y
`cuerpo_demasiado_grande` 413 (este último solo lo emite el tope de `seguridad/cuerpo.py`), `mime_no_permitido` 415.
El asistente responde `limite_asistente` 429 (+ `Retry-After`) y `asistente_ocupado` 503 con `ProblemaHttp` directo;
la voz, `limite_voz` 429 y `voz_ocupada` 503 (ambos + `Retry-After`) y `voz_no_disponible` 503; la subida de
originales, `limite_originales` 429, y la verificación pública, `limite_verificacion` 429 (ambos + `Retry-After`).
`autenticacion_no_disponible` (el JWKS del proyecto no respondió) es 503 con `Retry-After`: el token no es inválido.
`evidencia_no_subida` (la base no encuentra en Storage la evidencia citada) es 409.
Cada ruta puede ajustar un `code` concreto (p. ej. `contrato_invalido` → 400 en originales,
`respuesta_invalida` → 500 `contrato_salida_invalido` en `/verificar`). Los `ValidationError` de los modelos generados
se traducen a 422 `contrato_invalido` con `errores[{ruta, mensaje}]`, partiendo el mensaje por `; ` y `: `.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Mapping, Sequence

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException

from qtpillo_contratos import ProblemaV1
from qtpillo_dominio.errores import ErrorDominio

_log = logging.getLogger("qtpillo_api.errores")

BASE_TYPE = "https://qtpillo.quipux.com/problemas/"
MEDIA_TYPE = "application/problem+json"
MAX_ERRORES = 20
MAX_TEXTO = 200
PREFIJO_VALUE_ERROR = "Value error, "
PATRON_RUTA_MENSAJE = re.compile(r"^(\$[^:]*): (.+)$")

ESTADO_POR_TIPO: Mapping[str, int] = {
    "invalido": 422,
    "no_autenticado": 401,
    "prohibido": 403,
    "no_encontrado": 404,
    "conflicto": 409,
    "limite": 429,
    "dependencia": 502,
}
ESTADO_POR_CODE: Mapping[str, int] = {
    "original_demasiado_grande": 413,
    "clip_demasiado_grande": 413,
    "cuerpo_demasiado_grande": 413,
    "mime_no_permitido": 415,
    "autenticacion_no_disponible": 503,
    "reporte_purgado": 409,
    "aviso_ocupado": 409,
    "destino_ocupado": 503,
}
TITULOS: Mapping[str, str] = {
    "contrato_invalido": "La solicitud no cumple el contrato",
    "contrato_salida_invalido": "La respuesta de la base no cumple el contrato",
    "token_invalido": "Credencial ausente o invalida",
    "api_key_invalida": "Api key ausente o invalida",
    "scope_insuficiente": "La api key no tiene el scope requerido",
    "ruta_ajena": "La ruta del original no pertenece a la sesion",
    "original_ya_subido": "Ya existe un original distinto con ese nombre",
    "original_demasiado_grande": "El original supera el tamano maximo",
    "clip_demasiado_grande": "El clip supera el tamano maximo",
    "cuerpo_demasiado_grande": "El cuerpo de la solicitud supera el tamano maximo",
    "mime_no_permitido": "Tipo de archivo no admitido",
    "recibo_original_invalido": "Recibo de original invalido",
    "recibo_clip_invalido": "Recibo de clip invalido",
    "clip_original_invalido": "El clip original no cumple el contrato",
    "clip_duracion_invalida": "La duracion del clip esta fuera de rango",
    "metadatos_incoherentes": "Los metadatos de captura no corresponden al origen declarado",
    "consentimiento_invalido": "El consentimiento no corresponde al aviso legal vigente",
    "aviso_legal_no_vigente": "El aviso legal no existe o ya no esta vigente",
    "reporte_ya_recibido": "El reporte ya habia sido recibido",
    "limite_ingesta": "Se alcanzo el maximo de reportes en la ventana",
    "acceso_denegado": "Acceso denegado a la evidencia",
    "evidencia_no_encontrada": "Evidencia no encontrada",
    "motivo_invalido": "Motivo de acceso no codificado",
    "decision_sin_identidad": "La decision exige una persona identificada",
    "decision_no_autorizada": "La decision exige rol de validacion",
    "decision_autoevaluacion": "El autor del reporte no puede decidir sobre el",
    "confirmacion_requerida": "La decision exige confirmacion humana del expediente y la accion",
    "aviso_no_encontrado": "Aviso saliente no encontrado",
    "aviso_no_reenviable": "El aviso ya fue enviado o no admite esa accion manual",
    "no_autorizado": "La accion exige rol de validacion o administracion",
    "sin_fotogramas": "El reporte no tiene fotogramas anonimizados listos",
    "video_no_disponible": "El video anonimizado no esta disponible",
    "video_vencido": "La copia temporal del video ya vencio",
    "video_en_proceso": "El video anonimizado se esta generando",
    "clip_no_verificable": "El clip original no se pudo verificar",
    "anonimizacion_fallida": "No fue posible anonimizar el video",
    "confirmacion_rechazada": "La persona cancelo la confirmacion de la decision",
    "decision_solicitud_invalida": "Solicitud de decision invalida",
    "decision_estado_invalido": "El reporte no admite esa decision en su estado",
    "score_desactualizado": "El score citado no es el vigente",
    "reporte_no_encontrado": "Reporte no encontrado",
    "expediente_no_encontrado": "Expediente no encontrado",
    "storage_no_disponible": "Storage no disponible",
    "auditoria_no_disponible": "No fue posible dejar constancia",
    "base_datos_no_disponible": "Base de datos no disponible",
    "respuesta_invalida": "Respuesta de una dependencia fuera de contrato",
    "ruta_no_encontrada": "Ruta no encontrada",
    "metodo_no_permitido": "Metodo no permitido",
    "error_interno": "Error interno",
    "limite_asistente": "Se alcanzo el maximo de mensajes al asistente",
    "asistente_ocupado": "El asistente esta atendiendo muchas conversaciones",
    "limite_voz": "Se alcanzo el maximo de lecturas en voz",
    "voz_ocupada": "La voz de QTPillo esta atendiendo muchas lecturas",
    "voz_no_disponible": "La voz de QTPillo no esta disponible",
    "autenticacion_no_disponible": "No fue posible verificar la credencial en este momento",
    "limite_originales": "Se alcanzo el maximo de originales en la ventana",
    "limite_clips": "Se alcanzo el maximo de clips en la ventana",
    "limite_verificacion": "Se alcanzo el maximo de verificaciones por minuto",
    "limite_llamadas": "Demasiados intentos rechazados desde la misma direccion",
    "evidencia_no_subida": "La evidencia citada no esta en el almacenamiento",
    "reporte_purgado": "El reporte del aviso fue purgado por la retencion",
    "aviso_ocupado": "Otro proceso esta entregando el aviso",
    "destino_ocupado": "El cupo de entregas salientes esta lleno",
}
CODE_POR_ESTADO_HTTP: Mapping[int, str] = {
    400: "contrato_invalido",
    401: "token_invalido",
    403: "acceso_denegado",
    404: "ruta_no_encontrada",
    405: "metodo_no_permitido",
    413: "original_demasiado_grande",
    415: "mime_no_permitido",
    422: "contrato_invalido",
    429: "limite_ingesta",
}
DETALLES_FIJOS: Mapping[str, str] = {
    "limite_ingesta": "Reintente cuando termine la ventana indicada en Retry-After.",
    "original_demasiado_grande": "El original admite como maximo 1572864 bytes.",
    "clip_demasiado_grande": "El clip admite como maximo 33554432 bytes.",
    "cuerpo_demasiado_grande": "La solicitud admite como maximo 65536 bytes.",
    "mime_no_permitido": "Se admiten image/jpeg, image/png, image/webp e image/heic para las fotos y video/mp4 y video/webm para el clip, coherentes con los bytes y la extension.",
    "metadatos_incoherentes": "metadatos_captura.via camara exige origen_captura live; via galeria exige origen_captura galeria.",
    "limite_asistente": "Reintenta cuando termine la espera indicada en Retry-After.",
    "asistente_ocupado": "Reintenta en unos segundos.",
    "limite_voz": "Reintenta cuando termine la espera indicada en Retry-After.",
    "voz_ocupada": "Reintenta en unos segundos.",
    "voz_no_disponible": "Usa la voz del dispositivo; GET /v1/voz indica cuando vuelve a estar lista.",
    "autenticacion_no_disponible": "Reintenta en unos segundos; la sesion sigue siendo valida.",
    "limite_originales": "Reintenta cuando termine la espera indicada en Retry-After.",
    "limite_clips": "Reintenta cuando termine la espera indicada en Retry-After.",
    "limite_verificacion": "Reintenta cuando termine la espera indicada en Retry-After.",
    "limite_llamadas": "Reintenta cuando termine la espera indicada en Retry-After.",
    "evidencia_no_subida": "Sube el original con POST /v1/reportes/{reporte_id}/originales antes de crear el reporte.",
    "reporte_purgado": "El aviso de un reporte purgado no se reenvia.",
    "aviso_ocupado": "Otro proceso esta entregando el aviso; reintenta cuando termine.",
    "destino_ocupado": "El aviso no se intento enviar; reintenta cuando termine la espera indicada en Retry-After.",
}
# Segundos de `Retry-After` de los 503 de una dependencia que se recupera sola.
RETRY_AFTER_DEPENDENCIA = {"autenticacion_no_disponible": "30", "destino_ocupado": "10"}


class ProblemaHttp(StarletteHTTPException):
    """Problema listo para responder: estado, `code` y, si aplica, `detail`, `errores` y cabeceras.

    Hereda de la `HTTPException` de Starlette para que FastAPI la re-lance intacta cuando se produce mientras lee el
    cuerpo (el tope de `seguridad/cuerpo.py` la lanza desde `receive`; cualquier otra excepción ahí se volvería un 400
    genérico). El manejador de `ProblemaHttp` conserva la prioridad porque Starlette busca por MRO. `detail` puede ser
    None: Starlette pondría la frase del estado y aquí se anula para no inventar texto.
    """

    def __init__(
        self,
        status: int,
        code: str,
        *,
        detail: str | None = None,
        errores: Sequence[Mapping[str, str]] | None = None,
        cabeceras: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(status_code=status, detail=detail, headers=cabeceras)
        self.status = status
        self.code = code
        self.detail = detail
        self.errores = [dict(e) for e in errores] if errores else None
        self.cabeceras = dict(cabeceras or {})

    def __str__(self) -> str:
        return self.code


def _titulo(code: str) -> str:
    return TITULOS.get(code, code.replace("_", " ").capitalize())[:120]


def desde_error_dominio(
    exc: ErrorDominio,
    *,
    estados: Mapping[str, int] | None = None,
    codes: Mapping[str, str] | None = None,
) -> ProblemaHttp:
    """Traduce un `ErrorDominio` con los ajustes de la ruta (`estados` por code original, `codes` renombrados)."""
    code = (codes or {}).get(exc.code, exc.code)
    status = (estados or {}).get(exc.code) or ESTADO_POR_CODE.get(code) or ESTADO_POR_TIPO[exc.tipo]
    cabeceras: dict[str, str] = {}
    detail = DETALLES_FIJOS.get(code)
    errores: list[dict[str, str]] | None = None

    if exc.tipo == "limite":
        ventana = exc.detalle.get("ventana_minutos")
        if isinstance(ventana, int) and not isinstance(ventana, bool) and ventana > 0:
            cabeceras["Retry-After"] = str(ventana * 60)
    if status == 401:
        cabeceras["WWW-Authenticate"] = "Bearer"
    if code in RETRY_AFTER_DEPENDENCIA:
        cabeceras["Retry-After"] = RETRY_AFTER_DEPENDENCIA[code]
    if exc.code in {"recibo_original_invalido", "recibo_clip_invalido"} and isinstance(exc.detalle.get("motivo"), str):
        detail = f"motivo: {exc.detalle['motivo']}"[:300]
    if exc.code in {"contrato_invalido", "metadatos_incoherentes", "clip_duracion_invalida"} and isinstance(exc.detalle.get("campo"), str):
        errores = [{"ruta": f"$/{exc.detalle['campo']}"[:MAX_TEXTO], "mensaje": "no cumple el contrato"}]
    return ProblemaHttp(status, code, detail=detail, errores=errores, cabeceras=cabeceras)


def respuesta_problema(request: Request, problema: ProblemaHttp) -> JSONResponse:
    datos: dict[str, object] = {
        "type": f"{BASE_TYPE}{problema.code}",
        "title": _titulo(problema.code),
        "status": problema.status,
        "code": problema.code,
    }
    if problema.detail:
        datos["detail"] = problema.detail[:300]
    if request.url.path:
        datos["instance"] = request.url.path[:MAX_TEXTO]
    if problema.errores:
        datos["errores"] = problema.errores[:MAX_ERRORES]
    cuerpo = ProblemaV1.model_validate(datos)
    return JSONResponse(
        cuerpo.model_dump(mode="json", exclude_none=True),
        status_code=problema.status,
        headers=problema.cabeceras or None,
        media_type=MEDIA_TYPE,
    )


def _recortar(texto: str) -> str:
    return texto[:MAX_TEXTO] if texto else "no cumple el contrato"


def errores_desde_mensaje(mensaje: str, *, prefijo_ruta: str = "") -> list[dict[str, str]]:
    """`"Value error, $/a: no cumple 'x'; $/b: no cumple 'y'; y 2 más"` → `[{ruta, mensaje}, …]` sin valores."""
    texto = mensaje.removeprefix(PREFIJO_VALUE_ERROR)
    errores: list[dict[str, str]] = []
    for parte in texto.split("; "):
        parte = parte.strip()
        if not parte:
            continue
        coincidencia = PATRON_RUTA_MENSAJE.match(parte)
        if coincidencia is not None:
            ruta, detalle = coincidencia.group(1), coincidencia.group(2)
        else:
            ruta, detalle = "$", parte
        if prefijo_ruta and ruta.startswith("$"):
            ruta = f"${prefijo_ruta}{ruta[1:]}"
        errores.append({"ruta": _recortar(ruta), "mensaje": _recortar(detalle)})
    return errores[:MAX_ERRORES]


def _ruta_loc(loc: Sequence[object], *, omitir_primero: bool) -> str:
    partes = [str(p) for p in loc]
    if omitir_primero and partes and partes[0] in {"body", "query", "path", "header", "cookie"}:
        partes = partes[1:]
    return "$" + "".join(f"/{p}" for p in partes) if partes else "$"


def errores_desde_validacion(errores: Sequence[Mapping[str, object]], *, desde_peticion: bool) -> list[dict[str, str]]:
    """Convierte `errors()` de Pydantic/FastAPI a `problema.v1.errores` usando solo `loc`, `type` y el `msg` sin valores."""
    salida: list[dict[str, str]] = []
    for error in errores:
        loc = error.get("loc") or ()
        tipo = str(error.get("type") or "value_error")
        mensaje = str(error.get("msg") or "")
        if tipo == "value_error" and "no cumple" in mensaje:
            salida.extend(errores_desde_mensaje(mensaje))
        elif tipo == "json_invalid":
            salida.append({"ruta": "$", "mensaje": "json_invalido"})
        else:
            salida.append({"ruta": _recortar(_ruta_loc(loc if isinstance(loc, Sequence) else (), omitir_primero=desde_peticion)), "mensaje": _recortar(tipo)})
        if len(salida) >= MAX_ERRORES:
            break
    return salida[:MAX_ERRORES]


def registrar_manejadores(app: FastAPI) -> None:
    @app.exception_handler(ProblemaHttp)
    async def _problema(request: Request, exc: ProblemaHttp) -> JSONResponse:
        return respuesta_problema(request, exc)

    @app.exception_handler(ErrorDominio)
    async def _dominio(request: Request, exc: ErrorDominio) -> JSONResponse:
        return respuesta_problema(request, desde_error_dominio(exc))

    @app.exception_handler(RequestValidationError)
    async def _validacion_peticion(request: Request, exc: RequestValidationError) -> JSONResponse:
        errores = errores_desde_validacion(exc.errors(), desde_peticion=True)
        return respuesta_problema(request, ProblemaHttp(422, "contrato_invalido", errores=errores))

    @app.exception_handler(ValidationError)
    async def _validacion_modelo(request: Request, exc: ValidationError) -> JSONResponse:
        errores = errores_desde_validacion(exc.errors(include_url=False, include_input=False), desde_peticion=False)
        return respuesta_problema(request, ProblemaHttp(422, "contrato_invalido", errores=errores))

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = CODE_POR_ESTADO_HTTP.get(exc.status_code, "error_http" if exc.status_code < 500 else "error_interno")
        cabeceras = {k: v for k, v in (exc.headers or {}).items() if k.lower() in {"allow", "retry-after", "www-authenticate"}}
        if exc.status_code == 401:
            cabeceras.setdefault("WWW-Authenticate", "Bearer")
        return respuesta_problema(request, ProblemaHttp(exc.status_code, code, cabeceras=cabeceras))

    @app.exception_handler(Exception)
    async def _interno(request: Request, exc: Exception) -> JSONResponse:
        _log.error("error interno en %s %s: %s", request.method, request.url.path, type(exc).__name__)
        return respuesta_problema(request, ProblemaHttp(500, "error_interno"))


__all__ = [
    "BASE_TYPE",
    "ESTADO_POR_CODE",
    "ESTADO_POR_TIPO",
    "MEDIA_TYPE",
    "RETRY_AFTER_DEPENDENCIA",
    "ProblemaHttp",
    "desde_error_dominio",
    "errores_desde_mensaje",
    "errores_desde_validacion",
    "registrar_manejadores",
    "respuesta_problema",
]
