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

import copy
import os
import tempfile
import uuid

from .redaccion import CODIGOS_ERROR, NeuralMaskError, error_seguro, log_neuralmask

TIPOS_DERIVADA = ("redactada", "miniatura")
LADO_MAX_RECORTE = 640
MAX_REINTENTOS = 3

# Payload seguro de reintento: esquema exacto {ids, codigo, ref} construido
# internamente por encolar_reintento. No existe API de payload libre ni
# aliases: cualquier dict libre, clave extra o alias se rechaza en el
# boundary antes de tocar el transporte (fail-closed SALIDA_INVALIDA).
ESQUEMA_PAYLOAD_REINTENTO = ("ids", "codigo", "ref")

# Contrato operativo agnostico (CA-neuralmask-integracion-operativa): los
# consumidores y estados del contrato reutilizan el orden y contenido del
# manifiesto (pipeline.CONSUMIDORES_MANIFIESTO); futuros workers mapean su
# vocab propio sobre accion reintentar/archivar sin compartir intentos.
CONSUMIDORES_CONTRATO = ("vlm", "ocr", "backoffice")
ESTADOS_CONSUMIDOR = ("preparada", "entregada", "fallida", "agotada")

# Sello infalsificable (identidad de objeto, nunca serializado): solo
# emitir_capacidad_derivada puede crear una capacidad valida. Un dict libre
# o un objeto fabricado por el llamante nunca porta este sello.
_SELLO_CAPACIDAD = object()


class CapacidadDerivada:
    """Capacidad protegida que autoriza a preparar un crop desde la derivada.

    La emite solo el pipeline tras reconciliar la derivada (ver
    emitir_capacidad_derivada). Porta unicamente {evidencia_id, tipo, ref}:
    nunca bytes, rutas, URLs, bboxes ni contenido. La construccion directa
    falla cerrada: sin el sello interno no hay capacidad valida.
    """

    __slots__ = ("evidencia_id", "tipo", "ref_ejecucion", "_sello")

    def __init__(self, evidencia_id, tipo, ref_ejecucion="", _sello=None):
        if _sello is not _SELLO_CAPACIDAD:
            raise TypeError(
                "capacidad_no_emitida_por_pipeline codigo=SALIDA_INVALIDA"
            )
        if tipo not in TIPOS_DERIVADA:
            raise TypeError(
                "capacidad_solo_derivada codigo=SALIDA_INVALIDA"
            )
        if not _es_evidencia_id_valido(evidencia_id):
            raise TypeError(
                "capacidad_sin_evidencia codigo=SALIDA_INVALIDA"
            )
        self.evidencia_id = evidencia_id
        self.tipo = tipo
        self.ref_ejecucion = ref_ejecucion or str(uuid.uuid4())
        self._sello = _sello


def _es_evidencia_id_valido(evidencia_id) -> bool:
    """Identificador de evidencia presente: str no vacio sin solo-espacios."""
    return (
        isinstance(evidencia_id, str) and evidencia_id.strip() != ""
    )


def _es_uuid_opaco(valor) -> bool:
    """Identificador opaco valido: str no vacio con forma UUID parseable.

    Rechaza PII, URLs, rutas, bytes, ints, dicts y cualquier str que no
    parsee como UUID. Nunca inspecciona contenido mas alla de la forma.
    """
    if not isinstance(valor, str) or valor.strip() == "":
        return False
    try:
        uuid.UUID(valor.strip())
    except (ValueError, AttributeError, TypeError):
        return False
    return True


def _ref_transporte(ref_ejecucion: str = "") -> str:
    """Referencia del transporte: UUID validado o generado.

    Vacio/ausente -> genera UUID4. No vacio -> debe parsear como UUID,
    si no falla cerrado con SALIDA_INVALIDA. Nunca acepta refs libres
    (p. ej. "r-fc") en el boundary del transporte.
    """
    if not ref_ejecucion:
        return str(uuid.uuid4())
    if _es_uuid_opaco(ref_ejecucion):
        return str(ref_ejecucion).strip()
    raise NeuralMaskError("SALIDA_INVALIDA", False, str(uuid.uuid4()))


