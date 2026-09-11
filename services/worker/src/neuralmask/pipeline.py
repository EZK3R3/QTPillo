"""NeuralMask: pipeline fijo de proteccion de imagenes por imagen.

Ejecuta siempre ORDEN_ETAPAS en ese orden exacto, sin via de reorden,
omision ni relajacion por configuracion: confirmar disponibilidad,
comprobar reutilizacion idempotente, determinar regiones por politica
cerrada, aplicar pixelado en pixeles, generar previsualizacion reducida
solo desde los pixeles ya protegidos, confirmar salidas por
reconciliacion fila-objeto y entregar solo derivadas.

Delega en las primitivas cerradas del modulo de redaccion y en los
reintentos acotados del modulo de handoff, sin cambiar sus firmas ni
sus constantes. Observabilidad por etapa sin datos sensibles.

# fuera de alcance: sin OCR/VLM ni lectura de texto (exclusion deliberada).
# El boundary de este CA termina en la entrega protegida PREPARADA
# (manifiesto + eventos + capacidad): los proveedores no se invocan aqui,
# su integracion se difiere. "preparada" nunca afirma consumo ejecutado.
"""

from __future__ import annotations

import hashlib
import time
import uuid

from .redaccion import (
    NeuralMaskError,
    decidir_regiones,
    error_seguro,
    log_neuralmask,
    redactar,
    resolver_idempotencia,
    validar_regiones,
    verificar_reconciliacion,
)

ORDEN_ETAPAS = (
    "confirmar_disponibilidad",
    "comprobar_reutilizacion",
    "determinar_regiones",
    "aplicar_blur",
    "generar_miniatura",
    "confirmar_salidas",
    "entregar_protegidas",
)


def _dur_ms(inicio: float) -> float:
    return (time.perf_counter() - inicio) * 1000.0


def _resolver_detector(detector):
    """Retorna el invocable detector (inyectado o local por defecto).

    Acepta funcion (imagen_bytes, ref_ejecucion=...) u objeto con
    metodo detectar(). Sin inyectado, usa el detector local EgoBlur
    Gen2 (import perezoso). Falla cerrado si no hay detector.
    """
    if detector is not None:
        return detector
    try:
        from .deteccion import detectar as detectar_local
    except ImportError:
        detectar_local = None
    if detectar_local is None:
        raise NeuralMaskError("MODELO_NO_DISPONIBLE", True, str(uuid.uuid4()))
    return detectar_local


def _invocar_detector(detector, imagen_bytes, ref):
    """Invoca funcion u objeto-detector sin exponer contenido."""
    if hasattr(detector, "detectar") and callable(detector.detectar):
        return detector.detectar(imagen_bytes, ref_ejecucion=ref)
    try:
        return detector(imagen_bytes, ref_ejecucion=ref)
    except TypeError:
        return detector(imagen_bytes)


def _abrir_etapa(ref: str, nombre: str) -> float:
    log_neuralmask("pipeline:%s" % nombre, ref, "inicio dur_ms=0")
    return time.perf_counter()


def _cerrar_ok(etapas: list, ref: str, nombre: str, inicio: float) -> float:
    dur = _dur_ms(inicio)
    log_neuralmask("pipeline:%s" % nombre, ref, "ok dur_ms=%d" % int(dur))
    etapas.append({"etapa": nombre, "estado": "ok", "dur_ms": dur})
    return dur


def _cerrar_fallo(etapas: list, ref: str, nombre: str, inicio: float) -> float:
    dur = _dur_ms(inicio)
    log_neuralmask("pipeline:%s" % nombre, ref, "fallo dur_ms=%d" % int(dur))
    etapas.append({"etapa": nombre, "estado": "fallida", "dur_ms": dur})
    return dur


CONSUMIDORES_MANIFIESTO = ("vlm", "ocr", "backoffice")
CODIGO_ENTREGA_PREPARADA = "derivada_preparada"


