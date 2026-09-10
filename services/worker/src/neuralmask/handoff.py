"""NeuralMask: handoff hacia VLM/OCR/backoffice solo-derivada (T4 del plan).

Reglas del contrato (no rediseniar):
- El VLM recibe exclusivamente la derivada protegida (redactada/miniatura).
  Pedir el original es TypeError + error seguro; nunca hay fallback al
  original (tampoco ante fallos de modelo, recursos, timeout o Storage).
- El OCR trabaja sobre la derivada o sobre un recorte temporal controlado de
  la zona objetivo: vive en tmpfs, acotado en px, se borra (wipe) tras el uso
  y nunca se persiste, loguea ni sube a Storage/tablas.
- El backoffice muestra la derivada por defecto; el original solo aparece por
  el acceso excepcional (administrador + motivo codificado + auditoria).
- texto_en_imagen del VLM NO se escribe en este CA (va al CA de clasificacion).
- Reintentos acotados por read_ct: al agotar, archivar + analisis fallido +
  reporte en error_analisis (ver services/worker/README.md L24).

Higiene: este modulo nunca codifica binarios en texto, ni emite enlaces, ni
guarda recortes de terceros, texto OCR de placas no-objetivo o el analisis
interno del modelo en persistencia/errores/trazas.
"""

from __future__ import annotations

import os
import tempfile
import uuid

from .redaccion import NeuralMaskError, error_seguro, log_neuralmask

TIPOS_DERIVADA = ("redactada", "miniatura")
LADO_MAX_RECORTE = 640
MAX_REINTENTOS = 3


def _ref(ref_ejecucion: str = "") -> str:
    return ref_ejecucion or str(uuid.uuid4())


def obtener_para_vlm(evidencia: dict, ref_ejecucion: str = ""):
    """Type-guard: solo derivadas llegan al VLM.

    evidencia: {id, tipo, ...}. Retorna la misma evidencia si es derivada;
    si es original (o tipo desconocido) lanza TypeError + registra error
    seguro. Nunca retorna el original ni un sustituto.
    """
    ref = _ref(ref_ejecucion)
    tipo = (evidencia or {}).get("tipo")
    if tipo not in TIPOS_DERIVADA:
        log_neuralmask("handoff", ref, "vlm_bloqueado tipo_no_derivada")
        raise TypeError(
            "handoff_vlm_solo_derivada ref=%s codigo=%s"
            % (ref, "SALIDA_INVALIDA")
        )
    log_neuralmask("handoff", ref, "vlm_derivada_ok")
    return evidencia


class RecorteEfimero:
    """Recorte temporal de la zona objetivo en tmpfs con borrado garantizado.

    Uso:
        with RecorteEfimero(rgb_zona, ancho, alto) as ruta:
            ... usar ruta (solo lectura del consumidor) ...
        # al salir: wipe + unlink; no queda archivo ni log del contenido.
    """

    def __init__(self, rgb: bytes, ancho: int, alto: int, ref_ejecucion: str = ""):
        if ancho <= 0 or alto <= 0 or max(ancho, alto) > LADO_MAX_RECORTE:
            raise NeuralMaskError("SALIDA_INVALIDA", False, _ref(ref_ejecucion))
        if len(rgb) != ancho * alto * 3:
            raise NeuralMaskError("SALIDA_INVALIDA", False, _ref(ref_ejecucion))
        self._rgb = bytes(rgb)
        self.ancho = ancho
        self.alto = alto
        self.ref = _ref(ref_ejecucion)
        self._ruta: str | None = None

    def __enter__(self) -> str:
        fd, ruta = tempfile.mkstemp(prefix="nm_zona_", suffix=".bin")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(self._rgb)
        except Exception:
            try:
                os.unlink(ruta)
            except OSError:
                pass
            raise NeuralMaskError("RECURSOS_AGOTADOS", True, self.ref)
        self._ruta = ruta
        # Nunca se loguea el contenido ni la ruta exacta con datos.
        log_neuralmask("handoff", self.ref, "zona_efimera_creada")
        return ruta

    def __exit__(self, *args) -> bool:
        ruta, self._ruta = self._ruta, None
        if ruta:
            try:
                tam = os.path.getsize(ruta)
                with open(ruta, "r+b") as f:
                    f.write(b"\x00" * tam)
                    f.flush()
            except OSError:
                pass
            try:
                os.unlink(ruta)
            except OSError:
                pass
            log_neuralmask("handoff", self.ref, "zona_efimera_borrada")
        self._rgb = b""
        return False


