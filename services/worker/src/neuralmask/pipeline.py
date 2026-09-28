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
    placa_objetivo_bbox=None,
    ocr_consumidor=None,
    publicar_derivada=None,
    confirmar_derivada=None,
):
    """Orquesta ORDEN_ETAPAS para una imagen y entrega solo derivadas.

    Puertos inyectables: consultar_derivada(original_id, modelo_id),
    publicar_derivada(tipo, bytes, metadata, modelo_id) y
    confirmar_derivada(artefacto). `verificar_objeto` se conserva para
    compatibilidad de consumidores antiguos, pero la ruta de publicación
    nunca lo invoca antes de subir y registrar la derivada. detector (funcion u objeto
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

    Opt-in OCR (CA ocr-placas-redaccion): placa_objetivo_bbox es la bbox
    0..1 indicada por el usuario (unica fuente normativa para conservar
    legible; None conserva la politica historica por vinculo). Solo esa
    zona permanece legible; el resto se redacta. ocr_consumidor None
    (default) preserva el camino por defecto: cero invocaciones Cloud y
    salida identica a hoy + ocr_entrega None. Con ocr_consumidor dict, el
    OCR se ejecuta post-preparada en entregar_protegidas sin nueva etapa
    (ver ocr_placas.procesar_ocr_objetivo); el fallo OCR nunca convierte
    la redaccion ok en error. Prod construye ese dict con
    ocr_placas.consumidor_ocr_cloud_default() (transport_cloud_default
    JPEG post-boundary, defaults 0.80/10000).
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
                "ocr_entrega": None,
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
            from .redaccion import _bbox_valida

            if placa_objetivo_bbox is None:
                log_neuralmask("pipeline:determinar_regiones", ref, "placa_objetivo_omitida")
            elif _bbox_valida(placa_objetivo_bbox):
                log_neuralmask("pipeline:determinar_regiones", ref, "placa_objetivo_ok")
            else:
                log_neuralmask("pipeline:determinar_regiones", ref, "placa_objetivo_bloqueada")
            regiones = decidir_regiones(detecciones_efectivas, vehiculos, placa_objetivo_bbox)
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
                original_bytes, detecciones_efectivas, vehiculos, ref,
                placa_objetivo_bbox,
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
        artefactos = []
        if publicar_derivada is not None:
            metadata = dict(meta_base)
            metadata["regiones_redactadas"] = regiones_red
            objeto = publicar_derivada("redactada", redactada, metadata, modelo_id)
            if confirmar_derivada is not None:
                objeto = confirmar_derivada(objeto)
            artefactos.append(objeto)
            mini_objeto = publicar_derivada("miniatura", miniatura, metadata, modelo_id)
            if confirmar_derivada is not None:
                mini_objeto = confirmar_derivada(mini_objeto)
            artefactos.append(mini_objeto)
        else:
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
        entregas = _entregas_iniciales(ref)
        # Rama opt-in OCR post-preparada (CA ocr-placas-redaccion): sin
        # nueva etapa ni reorden de ORDEN_ETAPAS. Con ocr_consumidor None
        # (default) el comportamiento es identico al actual: solo
        # preparada, cero invocaciones Cloud, ocr_entrega None explicito.
        if ocr_consumidor is None:
            log_neuralmask(
                "pipeline:entregar_protegidas", ref, "ocr_consumidor_omitido"
            )
            ocr_entrega = None
        else:
            from .ocr_placas import procesar_ocr_objetivo as _ocr_objetivo

            if not isinstance(ocr_consumidor, dict):
                raise TypeError(
                    "ocr_consumidor_invalido ref=%s codigo=%s"
                    % (ref, "SALIDA_INVALIDA")
                )
            read_ct_ocr = int(ocr_consumidor.get("read_ct", 0) or 0)
            try:
                _res_ocr = _ocr_objetivo(
                    redactada,
                    placa_objetivo_bbox,
                    transport=ocr_consumidor.get("transport"),
                    umbral=ocr_consumidor.get("umbral"),
                    timeout_ms=ocr_consumidor.get("timeout_ms"),
                    cola_send=ocr_consumidor.get("cola_send"),
                    ids=ocr_consumidor.get("ids"),
                    read_ct=read_ct_ocr,
                    ref_ejecucion=ref,
                )
                entregas = _res_ocr.get("estados", entregas)
                ocr_entrega = _res_ocr.get("ocr_entrega")
            except NeuralMaskError as exc_ocr:
                # Aislamiento OCR: el fallo OCR nunca convierte la redacción
                # ok en error ni tumba el lote; solo porta ocr_entrega
                # fallida/agotada con VLM/backoffice intactos.
                from .handoff import registrar_fallo_consumidor as _reg_fallo
                from .ocr_placas import resolver_fallo_ocr as _resolver_ocr

                decision = _resolver_ocr(exc_ocr, read_ct_ocr, ref)
                resultado = _reg_fallo(entregas, "ocr", exc_ocr, read_ct_ocr, ref)
                ocr_entrega = {
                    "estado": resultado["estados"]["ocr"]["estado"],
                    "envelope": decision["envelope"],
                    "accion": decision["accion"],
                    "ref_ejecucion": ref,
                }
                if "delay" in decision:
                    ocr_entrega["delay"] = decision["delay"]
                if decision.get("accion") == "archivar":
                    from .handoff import destino_archivo_agotado as _destino

                    ocr_entrega.update(_destino())
                entregas = resultado["estados"]
                log_neuralmask(
                    "pipeline:entregar_protegidas", ref, "ocr_fallo_aislado"
                )
            except Exception as exc_ocr:
                # Cualquier error inesperado del transporte OCR se aísla
                # igual: envelope SALIDA_INVALIDA sin eco de PII.
                from .handoff import registrar_fallo_consumidor as _reg_fallo
                from .ocr_placas import resolver_fallo_ocr as _resolver_ocr

                exc_segura = NeuralMaskError("SALIDA_INVALIDA", False, ref)
                decision = _resolver_ocr(exc_segura, read_ct_ocr, ref)
                resultado = _reg_fallo(entregas, "ocr", exc_segura, read_ct_ocr, ref)
                ocr_entrega = {
                    "estado": resultado["estados"]["ocr"]["estado"],
                    "envelope": decision["envelope"],
                    "accion": decision["accion"],
                    "ref_ejecucion": ref,
                }
                if "delay" in decision:
                    ocr_entrega["delay"] = decision["delay"]
                if decision.get("accion") == "archivar":
                    from .handoff import destino_archivo_agotado as _destino

                    ocr_entrega.update(_destino())
                entregas = resultado["estados"]
                log_neuralmask(
                    "pipeline:entregar_protegidas", ref, "ocr_fallo_aislado"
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
            "entregas_por_consumidor": entregas,
            "ocr_entrega": ocr_entrega,
            "artefactos": artefactos,
            "derivada_id": objeto.get("id", objeto.get("derivada_id", evidencia_id))
            if isinstance(objeto, dict) else evidencia_id,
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
    ocr_por_id=None,
):
    """Procesa un lote con continuidad independiente por imagen.

    imagenes: [{imagen_id, original_bytes, detecciones, vehiculos,
    original_id, placa_objetivo_bbox?}]. consultar_derivada_por_id: dict {imagen_id: id|None}
    o invocable (imagen_id, original_id, modelo_id). Lo mismo para
    verificar_objeto_por_id con valores o invocables por imagen.
    detector_por_id: dict {imagen_id: detector}, invocable
    (imagen_id) o detector unico; None usa el detector local solo
    cuando la imagen no trae detecciones.
    read_ct_por_id: {imagen_id: read_ct} para la decision de reintento.
    ocr_por_id: None | dict {imagen_id: ocr_consumidor} | callable
    (imagen_id)->ocr_consumidor|None. El OCR es opt-in por imagen: None
    preserva el camino actual (ocr_entrega None, cero Cloud). El fallo
    OCR no tumba el lote: va en ocr_entrega con redaccion ok True.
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
            if isinstance(ocr_por_id, dict):
                ocr_consumidor = ocr_por_id.get(imagen_id)
            elif callable(ocr_por_id):
                ocr_consumidor = ocr_por_id(imagen_id)
            else:
                ocr_consumidor = None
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
                placa_objetivo_bbox=item.get("placa_objetivo_bbox"),
                ocr_consumidor=ocr_consumidor,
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
