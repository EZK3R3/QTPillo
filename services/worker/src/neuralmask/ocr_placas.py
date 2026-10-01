"""NeuralMask OCR placas: crop ampliado desde derivada + Cloud autorizado.

Contrato (CA-neuralmask-ocr-placas-redaccion):
- La ubicacion objetivo (bbox 0..1 del usuario) es la unica fuente normativa.
- El crop se extrae SIEMPRE desde la derivada protegida verificada, nunca
  desde el original ni como derivada completa. Es efimero via RecorteEfimero
  (wipe+unlink en exito y en error).
- Plate Recognizer Cloud es el unico proveedor autorizado, solo via
  transport_cloud_default (allowlist: unico uso autorizado de urllib/URL
  Cloud (audit #5303)). La URL/token viven solo en env, nunca hardcodeados
  ni en logs/tests. Cualquier otro proveedor/SDK sigue prohibido.
- Lectura inequivoca (>= umbral, unico candidato) con confianza informada
  del proveedor (nunca probabilidad calibrada); formato proveedor sin
  normalizar dominio. Vacia/multiple/baja -> NeuralMaskError sin texto.
- Consumidor OCR opt-in post-preparada (procesar_ocr_objetivo): fallo OCR
  aislado, nunca tumba redaccion/VLM/backoffice, nunca fallback al original.
- Higiene: nunca se persiste crop/payload/texto en NeuralMask; el texto
  solo vive en ocr_entrega en memoria. Logs/errores/estados sin PII.
  (Higiene: nunca se escribe texto_en_imagen ni recortes fuera de efimero;
  exclusion deliberada de otros proveedores.)

Env:
- NEURALMASK_OCR_MARGEN_REL (default 0.50, version OCR_MARGEN_VERSION=v1).
- NEURALMASK_OCR_CONFIANZA_MIN (default 0.80).
- NEURALMASK_PLATE_RECOGNIZER_URL / NEURALMASK_PLATE_RECOGNIZER_TOKEN
  (vacios por defecto; solo despliegue).
- NEURALMASK_PLATE_RECOGNIZER_TIMEOUT_MS (default 10000).
"""

from __future__ import annotations

import os
import socket
import uuid
from urllib.parse import urlparse

from .imagen_segura import decodificar_rgb

from .handoff import (
    LADO_MAX_RECORTE,
    MAX_REINTENTOS,
    RecorteEfimero,
    encolar_reintento,
    inicializar_entregas,
)

# Import real sin ciclo: redaccion no importa ocr_placas.
from .redaccion import (
    NeuralMaskError,
    _bbox_valida,
    codificar_fixture,
    decodificar_fixture,
    log_neuralmask,
)

# Re-export para consumidores que resuelven via ocr_placas.
from .handoff import (  # noqa: E402,F401
    destino_archivo_agotado,
    envelope_desde_excepcion,
    proximo_reintento,
    registrar_entrega,
    registrar_fallo_consumidor,
    resolver_fallo,
)

OCR_MARGEN_REL = 0.50
OCR_MARGEN_VERSION = "v1"
OCR_CONFIANZA_MIN = 0.80
OCR_TIMEOUT_MS = 10000
CONSUMIDOR_OCR = "ocr"
COLA_OCR = "ocr"


def leer_margen_rel() -> float:
    """Margen por lado desde env; invalido -> default (fail-closed a default)."""
    try:
        valor = float(os.environ.get("NEURALMASK_OCR_MARGEN_REL", "") or OCR_MARGEN_REL)
    except (TypeError, ValueError):
        return OCR_MARGEN_REL
    if not (valor > 0):
        return OCR_MARGEN_REL
    return valor


def leer_confianza_min() -> float:
    """Umbral 0..1 desde env; invalido -> default conservador."""
    try:
        valor = float(os.environ.get("NEURALMASK_OCR_CONFIANZA_MIN", "") or OCR_CONFIANZA_MIN)
    except (TypeError, ValueError):
        return OCR_CONFIANZA_MIN
    if not (0 < valor <= 1):
        return OCR_CONFIANZA_MIN
    return valor


def leer_timeout_ms() -> int:
    """Timeout ms desde env; invalido -> default."""
    try:
        valor = int(os.environ.get("NEURALMASK_PLATE_RECOGNIZER_TIMEOUT_MS", "") or OCR_TIMEOUT_MS)
    except (TypeError, ValueError):
        return OCR_TIMEOUT_MS
    if valor <= 0:
        return OCR_TIMEOUT_MS
    return valor