def _construir_manifiesto_y_eventos(evidencia_id, ref: str, dur_ms: float):
    """Manifiesto de entregas preparadas + eventos estructurados por consumidor.

    Solo se llama despues de reconciliar la derivada (fresh o reuse). Cada
    entrada del manifiesto porta {consumidor, codigo, etapa, estado,
    evidencia_id}: nunca bytes, rutas, URLs, bboxes ni contenido. Cada evento
    porta {consumidor, codigo, etapa, ref_ejecucion, dur_ms} y ademas se emite
    a log_neuralmask (linea sin PII). Estado siempre "preparada": no afirma
    consumidores ejecutados. Sin evidencia_id valido (None/vacio/no-str)
    falla cerrado con TypeError: no hay manifiesto/evento exitoso.
    """
    if not (isinstance(evidencia_id, str) and evidencia_id.strip() != ""):
        raise TypeError(
            "manifiesto_sin_evidencia ref=%s codigo=%s"
            % (ref, "SALIDA_INVALIDA")
        )
    manifiesto = [
        {
            "consumidor": consumidor,
            "codigo": CODIGO_ENTREGA_PREPARADA,
            "etapa": "entregar_protegidas",
            "estado": "preparada",
            "evidencia_id": evidencia_id,
        }
        for consumidor in CONSUMIDORES_MANIFIESTO
    ]
    eventos = []
    for consumidor in CONSUMIDORES_MANIFIESTO:
        eventos.append(
            {
                "consumidor": consumidor,
                "codigo": CODIGO_ENTREGA_PREPARADA,
                "etapa": "entregar_protegidas",
                "ref_ejecucion": ref,
                "dur_ms": dur_ms,
            }
        )
        log_neuralmask(
            "pipeline:entregar_protegidas",
            ref,
            "consumidor=%s codigo=%s dur_ms=%d"
            % (consumidor, CODIGO_ENTREGA_PREPARADA, int(dur_ms)),
        )
    # Contrato operativo (CA-neuralmask-integracion-operativa): preparada
    # describe capacidad disponible, nunca consumo ejecutado.
    assert len(manifiesto) == len(CONSUMIDORES_MANIFIESTO) == 3
    for _m in manifiesto:
        assert _m["estado"] == "preparada"
        assert _m["codigo"] == CODIGO_ENTREGA_PREPARADA
        assert _m["etapa"] == "entregar_protegidas"
    for _e in eventos:
        assert set(_e.keys()) == {"consumidor", "codigo", "etapa",
                                  "ref_ejecucion", "dur_ms"}
    return manifiesto, eventos


def _entregas_iniciales(ref: str) -> dict:
    """Foto inicial aislada por consumidor para trazabilidad (sin IO/DB).

    Delega en handoff.inicializar_entregas sin cambiar ORDEN_ETAPAS ni
    firmas: los workers futuros registran entregas y fallos sobre su propia
    copia, sin compartir contadores entre consumidores.
    """
    from .handoff import inicializar_entregas

    return inicializar_entregas(ref)


def _capacidad_para_entrega(evidencia_id, ref: str):
    """Emite la capacidad protegida sobre la derivada ya reconciliada."""
    from .handoff import emitir_capacidad_derivada

    capacidad = emitir_capacidad_derivada(
        {"id": evidencia_id, "tipo": "redactada"}, ref
    )
    assert capacidad.tipo == "redactada"
    assert capacidad.evidencia_id == evidencia_id
    return capacidad