def _construir_payload_reintento(ids, codigo: str, ref: str) -> dict:
    """Construye internamente el unico mensaje seguro {ids, codigo, ref}.

    Valida: ids lista/tupla no vacia de UUID opacos no vacios; codigo
    miembro exacto de CODIGOS_ERROR; ref UUID validada. Cualquier otro
    valor (PII, URL, ruta, bytes, tipos invalidos, claves extra/aliases,
    IDs vacios) falla cerrado con SALIDA_INVALIDA. Retorna dict nuevo
    con copia de ids: mutar el input del llamante nunca afecta al envio.
    """
    if not isinstance(ids, (list, tuple)) or len(ids) == 0:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not isinstance(codigo, str) or codigo not in CODIGOS_ERROR:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    if not _es_uuid_opaco(ref):
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    ids_seg = []
    for ident in ids:
        if not _es_uuid_opaco(ident):
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        ids_seg.append(str(ident).strip())
    return {"ids": ids_seg, "codigo": codigo, "ref": str(ref).strip()}


def emitir_capacidad_derivada(evidencia: dict, ref_ejecucion: str = ""):
    """Emite la capacidad protegida para una derivada ya reconciliada.

    Solo la llama el pipeline dentro de entregar_protegidas, despues de
    verificar_reconciliacion. Evidencia original, desconocida o ausente
    falla cerrada con TypeError: nunca se emite capacidad sobre el original.
    Sin evidencia_id presente (None/vacio/no-str) falla cerrado: no hay
    capacidad/manifiesto/evento exitoso sin identificador valido.
    """
    ref = _ref(ref_ejecucion)
    tipo = (evidencia or {}).get("tipo")
    if tipo not in TIPOS_DERIVADA:
        log_neuralmask("handoff", ref, "capacidad_bloqueada tipo_no_derivada")
        raise TypeError(
            "handoff_capacidad_solo_derivada ref=%s codigo=%s"
            % (ref, "SALIDA_INVALIDA")
        )
    evidencia_id = (evidencia or {}).get("id")
    if not _es_evidencia_id_valido(evidencia_id):
        log_neuralmask("handoff", ref, "capacidad_bloqueada sin_evidencia_id")
        raise TypeError(
            "handoff_capacidad_sin_evidencia ref=%s codigo=%s"
            % (ref, "SALIDA_INVALIDA")
        )
    log_neuralmask("handoff", ref, "capacidad_derivada_ok")
    return CapacidadDerivada(
        evidencia_id, tipo, ref, _sello=_SELLO_CAPACIDAD
    )


def afirmar_capacidad(capacidad, ref_ejecucion: str = ""):
    """Verifica una capacidad protegida; lo fabricado falla cerrado.

    Un dict libre falla por tipo; un objeto fabricado falla por sello;
    una capacidad con tipo no-derivada falla por contrato. Nunca se
    inspeccionan pixeles ni se acepta el original.
    """
    ref = _ref(ref_ejecucion)
    if (
        not isinstance(capacidad, CapacidadDerivada)
        or getattr(capacidad, "_sello", None) is not _SELLO_CAPACIDAD
        or getattr(capacidad, "tipo", None) not in TIPOS_DERIVADA
        or not _es_evidencia_id_valido(
            getattr(capacidad, "evidencia_id", None))
    ):
        log_neuralmask("handoff", ref, "capacidad_bloqueada tipo_no_derivada")
        raise TypeError(
            "handoff_capacidad_invalida ref=%s codigo=%s"
            % (ref, "SALIDA_INVALIDA")
        )
    return capacidad