def config_ocr_default() -> dict:
    """Config operativa sin sensibles (URL/token nunca aqui).

    Prod usa consumidor_ocr_cloud_default() para el wiring opt-in
    (ver procesar_imagen post-preparada, sin nueva etapa).
    """
    return {
        "margen_rel": leer_margen_rel(),
        "margen_version": OCR_MARGEN_VERSION,
        "confianza_min": leer_confianza_min(),
        "timeout_ms": leer_timeout_ms(),
    }


def _adjuntar_diagnostico(exc: NeuralMaskError, etapa: str, http_status=None) -> NeuralMaskError:
    """Adjunta etapa/http_status sin eco de sensibles (solo diagnostico)."""
    try:
        exc.etapa = etapa  # type: ignore[attr-defined]
        exc.http_status = http_status  # type: ignore[attr-defined]
    except Exception:
        pass
    return exc


#: Hosts a los que puede viajar `NEURALMASK_PLATE_RECOGNIZER_TOKEN` junto con el
#: recorte de la placa: la API Cloud de Plate Recognizer. Cualquier otro host
#: (aunque sea HTTPS) apaga la lectura sin abrir red.
HOSTS_APROBADOS_PLATE_RECOGNIZER = frozenset({"api.platerecognizer.com"})


def endpoint_cloud_aprobado(url: str) -> bool:
    """HTTPS, sin credenciales ni puerto, y host en ``HOSTS_APROBADOS_PLATE_RECOGNIZER``."""
    texto = (url or "").strip()
    try:
        partes = urlparse(texto)
        puerto = partes.port
    except Exception:
        return False
    return (
        partes.scheme == "https"
        and (partes.hostname or "").lower() in HOSTS_APROBADOS_PLATE_RECOGNIZER
        and partes.username is None
        and partes.password is None
        and puerto is None
    )


def _validar_endpoint_cloud(url: str) -> str:
    """Valida endpoint Cloud: https + host en la allowlist, sin eco del valor."""
    from .redaccion import NeuralMaskError as _Err

    ref = str(uuid.uuid4())
    texto = (url or "").strip()
    if not endpoint_cloud_aprobado(texto):
        raise _adjuntar_diagnostico(_Err("SALIDA_INVALIDA", False, ref), "configuracion", None)
    return texto


def codificar_crop_jpeg(rgb: bytes, ancho: int, alto: int) -> bytes:
    """Codifica RGB crudo post-boundary a JPEG (quality 92, paridad redactar).

    Entra SOLO con raw leido desde RecorteEfimero; nunca acepta JPEG previo
    ni persiste. Sin PIL -> SALIDA_INVALIDA False etapa codificacion_crop.
    """
    from .redaccion import NeuralMaskError as _Err

    ref = str(uuid.uuid4())
    if not (isinstance(ancho, int) and isinstance(alto, int) and ancho > 0 and alto > 0):
        raise _adjuntar_diagnostico(_Err("SALIDA_INVALIDA", False, ref), "codificacion_crop", None)
    if max(ancho, alto) > LADO_MAX_RECORTE:
        raise _adjuntar_diagnostico(_Err("SALIDA_INVALIDA", False, ref), "codificacion_crop", None)
    if not isinstance(rgb, (bytes, bytearray)) or len(rgb) != ancho * alto * 3:
        raise _adjuntar_diagnostico(_Err("SALIDA_INVALIDA", False, ref), "codificacion_crop", None)
    try:
        from PIL import Image  # type: ignore
    except Exception as exc:
        raise _adjuntar_diagnostico(
            _Err("SALIDA_INVALIDA", False, ref), "codificacion_crop", None
        ) from exc
    try:
        import io

        img = Image.frombytes("RGB", (ancho, alto), bytes(rgb))
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=92)
        return buf.getvalue()
    except Exception as exc:
        raise _adjuntar_diagnostico(
            _Err("SALIDA_INVALIDA", False, ref), "codificacion_crop", None
        ) from exc


def es_fallo_permanente(exc: Exception, http_status=None, etapa=None) -> bool:
    """True si el fallo archiva inmediato sin reintento (401 incluido).

    Permanente: reintentable is False, o etapa config/codificacion, o
    http in (400,401,403,404,422). Temporal: 429/5xx/timeout/URLError/
    respuesta vacia (TIMEOUT True sin etapa permanente).
    """
    hs = http_status if http_status is not None else getattr(exc, "http_status", None)
    ep = etapa if etapa is not None else getattr(exc, "etapa", None)
    if ep in ("configuracion", "codificacion_crop"):
        return True
    if hs in (400, 401, 403, 404, 422):
        return True
    if isinstance(exc, NeuralMaskError) and exc.reintentable is False:
        return True
    return False