def procesar_imagen(
    original_bytes,
    detecciones=None,
    vehiculos=None,
    consultar_derivada=None,
    verificar_objeto=None,
    original_id=None,
    modelo_id=None,
    ref_ejecucion="",
    detector=None,
):
    """Orquesta ORDEN_ETAPAS para una imagen y entrega solo derivadas.

    Puertos inyectables: consultar_derivada(original_id, modelo_id),
    verificar_objeto() (valor o invocable) y detector (funcion u objeto
    con metodo detectar()). Si detecciones es None, el detector local
    se ejecuta DENTRO de la etapa determinar_regiones; si se proveen,
    se usan como antes (compat con el arnes existente). Falla cerrado
    con NeuralMaskError; el fallo lleva .etapas con lo ejecutado.

    Boundary (CA-neuralmask-handoff-seguro-derivadas, intento 3): al cerrar
    entregar_protegidas tras reconciliar, la salida incluye
    manifiesto_entregas (vlm/ocr/backoffice, estado preparada), eventos
    estructurados por consumidor y capacidad_derivada. "preparada" nunca
    afirma consumo ejecutado. En reuse se emite el mismo boundary sobre la
    derivada reutilizada.
    """
    ref = ref_ejecucion or str(uuid.uuid4())
    etapas: list = []
    actual = ORDEN_ETAPAS[0]
    inicio = time.perf_counter()
    try:
        inicio = _abrir_etapa(ref, "confirmar_disponibilidad")
        sin_bytes = not original_bytes
        if sin_bytes:
            # Se registra pero no se interrumpe: si existe derivada
            # valida, comprobar_reutilizacion retorna reuse (primera
            # gana); si no la hay, se falla cerrado mas abajo.
            _cerrar_fallo(etapas, ref, "confirmar_disponibilidad", inicio)
        else:
            _cerrar_ok(etapas, ref, "confirmar_disponibilidad", inicio)

        actual = "comprobar_reutilizacion"
        inicio = _abrir_etapa(ref, actual)
        try:
            existente = resolver_idempotencia(
                consultar_derivada, original_id, modelo_id
            )
        except NeuralMaskError:
            _cerrar_fallo(etapas, ref, actual, inicio)
            raise
        if existente is not None:
            dur = _dur_ms(inicio)
            log_neuralmask(
                "pipeline:comprobar_reutilizacion",
                ref,
                "ok dur_ms=%d" % int(dur),
            )
            etapas.append(
                {"etapa": actual, "estado": "reutilizada", "dur_ms": dur}
            )
            for pendiente in ORDEN_ETAPAS[2:]:
                etapas.append(
                    {"etapa": pendiente, "estado": "reutilizada", "dur_ms": 0.0}
                )
            # Boundary reuse: la derivada ya estaba reconciliada cuando se
            # genero; el manifiesto se emite tambien en reuse con estado
            # preparada (nunca afirma consumo ejecutado).
            manifiesto, eventos = _construir_manifiesto_y_eventos(
                existente, ref, 0.0
            )
            return {
                "reutilizada": True,
                "derivada_id": existente,
                "ref_ejecucion": ref,
                "meta": {"etapas": list(etapas)},
                "manifiesto_entregas": manifiesto,
                "eventos": eventos,
                "capacidad_derivada": _capacidad_para_entrega(existente, ref),
                "entregas_por_consumidor": _entregas_iniciales(ref),
            }
        if sin_bytes:
            _cerrar_fallo(etapas, ref, actual, inicio)
            raise NeuralMaskError("ORIGINAL_NO_EXISTE", False, ref)
        _cerrar_ok(etapas, ref, actual, inicio)

        actual = "determinar_regiones"
        inicio = _abrir_etapa(ref, actual)
        try:
            detecciones_efectivas = detecciones
            if detecciones_efectivas is None:
                detector_efectivo = _resolver_detector(detector)
                detecciones_efectivas = _invocar_detector(
                    detector_efectivo, original_bytes, ref
                )
                from .deteccion import validar_detecciones

                if not validar_detecciones(detecciones_efectivas):
                    raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
            regiones = decidir_regiones(detecciones_efectivas, vehiculos)
        except NeuralMaskError:
            _cerrar_fallo(etapas, ref, actual, inicio)
            raise
        except Exception as exc:
            _cerrar_fallo(etapas, ref, actual, inicio)
            err = NeuralMaskError("SALIDA_INVALIDA", False, ref)
            err.etapas = list(etapas)
            raise err from exc
        if not validar_regiones(regiones):
            _cerrar_fallo(etapas, ref, actual, inicio)
            raise NeuralMaskError("SALIDA_INVALIDA", False, ref)
        _cerrar_ok(etapas, ref, actual, inicio)

        # aplicar_blur + generar_miniatura delegan en redactar(), que
        # pixela el buffer y deriva la miniatura desde el buffer ya
        # protegido interno, nunca desde el original.
        actual = "aplicar_blur"
        inicio = _abrir_etapa(ref, actual)
        try:
            redactada, miniatura, regiones_red, meta_base = redactar(
                original_bytes, detecciones_efectivas, vehiculos, ref
            )
        except NeuralMaskError:
            _cerrar_fallo(etapas, ref, actual, inicio)
            raise
        _cerrar_ok(etapas, ref, actual, inicio)

        actual = "generar_miniatura"
        inicio = _abrir_etapa(ref, actual)
        _cerrar_ok(etapas, ref, actual, inicio)

        actual = "confirmar_salidas"
        inicio = _abrir_etapa(ref, actual)
        sha = hashlib.sha256(redactada).hexdigest()
        fila_candidata = {
            "sha256": sha,
            "derivada_de": original_id,
            "tamano_bytes": len(redactada),
            "purgado_en": None,
        }
        try:
            objeto = (
                verificar_objeto()
                if callable(verificar_objeto)
                else verificar_objeto
            )
        except NeuralMaskError:
            _cerrar_fallo(etapas, ref, actual, inicio)
            raise
        if not verificar_reconciliacion(fila_candidata, objeto):
            _cerrar_fallo(etapas, ref, actual, inicio)
            raise NeuralMaskError("STORAGE_RECHAZO", True, ref)
        _cerrar_ok(etapas, ref, actual, inicio)

        actual = "entregar_protegidas"
        inicio = _abrir_etapa(ref, actual)
        meta = dict(meta_base)
        dur_entrega = _cerrar_ok(etapas, ref, actual, inicio)
        meta["etapas"] = list(etapas)
        # Boundary integrado: solo despues de reconciliar la derivada se
        # genera el manifiesto de entregas preparadas (vlm/ocr/backoffice,
        # estado preparada) con sus eventos estructurados y la capacidad
        # protegida. No afirma consumidores ejecutados: su invocacion se
        # difiere (exclusion deliberada del modulo).
        evidencia_id = original_id if original_id is not None else ref
        manifiesto, eventos = _construir_manifiesto_y_eventos(
            evidencia_id, ref, dur_entrega
        )
        return {
            "reutilizada": False,
            "redactada": redactada,
            "miniatura": miniatura,
            "regiones": regiones_red,
            "meta": meta,
            "ref_ejecucion": ref,
            "manifiesto_entregas": manifiesto,
            "eventos": eventos,
            "capacidad_derivada": _capacidad_para_entrega(evidencia_id, ref),
            "entregas_por_consumidor": _entregas_iniciales(ref),
        }
    except NeuralMaskError as exc:
        if getattr(exc, "etapas", None) is None:
            exc.etapas = list(etapas)
        raise
    except Exception as exc:
        try:
            if not etapas or etapas[-1]["etapa"] != actual:
                _cerrar_fallo(etapas, ref, actual, inicio)
        except Exception:
            pass
        err = NeuralMaskError("SALIDA_INVALIDA", False, ref)
        err.etapas = list(etapas)
        raise err from exc


