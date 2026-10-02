"""NeuralMask VLM innti: cliente puro de percepción visual sobre la derivada.

Contrato (CA-capacidades-vlm-innti):
- ``procesar_vlm_objetivo`` recibe SIEMPRE la derivada redactada verificada
  (bytes en mano del puente post-boundary), nunca el original.
- El transporte es opaco e inyectado; ``transport(redactada, ref)`` devuelve
  ``{"clasificacion": {}, "detecciones": [], "atributos": {}, "modelo": str}``.
  Un prompt que falló viaja como su propio envelope bajo la clave ``_error``
  para no tumbar a los otros (fallos independientes por prompt).
- Salida por prompt (entrega): ok ``{"estado": "entregada", "propuesta"|
  "detecciones"|"atributos", "confianza_informada"}``; fallo ``{"estado":
  "fallida", "envelope": {"codigo", "reintentable"}}``.
- Validación de forma en Python (``vlm_salida.v1`` / ``detecciones.v1`` /
  ``atributos_vehiculo.v1``): un payload inválido se reporta ``SALIDA_INVALIDA``
  sin persistirse.
- Higiene: jamás loguea imagen, token, URL, bbox, clase ni valores de
  color/marca/clase; solo código/etapa/ref. Cero imports de worker/DB/pipeline
  (espejo ``ocr_placas``).
"""

from __future__ import annotations

import math
import re
import socket
import uuid

from .redaccion import NeuralMaskError, log_neuralmask

VLM_TIMEOUT_MS = 60000
CODIGO_TIMEOUT = "TIMEOUT"
CODIGO_MODELO_NO_DISPONIBLE = "MODELO_NO_DISPONIBLE"
CODIGO_SALIDA_INVALIDA = "SALIDA_INVALIDA"

#: Máximo de detecciones por evidencia (contrato ``detecciones.v1``).
MAX_DETECCIONES = 64

#: Máximo de caracteres por atributo observado (contrato ``atributos_vehiculo.v1``).
MAX_ATRIBUTO = 200

_ATRIBUTOS_TEXTO = ("color", "marca", "clase")
_ATRIBUTOS_CONF = ("color_conf", "marca_conf", "clase_conf")
_CLAVES_ATRIBUTOS = frozenset(_ATRIBUTOS_TEXTO + _ATRIBUTOS_CONF + ("region",))

_CODIGO_RE = re.compile(r"^[A-H][.][0-9]{2}$")
_LITERAL_RE = re.compile(r"^[a-z]$")
_FIN_RE = re.compile(r"^[a-z_]{1,20}$")
_HTTP_NO_DISPONIBLE = (401, 403, 429)


def _mapear_fallo_vlm(exc: BaseException) -> tuple[str, bool]:
    """Mapa cerrado de un fallo del transporte a ``(codigo, reintentable)``.

    HTTPError hereda de OSError: se inspecciona primero su código. Un
    ``NeuralMaskError`` conserva su código/reintentabilidad ya saneados.
    """
    if isinstance(exc, NeuralMaskError):
        codigo = getattr(exc, "codigo", CODIGO_SALIDA_INVALIDA) or CODIGO_SALIDA_INVALIDA
        return str(codigo), bool(getattr(exc, "reintentable", False))
    crudo = getattr(exc, "code", None)
    if crudo is None:
        crudo = getattr(exc, "http_status", None)
    try:
        http = int(crudo) if crudo is not None else None
    except (TypeError, ValueError):
        http = None
    if http is not None:
        if http in _HTTP_NO_DISPONIBLE or 500 <= http <= 599:
            return CODIGO_MODELO_NO_DISPONIBLE, True
        return CODIGO_SALIDA_INVALIDA, False
    if isinstance(exc, (TimeoutError, socket.timeout)):
        return CODIGO_TIMEOUT, True
    return CODIGO_SALIDA_INVALIDA, False


def _entrega_fallida(codigo: str, reintentable: bool) -> dict:
    return {
        "estado": "fallida",
        "envelope": {"codigo": str(codigo), "reintentable": bool(reintentable)},
    }


def _error_embebido(valor: object) -> dict | None:
    """Envelope de un prompt que falló sin tumbar al otro, o ``None``."""
    if not isinstance(valor, dict):
        return None
    error = valor.get("_error")
    if not isinstance(error, dict):
        return None
    codigo = error.get("codigo")
    if not isinstance(codigo, str) or not codigo:
        codigo = CODIGO_SALIDA_INVALIDA
    return {"codigo": codigo, "reintentable": bool(error.get("reintentable"))}