def _mapear_http_a_error(codigo, ref: str) -> NeuralMaskError:
    """Mapea codigo HTTP a NeuralMaskError con diagnostico transporte_cloud."""
    try:
        codigo_int = int(codigo) if codigo is not None else None
    except (TypeError, ValueError):
        codigo_int = None
    if codigo_int in (429, 500, 502, 503, 504):
        return _adjuntar_diagnostico(
            NeuralMaskError("TIMEOUT", True, ref), "transporte_cloud", codigo_int
        )
    return _adjuntar_diagnostico(
        NeuralMaskError("SALIDA_INVALIDA", False, ref), "transporte_cloud", codigo_int
    )


def ampliar_bbox_con_margen(bbox_norm, ancho: int, alto: int, margen_rel=None, aplicar_tope: bool = True):
    """Amplia bbox 0..1 con margen por lado y retorna (x0,y0,x1,y1) en px.

    Margen por lado: mw=margen*w, mh=margen*h. Clamp a bordes, contencion
    integra de la placa y estrictamente menor que la imagen completa
    (invalida/cubre-toda -> SALIDA_INVALIDA). Con aplicar_tope=True (default,
    contrato historico) rechaza si max > LADO_MAX_RECORTE; con
    aplicar_tope=False el tope de tamano queda a cargo del consumidor OCR
    (downscale en extraer_crop_desde_derivada), sin rechazar la bbox por
    tamano.
    """
    ref = str(uuid.uuid4())
    if not _bbox_valida(bbox_norm):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if margen_rel is None:
        margen_rel = leer_margen_rel()
    try:
        margen_rel = float(margen_rel)
    except (TypeError, ValueError):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not (margen_rel > 0):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not (isinstance(ancho, int) and isinstance(alto, int) and ancho > 0 and alto > 0):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    x, y, w, h = (float(v) for v in bbox_norm)
    mw = margen_rel * w
    mh = margen_rel * h
    x0 = int((x - mw) * ancho)
    y0 = int((y - mh) * alto)
    x1 = int((x + w + mw) * ancho)
    y1 = int((y + h + mh) * alto)
    # Clamp a bordes.
    x0 = max(0, min(ancho - 1, x0))
    y0 = max(0, min(alto - 1, y0))
    x1 = max(x0 + 1, min(ancho, x1))
    y1 = max(y0 + 1, min(alto, y1))
    # Contencion integra de la placa original.
    px0 = max(0, min(ancho - 1, int(x * ancho)))
    py0 = max(0, min(alto - 1, int(y * alto)))
    px1 = max(px0 + 1, min(ancho, int((x + w) * ancho)))
    py1 = max(py0 + 1, min(alto, int((y + h) * alto)))
    if not (x0 <= px0 and y0 <= py0 and px1 <= x1 and py1 <= y1):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    # Estrictamente menor que la imagen completa.
    if (x1 - x0) * (y1 - y0) >= ancho * alto:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if x0 == 0 and y0 == 0 and x1 == ancho and y1 == alto:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if aplicar_tope and max(x1 - x0, y1 - y0) > LADO_MAX_RECORTE:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return (x0, y0, x1, y1)


def _reducir_crop_al_tope(rgb: bytes, ancho: int, alto: int, ref: str):
    """Downscale PIL LANCZOS preservando aspecto a max == LADO_MAX_RECORTE.

    Fail-closed: sin PIL o fallo de decodificacion -> SALIDA_INVALIDA (mismo
    criterio que codificar_crop_jpeg). Nunca rechaza el crop por tamano: el
    resultado siempre cabe en el invariante de RecorteEfimero/codificar.
    """
    try:
        from PIL import Image  # type: ignore
    except Exception as exc:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref) from exc
    if ancho >= alto:
        nw = LADO_MAX_RECORTE
        nh = max(1, int(round(alto * LADO_MAX_RECORTE / ancho)))
    else:
        nh = LADO_MAX_RECORTE
        nw = max(1, int(round(ancho * LADO_MAX_RECORTE / alto)))
    try:
        img = Image.frombytes("RGB", (ancho, alto), rgb)
        img = img.resize((nw, nh), Image.LANCZOS)
        ajustado = img.tobytes()
    except Exception as exc:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref) from exc
    if len(ajustado) != nw * nh * 3:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    return ajustado, nw, nh