def obtener_para_ocr_con_capacidad(capacidad, zona=None, ref_ejecucion: str = ""):
    """OCR con capacidad protegida: nunca confia en un dict libre.

    - Sin zona: retorna la vista {id, tipo} de la derivada autorizada.
    - Con zona=(rgb, ancho, alto): retorna un RecorteEfimero con wipe+unlink
      garantizado en exito y en error (el llamante extrae la zona desde la
      derivada ya verificada; esta funcion nunca recibe original_bytes).
    - Capacidad fabricada, dict libre, original o tipo desconocido: TypeError.
    """
    ref = _ref(ref_ejecucion)
    cap = afirmar_capacidad(capacidad, ref)
    if zona is not None:
        rgb, ancho, alto = zona
        log_neuralmask("handoff", ref, "ocr_zona_efimera_ok")
        return RecorteEfimero(bytes(rgb), int(ancho), int(alto), ref)
    log_neuralmask("handoff", ref, "ocr_derivada_ok")
    return {"id": cap.evidencia_id, "tipo": cap.tipo}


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
    - Si evidencia es derivada y zona=(rgb, ancho, alto) se entrega un
      RecorteEfimero (context manager) con bytes de la derivada verificada.
    - Barrera material de origen: si tipo NO esta en TIPOS_DERIVADA
      (original, None, desconocido, ausente) se rechaza con TypeError aun
      cuando se pase zona; nunca se crea un crop desde el original.
    - Origen del crop: el llamante extrae la zona desde la derivada
      ya verificada y pasa sus bytes; esta funcion NO recibe original_bytes ni
      crea recortes desde el original.
    - El original completo nunca se acepta ni se persiste como salida extra.
    """
    ref = _ref(ref_ejecucion)
    tipo = (evidencia or {}).get("tipo")
    if tipo not in TIPOS_DERIVADA:
        log_neuralmask("handoff", ref, "ocr_bloqueado tipo_no_derivada")
        raise TypeError("handoff_ocr_solo_derivada ref=%s" % ref)
    if zona is not None:
        rgb, ancho, alto = zona
        log_neuralmask("handoff", ref, "ocr_zona_efimera_ok")
        return RecorteEfimero(bytes(rgb), int(ancho), int(alto), ref)
    log_neuralmask("handoff", ref, "ocr_derivada_ok")
    return evidencia


def proximo_reintento(read_ct: int, max_intentos: int = MAX_REINTENTOS):
    """Backoff acotado: delay en segundos o None si se agoto (archivar).

    Retorna los segundos a esperar antes del siguiente intento; con None
    el llamante archiva el mensaje y marca analisis fallido + reporte en
    error_analisis. No fija transporte, protocolo ni cola: el significado
    del delay es identico con cualquier callable inyectado.
    """
    if read_ct < 0:
        read_ct = 0
    if read_ct >= max_intentos:
        return None
    return 60 * (2 ** read_ct)


def encolar_reintento(
    cola_send,
    cola: str,
    ids,
    codigo: str,
    read_ct: int,
    max_intentos: int = MAX_REINTENTOS,
    ref_ejecucion: str = "",
):
    """Reintento acotado con puerto inyectable (transporte agnostico).

    Firma cerrada: sin dict libre ni aliases. El unico mensaje permitido
    se construye internamente como {ids, codigo, ref} desde argumentos
    explicitos: ids (lista/tupla no vacia de UUID opacos), codigo
    (miembro exacto de CODIGOS_ERROR) y ref (UUID validado o generado
    desde ref_ejecucion). Toda validacion ocurre ANTES de tocar el
    transporte, incluso con reintentos agotados: input invalido nunca
    invoca a cola_send y falla cerrado con NeuralMaskError
    SALIDA_INVALIDA.

    cola_send(cola, payload, delay_segundos) -> msg_id: callable inyectado
      por el llamante fuera de este contrato; ninguna implementacion,
      protocolo, cola concreta ni SDK queda fijada aqui. En tests se
      inyecta un fake observable. El payload nunca lleva PII
      (solo ids UUID, codigo seguro y ref UUID). Si cola_send es None
      cuando corresponde reintentar, falla cerrado con SALIDA_INVALIDA
      sin sustituto.
    Retorna {"accion": "reintentar", "delay": s, "msg_id": id} o
    {"accion": "archivar", **destino_archivo_agotado()} al agotar read_ct.
    """
    ref = _ref_transporte(ref_ejecucion)
    seguro = _construir_payload_reintento(ids, codigo, ref)
    delay = proximo_reintento(read_ct, max_intentos)
    if delay is None:
        log_neuralmask("handoff", ref, "reintentos_agotados_archivar")
        return {"accion": "archivar", "ref_ejecucion": ref, **destino_archivo_agotado()}
    if cola_send is None:
        raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
    msg_id = cola_send(cola, seguro, delay)
    log_neuralmask("handoff", ref, "reintento_encolado")
    return {"accion": "reintentar", "delay": delay, "msg_id": msg_id,
            "ref_ejecucion": ref}


def resolver_fallo(exc: Exception, read_ct: int, ref_ejecucion: str = "") -> dict:
    """Convierte un fallo en decision segura: envelope + reintento o archivo.

    Nunca incluye PII (usa envelope_desde_excepcion) y nunca propone el
    original como alternativa: solo reintentar o archivar (fail-closed).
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