def _numero_01(valor: object) -> float | None:
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        return None
    numero = float(valor)
    if not math.isfinite(numero) or not 0.0 <= numero <= 1.0:
        return None
    return numero


def propuesta_valida(propuesta: object) -> bool:
    """Forma mínima de ``vlm_salida.v1`` para una propuesta del VLM."""
    if not isinstance(propuesta, dict):
        return False
    codigo = propuesta.get("codigo")
    if codigo is not None and (not isinstance(codigo, str) or not _CODIGO_RE.match(codigo)):
        return False
    literal = propuesta.get("literal")
    if literal is not None and (not isinstance(literal, str) or not _LITERAL_RE.match(literal)):
        return False
    if _numero_01(propuesta.get("confianza")) is None:
        return False
    razonamiento = propuesta.get("razonamiento")
    if not isinstance(razonamiento, str) or len(razonamiento) > 2000:
        return False
    texto = propuesta.get("texto_en_imagen")
    if texto is not None and (not isinstance(texto, str) or len(texto) > 500):
        return False
    return True


def detecciones_validas(detecciones: object) -> bool:
    """Forma mínima de ``detecciones.v1`` (≤64, bbox 0..1, confianza 0..1)."""
    if not isinstance(detecciones, list) or len(detecciones) > MAX_DETECCIONES:
        return False
    for deteccion in detecciones:
        if not isinstance(deteccion, dict):
            return False
        clase = deteccion.get("clase")
        if not isinstance(clase, str) or not clase or len(clase) > 40:
            return False
        bbox = deteccion.get("bbox")
        if not isinstance(bbox, (list, tuple)) or len(bbox) != 4:
            return False
        if any(_numero_01(item) is None for item in bbox):
            return False
        if _numero_01(deteccion.get("confianza")) is None:
            return False
    return True


def atributos_validos(valor: object) -> bool:
    """Forma mínima de ``atributos_vehiculo.v1`` (color/marca/clase + confianzas).

    ``additionalProperties`` cerrado: una clave extra invalida el payload. Cada
    atributo es ``str`` no vacío ≤200 o ``null``; cada confianza es 0..1 o
    ``null``; ``region`` es una bbox de cuatro números 0..1 o ``null``.
    """
    if not isinstance(valor, dict):
        return False
    if set(valor) - _CLAVES_ATRIBUTOS:
        return False
    for clave in _ATRIBUTOS_TEXTO:
        item = valor.get(clave)
        if item is not None and (
            not isinstance(item, str) or not item or len(item) > MAX_ATRIBUTO
        ):
            return False
    for clave in _ATRIBUTOS_CONF:
        item = valor.get(clave)
        if item is not None and _numero_01(item) is None:
            return False
    region = valor.get("region")
    if region is not None:
        if not isinstance(region, (list, tuple)) or len(region) != 4:
            return False
        if any(_numero_01(item) is None for item in region):
            return False
    return True


def _entrega_clasificacion(valor: object, ref: str, modelo: str | None) -> dict:
    embargo = _error_embebido(valor)
    if embargo is not None:
        log_neuralmask(
            "vlm_innti", ref,
            "vlm_transporte_fallido etapa=clasificacion codigo=%s" % embargo["codigo"],
        )
        return _entrega_fallida(embargo["codigo"], embargo["reintentable"])
    if not propuesta_valida(valor):
        log_neuralmask("vlm_innti", ref, "vlm_salida_invalida etapa=clasificacion")
        return _entrega_fallida(CODIGO_SALIDA_INVALIDA, False)
    entrega = {
        "estado": "entregada",
        "propuesta": valor,
        "confianza_informada": _numero_01(valor.get("confianza")),
    }
    if modelo:
        entrega["modelo"] = modelo
    log_neuralmask("vlm_innti", ref, "vlm_clasificacion_ok")
    return entrega


def _entrega_detecciones(valor: object, ref: str, modelo: str | None) -> dict:
    embargo = _error_embebido(valor)
    if embargo is not None:
        log_neuralmask(
            "vlm_innti", ref,
            "vlm_transporte_fallido etapa=deteccion codigo=%s" % embargo["codigo"],
        )
        return _entrega_fallida(embargo["codigo"], embargo["reintentable"])
    if not detecciones_validas(valor):
        log_neuralmask("vlm_innti", ref, "vlm_salida_invalida etapa=deteccion")
        return _entrega_fallida(CODIGO_SALIDA_INVALIDA, False)
    confianzas = [_numero_01(d.get("confianza")) or 0.0 for d in valor]
    entrega = {
        "estado": "entregada",
        "detecciones": valor,
        "confianza_informada": max(confianzas) if confianzas else 0.0,
    }
    if modelo:
        entrega["modelo"] = modelo
    log_neuralmask("vlm_innti", ref, "vlm_detecciones_ok")
    return entrega