def _decodificar_derivada(derivada_bytes: bytes):
    """Decodifica la derivada (PIL jpeg/webp o fixture crudo)."""
    ref = str(uuid.uuid4())
    if not derivada_bytes:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    try:
        from PIL import Image  # type: ignore
    except Exception:
        Image = None  # type: ignore
    if Image is not None:
        import io

        try:
            # Solo JPEG/PNG/WebP dentro del techo de píxeles del worker.
            img = decodificar_rgb(derivada_bytes)
        except Exception:
            # Fallback a fixture si el bytes es formato crudo.
            try:
                return decodificar_fixture(derivada_bytes)
            except NeuralMaskError:
                raise NeuralMaskError("HUELLA_INVALIDA", False, ref)
        ancho, alto = img.size
        return ancho, alto, img.tobytes()
    return decodificar_fixture(derivada_bytes)


def extraer_crop_desde_derivada(derivada_bytes: bytes, bbox_norm, margen_rel=None, ref_ejecucion: str = ""):
    """Extrae (rgb_crop, w_crop, h_crop) desde la derivada verificada.

    Nunca desde el original: el llamante pasa bytes de la derivada ya
    reconciliada; esta funcion no recibe original_bytes ni acepta la
    derivada completa (estrictamente menor). El crop vive solo en memoria
    para RecorteEfimero; nunca se persiste. Si el crop ampliado excede
    LADO_MAX_RECORTE se reduce por downscale (nunca se rechaza por tamano).
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    if not isinstance(bbox_norm, (list, tuple)) or not _bbox_valida(bbox_norm):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if margen_rel is None:
        margen_rel = leer_margen_rel()
    ancho, alto, rgb = _decodificar_derivada(derivada_bytes)
    if len(rgb) != ancho * alto * 3:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    x0, y0, x1, y1 = ampliar_bbox_con_margen(
        bbox_norm, ancho, alto, margen_rel, aplicar_tope=False
    )
    w_crop, h_crop = x1 - x0, y1 - y0
    out = bytearray(w_crop * h_crop * 3)
    for yy in range(h_crop):
        src = ((y0 + yy) * ancho + x0) * 3
        dst = yy * w_crop * 3
        out[dst:dst + w_crop * 3] = rgb[src:src + w_crop * 3]
    if max(w_crop, h_crop) > LADO_MAX_RECORTE:
        rgb_crop, w_crop, h_crop = _reducir_crop_al_tope(bytes(out), w_crop, h_crop, ref)
    else:
        rgb_crop = bytes(out)
    log_neuralmask("ocr_placas", ref, "crop_ampliado_ok")
    return (rgb_crop, w_crop, h_crop)


def normalizar_score(score) -> float:
    """Normaliza score proveedor a 0..1 (0..1 directo, 0..100 /100)."""
    ref = str(uuid.uuid4())
    try:
        valor = float(score)
    except (TypeError, ValueError):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if 0 <= valor <= 1:
        return valor
    if 1 < valor <= 100:
        return valor / 100.0
    raise NeuralMaskError("SALIDA_INVALIDA", False, ref)


def _con_motivo(exc: NeuralMaskError, motivo: str) -> NeuralMaskError:
    """Adjunta el motivo de diagnóstico del proveedor sin alterar código/envelope.

    Solo diagnóstico: no cambia el tipo, el código, la reintentabilidad ni la
    referencia de la excepción. Nunca porta placa, bbox, bytes ni credenciales.
    """
    try:
        exc.motivo_proveedor = motivo
    except Exception:  # noqa: BLE001 — un atributo no seteable no tumba el flujo
        pass
    return exc


def interpretar_respuesta_cloud(payload: dict, umbral: float, ref_ejecucion: str = "") -> dict:
    """Interpreta respuesta Cloud: unico candidato >= umbral.

    Retorna {texto, confianza_informada, ref_ejecucion} donde la confianza
    es informada por el proveedor, nunca probabilidad calibrada; el texto
    conserva el formato del proveedor sin normalizar dominio. Vacia /
    multiple / bajo umbral -> NeuralMaskError sin texto.
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    try:
        umbral = float(umbral)
    except (TypeError, ValueError):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    resultados = (payload or {}).get("results") if isinstance(payload, dict) else None
    if not isinstance(resultados, list) or len(resultados) == 0:
        raise _con_motivo(
            NeuralMaskError("TIMEOUT", True, ref), "proveedor_sin_candidato",
        )
    if len(resultados) > 1:
        raise _con_motivo(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "proveedor_multi_candidato",
        )
    unico = resultados[0]
    if not isinstance(unico, dict) or not unico.get("plate"):
        raise _con_motivo(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "proveedor_sin_candidato",
        )
    score = normalizar_score(unico.get("score"))
    if score < umbral:
        raise _con_motivo(
            NeuralMaskError("SALIDA_INVALIDA", False, ref),
            "proveedor_confianza_insuficiente",
        )
    return {
        "texto": str(unico.get("plate")),
        "confianza_informada": score,
        "ref_ejecucion": ref,
    }