def _afirmar_consumidor(consumidor: str, ref: str) -> str:
    if consumidor not in CONSUMIDORES_CONTRATO:
        log_neuralmask("handoff", ref, "consumidor_bloqueado desconocido")
        raise TypeError(
            "handoff_consumidor_desconocido ref=%s codigo=%s"
            % (ref, "SALIDA_INVALIDA")
        )
    return consumidor


def inicializar_entregas(ref_ejecucion: str = "") -> dict:
    """Estado inicial aislado por consumidor (memoria pura, sin IO/DB).

    Retorna {consumidor: {estado, codigo, reintentable, intentos,
    ref_ejecucion}} con los tres en preparada e intentos en 0. Cada entrada
    es un dict independiente: mutar uno nunca afecta a los otros. Nunca
    guarda contenido de imagen, resultados, texto ni datos personales.
    """
    ref = _ref(ref_ejecucion)
    return {
        consumidor: {
            "estado": "preparada",
            "codigo": None,
            "reintentable": None,
            "intentos": 0,
            "ref_ejecucion": ref,
        }
        for consumidor in CONSUMIDORES_CONTRATO
    }


def registrar_entrega(
    estados: dict, consumidor: str, vista: dict, ref_ejecucion: str = ""
) -> dict:
    """Marca solo ese consumidor como entregada (aislado, sin compartir).

    Guarda unicamente {evidencia_id, tipo, ref} desde la vista {id, tipo};
    nunca bytes, resultados, texto ni contenido. Los demas consumidores
    quedan intactos. Consumidor desconocido: TypeError cerrado.
    """
    ref = _ref(ref_ejecucion)
    _afirmar_consumidor(consumidor, ref)
    vista = vista or {}
    previos = estados.get(consumidor) or {}
    estados[consumidor] = {
        "estado": "entregada",
        "codigo": None,
        "reintentable": None,
        "intentos": int(previos.get("intentos", 0) or 0),
        "evidencia_id": vista.get("id"),
        "tipo": vista.get("tipo"),
        "ref_ejecucion": ref,
    }
    return estados


def registrar_fallo_consumidor(
    estados: dict,
    consumidor: str,
    exc: Exception,
    read_ct: int,
    ref_ejecucion: str = "",
) -> dict:
    """Registra el fallo aislado de un consumidor (sin compartir contadores).

    Usa envelope_desde_excepcion + proximo_reintento: con demora pendiente el
    consumidor queda en fallida (intentos += 1, accion reintentar); agotado
    queda en agotada (intentos += 1, accion archivar + destino de archivo).
    Solo ese consumidor cambia; el envelope nunca lleva contenido sensible.
    """
    ref = _ref(ref_ejecucion)
    _afirmar_consumidor(consumidor, ref)
    envelope = envelope_desde_excepcion(exc, ref)
    demora = proximo_reintento(read_ct)
    previos = estados.get(consumidor) or {}
    intentos = int(previos.get("intentos", 0) or 0) + 1
    if demora is None:
        estados[consumidor] = {
            "estado": "agotada",
            "codigo": envelope["codigo"],
            "reintentable": envelope["reintentable"],
            "intentos": intentos,
            "ref_ejecucion": ref,
        }
        return {"envelope": envelope, "accion": "archivar",
                "ref_ejecucion": ref, **destino_archivo_agotado(),
                "estados": estados}
    estados[consumidor] = {
        "estado": "fallida",
        "codigo": envelope["codigo"],
        "reintentable": envelope["reintentable"],
        "intentos": intentos,
        "ref_ejecucion": ref,
    }
    return {"envelope": envelope, "accion": "reintentar", "delay": demora,
            "ref_ejecucion": ref, "estados": estados}


def estado_consumidor(estados: dict, consumidor: str) -> dict:
    """Copia profunda del estado de un consumidor (lectura aislada).

    Mutar lo retornado nunca afecta al registro interno. Consumidor
    desconocido: TypeError cerrado.
    """
    _afirmar_consumidor(consumidor, _ref(""))
    return copy.deepcopy(estados.get(consumidor) or {})