def _entrega_atributos(valor: object, ref: str, modelo: str | None) -> dict:
    embargo = _error_embebido(valor)
    if embargo is not None:
        log_neuralmask(
            "vlm_innti", ref,
            "vlm_transporte_fallido etapa=atributos codigo=%s" % embargo["codigo"],
        )
        return _entrega_fallida(embargo["codigo"], embargo["reintentable"])
    if not atributos_validos(valor):
        log_neuralmask("vlm_innti", ref, "vlm_salida_invalida etapa=atributos")
        return _entrega_fallida(CODIGO_SALIDA_INVALIDA, False)
    confianzas = [
        _numero_01(valor.get(clave)) or 0.0
        for clave in _ATRIBUTOS_CONF
    ]
    entrega = {
        "estado": "entregada",
        "atributos": valor,
        "confianza_informada": max(confianzas) if confianzas else 0.0,
    }
    if modelo:
        entrega["modelo"] = modelo
    # Nunca se loguean los valores observados (color/marca/clase): solo la etapa.
    log_neuralmask("vlm_innti", ref, "vlm_atributos_ok")
    return entrega


def procesar_vlm_objetivo(
    redactada: bytes,
    *,
    transport,
    timeout_ms: int = VLM_TIMEOUT_MS,
    ref_ejecucion: str = "",
) -> dict:
    """Procesa clasificación, detección y atributos VLM sobre la derivada redactada.

    Nunca propaga: un transporte ausente/ilegible o una excepción se reportan
    como entregas ``fallida`` con envelope. Los tres prompts son independientes.
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    if not isinstance(redactada, (bytes, bytearray)) or not redactada:
        log_neuralmask("vlm_innti", ref, "vlm_sin_derivada")
        entrega = _entrega_fallida(CODIGO_SALIDA_INVALIDA, False)
        return {"vlm_clasificacion": dict(entrega), "vlm_detecciones": dict(entrega),
                "vlm_atributos": dict(entrega)}
    if not callable(transport):
        entrega = _entrega_fallida(CODIGO_SALIDA_INVALIDA, False)
        return {"vlm_clasificacion": dict(entrega), "vlm_detecciones": dict(entrega),
                "vlm_atributos": dict(entrega)}
    try:
        respuesta = transport(bytes(redactada), ref)
    except Exception as exc:  # noqa: BLE001 — todo fallo del transporte se reporta
        codigo, reintentable = _mapear_fallo_vlm(exc)
        log_neuralmask(
            "vlm_innti", ref,
            "vlm_transporte_fallido etapa=global codigo=%s" % codigo,
        )
        entrega = _entrega_fallida(codigo, reintentable)
        return {"vlm_clasificacion": dict(entrega), "vlm_detecciones": dict(entrega),
                "vlm_atributos": dict(entrega)}
    if not isinstance(respuesta, dict):
        entrega = _entrega_fallida(CODIGO_SALIDA_INVALIDA, False)
        return {"vlm_clasificacion": dict(entrega), "vlm_detecciones": dict(entrega),
                "vlm_atributos": dict(entrega)}
    modelo = respuesta.get("modelo")
    modelo = str(modelo) if isinstance(modelo, str) and modelo else None
    clasificacion = _entrega_clasificacion(respuesta.get("clasificacion"), ref, modelo)
    fin = respuesta.get("clasificacion_finish_reason")
    if clasificacion.get("estado") == "entregada" and isinstance(fin, str) and _FIN_RE.match(fin):
        # Motivo de fin del proveedor (p. ej. `length` = salida truncada): alimenta
        # el guardrail `salida_truncada` de la clasificación persistida.
        clasificacion["finish_reason"] = fin
    return {
        "vlm_clasificacion": clasificacion,
        "vlm_detecciones": _entrega_detecciones(respuesta.get("detecciones"), ref, modelo),
        "vlm_atributos": _entrega_atributos(respuesta.get("atributos"), ref, modelo),
    }


__all__ = [
    "CODIGO_MODELO_NO_DISPONIBLE",
    "CODIGO_SALIDA_INVALIDA",
    "CODIGO_TIMEOUT",
    "MAX_DETECCIONES",
    "VLM_TIMEOUT_MS",
    "atributos_validos",
    "detecciones_validas",
    "propuesta_valida",
    "procesar_vlm_objetivo",
]