def leer_placa_objetivo(crop_bytes: bytes, transport, timeout_ms=None, umbral=None, ref_ejecucion: str = "") -> dict:
    """Lee el crop via transport inyectable; nunca original/completa.

    transport(crop_bytes, timeout_ms)->dict (fake en tests, Cloud en prod).
    HTTPError se mapea primero (hereda OSError): 429/5xx/timeout -> TIMEOUT
    reintentable; 400/401/403/404/422/otro -> SALIDA_INVALIDA permanente.
    Timeouts/URLError/OSError -> TIMEOUT. Generica -> SALIDA_INVALIDA
    sin eco. Nunca persiste ni incluye el crop en excepcion/log.
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    if not crop_bytes:
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "transporte_cloud", None
        )
    if not callable(transport):
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "transporte_cloud", None
        )
    if timeout_ms is None:
        timeout_ms = leer_timeout_ms()
    if umbral is None:
        umbral = leer_confianza_min()
    try:
        payload = transport(bytes(crop_bytes), int(timeout_ms))
    except NeuralMaskError:
        raise
    except Exception as exc:
        # HTTPError primero: hereda de URLError/OSError.
        try:
            from urllib.error import HTTPError
        except Exception:
            HTTPError = None  # type: ignore
        if HTTPError is not None and isinstance(exc, HTTPError):
            raise _mapear_http_a_error(getattr(exc, "code", None), ref) from exc
        try:
            from urllib.error import URLError
        except Exception:
            URLError = None  # type: ignore
        if isinstance(exc, (TimeoutError, OSError, socket.timeout)) or (
            URLError is not None and isinstance(exc, URLError)
        ):
            raise _adjuntar_diagnostico(
                NeuralMaskError("TIMEOUT", True, ref), "transporte_cloud", None
            ) from exc
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "transporte_cloud", None
        ) from exc
    try:
        return interpretar_respuesta_cloud(payload, umbral, ref)
    except NeuralMaskError as exc:
        if getattr(exc, "etapa", None) is None:
            _adjuntar_diagnostico(exc, "interpretacion_respuesta", getattr(exc, "http_status", None))
        raise


def _abrir_sin_redirecciones(peticion, timeout=None):
    """POST al proveedor sin seguir redirecciones (allowlist: urllib solo en este modulo).

    urllib reenvia la cabecera `Authorization` al destino de una redireccion: el
    token saldria del host aprobado. Una redireccion es un HTTPError (30x) que el
    transporte mapea a SALIDA_INVALIDA permanente.
    """
    import urllib.error
    import urllib.request  # allowlist: unico uso autorizado de urllib/URL Cloud (audit #5303)

    class _SinRedirecciones(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            raise urllib.error.HTTPError(req.full_url, code, "redireccion_no_permitida", headers, fp)

    return urllib.request.build_opener(_SinRedirecciones).open(peticion, timeout=timeout)


def transport_cloud_default(crop_bytes: bytes, timeout_ms=None) -> dict:
    """Transporte Cloud autorizado (allowlist: unico uso autorizado de urllib/URL Cloud (audit #5303)).

    Lee URL/token SOLO de NEURALMASK_PLATE_RECOGNIZER_URL/TOKEN (nunca
    literal en codigo); POST multipart del JPEG post-boundary a Plate
    Recognizer Cloud (campo upload, filename crop.jpg, image/jpeg).
    Endpoint exige https:// + host; token non-empty. Invalido/vacio ->
    SALIDA_INVALIDA permanente etapa configuracion, sin request ni eco.
    HTTPError primero: 429/500/502/503/504 -> TIMEOUT temporal;
    400/401/403/404/422/otro -> SALIDA_INVALIDA permanente. JSON no-dict ->
    SALIDA_INVALIDA permanente transporte_cloud. Solo prod, nunca tests.
    """
    import urllib.request  # allowlist: unico uso autorizado de urllib/URL Cloud (audit #5303)

    ref = str(uuid.uuid4())
    url = os.environ.get("NEURALMASK_PLATE_RECOGNIZER_URL", "") or ""
    token = os.environ.get("NEURALMASK_PLATE_RECOGNIZER_TOKEN", "") or ""
    try:
        url_ok = _validar_endpoint_cloud(url)
    except NeuralMaskError:
        raise
    except Exception as exc:
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "configuracion", None
        ) from exc
    if not token.strip():
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "configuracion", None
        )
    if not crop_bytes:
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "transporte_cloud", None
        )
    if timeout_ms is None:
        timeout_ms = leer_timeout_ms()
    limite = int(timeout_ms) / 1000.0
    # allowlist: unico uso autorizado de urllib/URL Cloud (audit #5303)
    frontera = "nmfrontera%s" % uuid.uuid4().hex
    cuerpo = (
        ("--" + frontera + "\r\n").encode()
        + b'Content-Disposition: form-data; name="upload"; filename="crop.jpg"\r\n'
        + b"Content-Type: image/jpeg\r\n\r\n"
        + bytes(crop_bytes)
        + ("\r\n--" + frontera + "--\r\n").encode()
    )
    # allowlist: unico uso autorizado de urllib/URL Cloud (audit #5303)
    peticion = urllib.request.Request(
        url_ok,
        data=cuerpo,
        headers={
            "Authorization": "Token " + token.strip(),
            "Content-Type": "multipart/form-data; boundary=" + frontera,
        },
        method="POST",
    )
    try:
        # allowlist: unico uso autorizado de urllib/URL Cloud (audit #5303)
        with _abrir_sin_redirecciones(peticion, timeout=limite) as respuesta:
            import json

            datos = json.loads(respuesta.read().decode("utf-8", "replace"))
    except NeuralMaskError:
        raise
    except Exception as exc:
        try:
            from urllib.error import HTTPError
        except Exception:
            HTTPError = None  # type: ignore
        if HTTPError is not None and isinstance(exc, HTTPError):
            raise _mapear_http_a_error(getattr(exc, "code", None), ref) from exc
        try:
            from urllib.error import URLError
        except Exception:
            URLError = None  # type: ignore
        if isinstance(exc, (TimeoutError, OSError, socket.timeout)) or (
            URLError is not None and isinstance(exc, URLError)
        ):
            raise _adjuntar_diagnostico(
                NeuralMaskError("TIMEOUT", True, ref), "transporte_cloud", None
            ) from exc
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "transporte_cloud", None
        ) from exc
    if not isinstance(datos, dict):
        raise _adjuntar_diagnostico(
            NeuralMaskError("SALIDA_INVALIDA", False, ref), "transporte_cloud", None
        )
    return datos


def resolver_fallo_ocr(exc: Exception, read_ct: int, ref_ejecucion: str = "") -> dict:
    """Delega el fallo OCR en handoff.resolver_fallo (aislado)."""
    return resolver_fallo(exc, read_ct, ref_ejecucion or str(uuid.uuid4()))


def encolar_reintento_ocr(cola_send, ids, codigo: str, read_ct: int, ref_ejecucion: str = "") -> dict:
    """Delega el reintento OCR en handoff.encolar_reintento (cola ocr)."""
    return encolar_reintento(
        cola_send, COLA_OCR, ids, codigo, read_ct, MAX_REINTENTOS,
        ref_ejecucion or str(uuid.uuid4()),
    )


def consumidor_ocr_cloud_default(cola_send, ids, read_ct: int = 0, umbral=None, timeout_ms=None) -> dict:
    """Helper prod para wiring opt-in post-preparada (sin nueva etapa).

    Retorna dict ocr_consumidor para procesar_imagen/procesar_lote con
    transport_cloud_default (JPEG post-boundary), defaults 0.80/10000.
    None = cero Cloud (el llamante omite ocr_consumidor). Cola None ok
    salvo temporal que reintente (falla cerrado al encolar).
    """
    if umbral is None:
        umbral = leer_confianza_min()
    if timeout_ms is None:
        timeout_ms = leer_timeout_ms()
    try:
        read_ct_int = int(read_ct)
    except (TypeError, ValueError):
        read_ct_int = 0
    if read_ct_int < 0:
        read_ct_int = 0
    return {
        "transport": transport_cloud_default,
        "umbral": umbral,
        "timeout_ms": timeout_ms,
        "cola_send": cola_send,
        "ids": ids,
        "read_ct": read_ct_int,
    }


def procesar_ocr_objetivo(
    derivada_bytes: bytes,
    placa_objetivo_bbox,
    transport,
    umbral=None,
    timeout_ms=None,
    cola_send=None,
    ids=None,
    read_ct: int = 0,
    ref_ejecucion: str = "",
):
    """Orquestador OCR opt-in post-preparada (puro salvo transports).

    Pasos: (a) entregas iniciales; (b) crop desde derivada (bbox
    invalida/cubre-toda -> SALIDA_INVALIDA + fallo ocr, sin Cloud);
    (c) with RecorteEfimero RGB crudo + lectura post-boundary:
    leer raw, verificar len, codificar_crop_jpeg(raw) y
    leer_placa_objetivo(jpeg, transport) (JPEG nunca entra al efimero);
    (d) exito -> entrega ocr + ocr_entrega entregada (texto solo en
    ocr_entrega); (e) error -> permanente archiva inmediato sin cola
    (400/401/403/404/422/otro/JSON-no-dict/config/codec/multiple/baja,
    via registrar_fallo_consumidor MAX_REINTENTOS) o temporal reintenta
    finito (429/5xx/timeout/vacia via resolver_fallo_ocr + encolar).
    Diagnostico {codigo,etapa,ref,timeout_ms,intento,http_status} en
    ocr_entrega + log_neuralmask, sin sensibles. Prod usa
    consumidor_ocr_cloud_default() para el wiring. Nunca fallback ni
    mutacion VLM/backoffice.
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    if umbral is None:
        umbral = leer_confianza_min()
    if timeout_ms is None:
        timeout_ms = leer_timeout_ms()
    estados = inicializar_entregas(ref)
    if not isinstance(placa_objetivo_bbox, (list, tuple)) or not _bbox_valida(placa_objetivo_bbox):
        # Bbox ausente/inválida: fallo OCR aislado (SALIDA_INVALIDA), sin Cloud,
        # sin propagar TypeError al pipeline/lote; redacción/VLM/backoffice intactos.
        exc_ubicacion = NeuralMaskError("SALIDA_INVALIDA", False, ref)
        resultado = registrar_fallo_consumidor(estados, CONSUMIDOR_OCR, exc_ubicacion, read_ct, ref)
        log_neuralmask("ocr_placas", ref, "crop_bloqueado")
        return {
            "ocr_entrega": {
                "estado": resultado["estados"]["ocr"]["estado"],
                "envelope": resultado["envelope"],
                "accion": resultado["accion"],
                **({"delay": resultado["delay"]} if "delay" in resultado else {}),
                "ref_ejecucion": ref,
                "motivo": "bbox_no_utilizable",
            },
            "estados": resultado["estados"],
            "envelope": resultado["envelope"],
            "accion": resultado["accion"],
            **({"delay": resultado["delay"]} if "delay" in resultado else {}),
        }
    if not callable(transport):
        raise TypeError("ocr_transport_invalido ref=%s codigo=%s" % (ref, "SALIDA_INVALIDA"))
    try:
        rgb_crop, w_crop, h_crop = extraer_crop_desde_derivada(
            derivada_bytes, placa_objetivo_bbox, leer_margen_rel(), ref
        )
    except NeuralMaskError as exc:
        resultado = registrar_fallo_consumidor(estados, CONSUMIDOR_OCR, exc, read_ct, ref)
        log_neuralmask("ocr_placas", ref, "crop_bloqueado")
        return {
            "ocr_entrega": {
                "estado": resultado["estados"]["ocr"]["estado"],
                "envelope": resultado["envelope"],
                "accion": resultado["accion"],
                **({"delay": resultado["delay"]} if "delay" in resultado else {}),
                "ref_ejecucion": ref,
                "motivo": "bbox_no_utilizable",
            },
            "estados": resultado["estados"],
            "envelope": resultado["envelope"],
            "accion": resultado["accion"],
            **({"delay": resultado["delay"]} if "delay" in resultado else {}),
        }
    try:
        with RecorteEfimero(rgb_crop, w_crop, h_crop, ref) as ruta:
            with open(ruta, "rb") as f:
                raw = f.read()
            if len(raw) != w_crop * h_crop * 3:
                raise _adjuntar_diagnostico(
                    NeuralMaskError("SALIDA_INVALIDA", False, ref),
                    "codificacion_crop",
                    None,
                )
            jpeg = codificar_crop_jpeg(raw, w_crop, h_crop)
            lectura = leer_placa_objetivo(jpeg, transport, timeout_ms, umbral, ref)
    except NeuralMaskError as exc:
        http_status = getattr(exc, "http_status", None)
        etapa = getattr(exc, "etapa", None) or "transporte_cloud"
        codigo = exc.codigo
        intento_orig = int(read_ct) if isinstance(read_ct, int) else 0
        if es_fallo_permanente(exc, http_status, etapa):
            resultado = registrar_fallo_consumidor(
                estados, CONSUMIDOR_OCR, exc, MAX_REINTENTOS, ref
            )
            ocr_entrega = {
                "estado": resultado["estados"]["ocr"]["estado"],
                "envelope": resultado["envelope"],
                "accion": "archivar",
                "ref_ejecucion": ref,
                "codigo": codigo,
                "etapa": etapa,
                "ref": ref,
                "timeout_ms": int(timeout_ms),
                "intento": intento_orig,
                "http_status": http_status,
                "motivo": getattr(exc, "motivo_proveedor", None),
            }
            ocr_entrega.update(destino_archivo_agotado())
            log_neuralmask(
                "ocr_placas",
                ref,
                "agotados_archivar codigo=%s etapa=%s http=%s timeout_ms=%s intento=%s"
                % (codigo, etapa, http_status, int(timeout_ms), intento_orig),
            )
            return {
                "ocr_entrega": ocr_entrega,
                "estados": resultado["estados"],
                "envelope": resultado["envelope"],
                "accion": "archivar",
                "ref_ejecucion": ref,
            }
        decision = resolver_fallo_ocr(exc, read_ct, ref)
        resultado = registrar_fallo_consumidor(estados, CONSUMIDOR_OCR, exc, read_ct, ref)
        ocr_entrega = {
            "estado": resultado["estados"]["ocr"]["estado"],
            "envelope": decision["envelope"],
            "accion": decision["accion"],
            "ref_ejecucion": ref,
            "codigo": codigo,
            "etapa": etapa,
            "ref": ref,
            "timeout_ms": int(timeout_ms),
            "intento": intento_orig,
            "http_status": http_status,
            "motivo": getattr(exc, "motivo_proveedor", None),
        }
        if "delay" in decision:
            ocr_entrega["delay"] = decision["delay"]
        if decision.get("accion") == "archivar":
            ocr_entrega.update(destino_archivo_agotado())
        salida = {
            "ocr_entrega": ocr_entrega,
            "estados": resultado["estados"],
            "envelope": decision["envelope"],
            "accion": decision["accion"],
            "ref_ejecucion": ref,
        }
        if "delay" in decision:
            salida["delay"] = decision["delay"]
        if decision.get("accion") == "reintentar":
            if cola_send is None:
                raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
            if ids is None:
                ids = [str(uuid.uuid4())]
            envio = encolar_reintento_ocr(cola_send, ids, decision["envelope"]["codigo"], read_ct, ref)
            salida["msg_id"] = envio.get("msg_id")
            log_neuralmask(
                "ocr_placas",
                ref,
                "reintento_encolado codigo=%s etapa=%s http=%s timeout_ms=%s intento=%s"
                % (codigo, etapa, http_status, int(timeout_ms), intento_orig),
            )
        else:
            log_neuralmask(
                "ocr_placas",
                ref,
                "agotados_archivar codigo=%s etapa=%s http=%s timeout_ms=%s intento=%s"
                % (codigo, etapa, http_status, int(timeout_ms), intento_orig),
            )
        return salida
    # Exito: solo ocr cambia; texto/confianza solo en ocr_entrega.
    from .handoff import registrar_entrega as _registrar

    _registrar(estados, CONSUMIDOR_OCR, {"id": ref, "tipo": "redactada"}, ref)
    log_neuralmask("ocr_placas", ref, "ocr_lectura_ok")
    return {
        "ocr_entrega": {
            "estado": "entregada",
            "texto": lectura["texto"],
            "confianza_informada": lectura["confianza_informada"],
            "ref_ejecucion": ref,
        },
        "estados": estados,
    }