def obtener_para_ocr(evidencia: dict, zona=None, ref_ejecucion: str = ""):
    """OCR sobre derivada o recorte efimero de la zona objetivo.

    - Si evidencia es derivada: se retorna tal cual (camino preferido).
    - Si zona=(rgb, ancho, alto) se entrega un RecorteEfimero (context manager).
    - El original completo nunca se acepta ni se persiste como salida extra.
    """
    ref = _ref(ref_ejecucion)
    tipo = (evidencia or {}).get("tipo")
    if tipo in TIPOS_DERIVADA:
        log_neuralmask("handoff", ref, "ocr_derivada_ok")
        return evidencia
    if zona is not None:
        rgb, ancho, alto = zona
        log_neuralmask("handoff", ref, "ocr_zona_efimera_ok")
        return RecorteEfimero(bytes(rgb), int(ancho), int(alto), ref)
    log_neuralmask("handoff", ref, "ocr_bloqueado tipo_no_derivada")
    raise TypeError("handoff_ocr_solo_derivada ref=%s" % ref)


def proximo_reintento(read_ct: int, max_intentos: int = MAX_REINTENTOS):
    """Backoff acotado: delay en segundos o None si se agoto (archivar).

    El worker real ejecuta pgmq.send(delay) con este valor; con None archiva
    el mensaje y marca analisis fallido + reporte en error_analisis.
    """
    if read_ct < 0:
        read_ct = 0
    if read_ct >= max_intentos:
        return None
    return 60 * (2 ** read_ct)


def encolar_reintento(
    cola_send,
    cola: str,
    payload: dict,
    read_ct: int,
    max_intentos: int = MAX_REINTENTOS,
    ref_ejecucion: str = "",
):
    """Reintento acotado con puerto inyectable a pgmq.send (sin duplicar infra).

    cola_send(cola, payload, delay_segundos) -> msg_id: el worker real lo
      inyecta con su conexion Postgres (pgmq.send sobre la cola de analisis);
      en tests se inyecta un fake observable. El payload nunca lleva PII
      (solo ids, codigo seguro y ref_ejecucion).
    Retorna {"accion": "reintentar", "delay": s, "msg_id": id} o
    {"accion": "archivar", **destino_archivo_agotado()} al agotar read_ct.
    """
    ref = _ref(ref_ejecucion)
    delay = proximo_reintento(read_ct, max_intentos)
    if delay is None:
        log_neuralmask("handoff", ref, "reintentos_agotados_archivar")
        return {"accion": "archivar", "ref_ejecucion": ref, **destino_archivo_agotado()}
    if cola_send is None:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    msg_id = cola_send(cola, dict(payload or {}), delay)
    log_neuralmask("handoff", ref, "reintento_encolado")
    return {"accion": "reintentar", "delay": delay, "msg_id": msg_id,
            "ref_ejecucion": ref}


def resolver_fallo(exc: Exception, read_ct: int, ref_ejecucion: str = "") -> dict:
    """Convierte un fallo en decision segura: envelope + reintento o archivo.

    Nunca incluye PII (usa envelope_desde_excepcion) y nunca propone el
    original como alternativa (fail-closed, sin fallback).
    """
    ref = _ref(ref_ejecucion)
    envelope = envelope_desde_excepcion(exc, ref)
    delay = proximo_reintento(read_ct)
    if delay is None:
        return {"envelope": envelope, "accion": "archivar",
                "ref_ejecucion": ref, **destino_archivo_agotado()}
    return {"envelope": envelope, "accion": "reintentar", "delay": delay,
            "ref_ejecucion": ref}


def destino_archivo_agotado() -> dict:
    """Destino cuando se agotan los reintentos (sin PII)."""
    return {"analisis_estado": "fallido", "reporte_estado": "error_analisis"}


def envelope_desde_excepcion(exc: Exception, ref_ejecucion: str = "") -> dict:
    """Convierte cualquier fallo en envelope seguro (sin PII/binarios)."""
    if isinstance(exc, NeuralMaskError):
        return exc.envelope()
    if isinstance(exc, TypeError):
        return error_seguro("SALIDA_INVALIDA", False, _ref(ref_ejecucion))
    return error_seguro("SALIDA_INVALIDA", False, _ref(ref_ejecucion))