def _fallo_lote(imagen_id, envelope, etapas, demora) -> dict:
    from .handoff import destino_archivo_agotado

    fallo = {
        "imagen_id": imagen_id,
        "ok": False,
        "ref_ejecucion": envelope.get("ref_ejecucion", ""),
        "etapas": list(etapas),
    }
    fallo.update(envelope)
    if demora is None:
        fallo["accion"] = "archivar"
        fallo.update(destino_archivo_agotado())
    else:
        fallo["accion"] = "reintentar"
        fallo["delay"] = demora
    return fallo


def procesar_lote(
    imagenes,
    consultar_derivada_por_id,
    verificar_objeto_por_id,
    modelo_id=None,
    ref_ejecucion="",
    read_ct_por_id=None,
    detector_por_id=None,
):
    """Procesa un lote con continuidad independiente por imagen.

    imagenes: [{imagen_id, original_bytes, detecciones, vehiculos,
    original_id}]. consultar_derivada_por_id: dict {imagen_id: id|None}
    o invocable (imagen_id, original_id, modelo_id). Lo mismo para
    verificar_objeto_por_id con valores o invocables por imagen.
    detector_por_id: dict {imagen_id: detector}, invocable
    (imagen_id) o detector unico; None usa el detector local solo
    cuando la imagen no trae detecciones.
    read_ct_por_id: {imagen_id: read_ct} para la decision de reintento.
    El fallo de una imagen no interrumpe el resto; se retorna la lista
    en el mismo orden de entrada.
    """
    from .handoff import proximo_reintento

    ref_base = ref_ejecucion or str(uuid.uuid4())
    conteos = dict(read_ct_por_id or {})
    resultados: list = []
    for item in imagenes or []:
        item = dict(item or {})
        imagen_id = item.get("imagen_id")
        original_id = item.get("original_id")
        ref = (
            "%s:%s" % (ref_base, imagen_id) if imagen_id else ref_base
        )

        def _consultar(oid, mid, _iid=imagen_id):
            if isinstance(consultar_derivada_por_id, dict):
                return consultar_derivada_por_id.get(_iid)
            return consultar_derivada_por_id(_iid, oid, mid)

        def _verificar(_iid=imagen_id):
            if isinstance(verificar_objeto_por_id, dict):
                valor = verificar_objeto_por_id.get(_iid)
            else:
                valor = verificar_objeto_por_id(_iid)
            return valor() if callable(valor) else valor

        def _detector(_iid=imagen_id):
            # dict {imagen_id: detector} -> por imagen; objeto con
            # .detectar o funcion -> detector unico; invocable que
            # resuelve a detector/None ante el id -> fabrica por imagen.
            if detector_por_id is None:
                return None
            if isinstance(detector_por_id, dict):
                return detector_por_id.get(_iid)
            if hasattr(detector_por_id, "detectar"):
                return detector_por_id
            if callable(detector_por_id):
                try:
                    resuelto = detector_por_id(_iid)
                except Exception:
                    return detector_por_id
                if (
                    resuelto is None
                    or callable(resuelto)
                    or hasattr(resuelto, "detectar")
                ):
                    return resuelto
                return detector_por_id
            return detector_por_id

        try:
            salida = procesar_imagen(
                item.get("original_bytes", b""),
                item.get("detecciones"),
                item.get("vehiculos"),
                _consultar,
                _verificar,
                original_id=original_id,
                modelo_id=modelo_id,
                ref_ejecucion=ref,
                detector=_detector(),
            )
            resultados.append({"imagen_id": imagen_id, "ok": True, **salida})
        except NeuralMaskError as exc:
            etapas = list(getattr(exc, "etapas", []) or [])
            demora = proximo_reintento(conteos.get(imagen_id, 0))
            resultados.append(
                _fallo_lote(imagen_id, exc.envelope(), etapas, demora)
            )
        except Exception as exc:
            etapas = list(getattr(exc, "etapas", []) or [])
            envelope = error_seguro("SALIDA_INVALIDA", False, ref)
            demora = proximo_reintento(conteos.get(imagen_id, 0))
            resultados.append(_fallo_lote(imagen_id, envelope, etapas, demora))
    return resultados
