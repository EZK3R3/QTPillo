"""Reserva para inyectar paquetes puros y adaptadores; sin proceso de arranque."""

from __future__ import annotations

import hashlib
from types import SimpleNamespace
from typing import Any, Callable

from .adaptadores.fuentes.integridad import inspeccionar_evidencias
from .pixelguard import computar_phash, ejecutar_pixelguard, preparar_contextos_duplicados


def construir_productores_configurados(
    perfil: Any,
    *,
    registro: Any,
    configuracion_worker: Any,
    proveedores_ia: Any = None,
    catnet: Any = None,
    catnet_callbacks: Any = None,
    config_runt: Any = None,
) -> dict[str, list[Any]]:
    """Puente único de composición: config → fábrica → adaptador DINOv2."""
    from .adaptadores.inferencia import construir_productores_por_etapa

    kwargs: dict[str, Any] = {
        "registro": registro,
        "dinov2_modelo_dir": getattr(configuracion_worker, "dinov2_modelo_dir", None),
    }
    if proveedores_ia is not None:
        kwargs["proveedores_ia"] = proveedores_ia
    if catnet is not None:
        kwargs["catnet"] = catnet
    if catnet_callbacks is not None:
        kwargs["catnet_callbacks"] = catnet_callbacks
    if config_runt is not None:
        kwargs["config_runt"] = config_runt
    return construir_productores_por_etapa(perfil, **kwargs)


def construir_ocr_por_evidencia(config_ocr: Any) -> Callable[..., dict[str, Any]] | None:
    """Builder del mapa ``evidencia_id -> consumidor OCR`` (o ``None``).

    Devuelve ``None`` cuando la lectura no está efectivamente habilitada
    (bandera apagada o credencial ausente): la composición no crea la clave y
    no se abre ninguna llamada al proveedor. El puerto resultante recibe
    ``(reporte_id, evidencia_ids, placa_objetivo_por_evidencia)`` y solo arma
    consumidores para las evidencias con ubicación objetivo utilizable;
    siempre con ``cola_send=None`` (sin reintento dedicado) y el umbral y el
    timeout de la configuración por entorno.
    """
    if config_ocr is None or not getattr(config_ocr, "habilitado_efectivo", False):
        return None
    from neuralmask.ocr_placas import consumidor_ocr_cloud_default

    timeout_ms = getattr(config_ocr, "timeout_ms", 10000)
    confianza_min = getattr(config_ocr, "confianza_min", 0.80)

    def puerto(
        reporte_id: Any, evidencia_ids: Any, placa_objetivo_por_evidencia: Any,
    ) -> dict[str, Any]:
        del evidencia_ids  # la ubicación ya viene acotada en el mapa objetivo
        mapa = (
            placa_objetivo_por_evidencia
            if isinstance(placa_objetivo_por_evidencia, dict) else {}
        )
        return {
            str(ev_id): consumidor_ocr_cloud_default(
                cola_send=None, ids=[str(ev_id)], read_ct=0,
                umbral=confianza_min, timeout_ms=timeout_ms,
            )
            for ev_id in mapa
        }

    return puerto


def componer_dependencias(
    tomar_analisis: Callable[..., Any],
    perfil_por_id: Callable[..., Any],
    almacen: Any,
    repositorio: Any,
    llamar_pixelguard: Callable[..., Any],
    completar: Callable[..., Any],
    reintentar: Callable[..., Any],
    marcar_incompleto: Callable[..., Any],
    inspeccionar: Callable[..., Any] | None = None,
    metadatos_por_evidencia: Callable[..., Any] | None = None,
    origenes_por_evidencia: Callable[..., Any] | None = None,
    buscar_vecinos: Callable[..., Any] | None = None,
    latir: Callable[..., Any] | None = None,
    validar: Callable[..., Any] | None = None,
    calcular_phash: Callable[[bytes], int] | None = None,
    persistir_phash: Callable[[str, str], Any] | None = None,
    buscar_vecinos_estructurado: Callable[[str, int, int], list[dict[str, Any]]] | None = None,
    construir_productores: Callable[..., Any] | None = None,
    obtener_embedding_ca5: Callable[..., Any] | None = None,
    fijar_embedding_ca5: Callable[..., Any] | None = None,
    buscar_near_duplicates_ca5: Callable[..., Any] | None = None,
    generar_embeddings_ca5: Callable[..., Any] | None = None,
    configuracion_worker: Any | None = None,
    obtener_contexto_geotemporal_reporte: Callable[..., Any] | None = None,
    coordinar_contexto: Callable[..., Any] | None = None,
    persistir_contexto_geotemporal_reporte: Callable[..., Any] | None = None,
    preparar_benchmark_recaptura: Callable[..., Any] | None = None,
    registrar_evaluacion_corrida: Callable[..., Any] | None = None,
    persistir_etapas_cierre: Callable[..., Any] | None = None,
    detalle_cierre: str = "detallado",
    declarar_origen: Callable[..., Any] | None = None,
) -> dict[str, Callable[..., Any]]:
    """Inyecta paquetes puros + adaptadores para `procesar_corrida`.

    PixelGuard se invoca como callable puro (imágenes en memoria + perfil);
    el repositorio y el almacén son los únicos que tocan persistencia/Storage.
    Sin proceso de arranque: solo construcción de objetos.
    """
    deps = {
        "tomar_analisis": tomar_analisis,
        "perfil_por_id": perfil_por_id,
        "registrar_acceso": almacen.registrar_acceso,
        "descargar_origen": (
            lambda ids: [almacen.descargar_origen(eid) for eid in ids]
        ),
        "inspeccionar_integridad": inspeccionar or inspeccionar_evidencias,
        "metadatos_por_evidencia": metadatos_por_evidencia or (lambda _ids: []),
        "origenes_por_evidencia": origenes_por_evidencia,
        "buscar_vecinos": buscar_vecinos or (lambda _ids: []),
        "llamar_pixelguard": llamar_pixelguard,
        "persistir": repositorio.persistir_resultado,
        "completar": completar,
        "reintentar": reintentar,
        "marcar_incompleto": marcar_incompleto,
        "latir": latir or (lambda _aid: None),
    }
    if validar is not None:
        deps["validar"] = validar
    if (
        callable(persistir_phash)
        and callable(buscar_vecinos_estructurado)
    ):
        deps["preparar_duplicados"] = (
            lambda ids, originales, perfil, metas=None: preparar_contextos_duplicados(
                ids,
                originales,
                perfil,
                metadatos=metas,
                calcular=calcular_phash or computar_phash,
                persistir=persistir_phash,
                buscar=buscar_vecinos_estructurado,
            )
        )
    if construir_productores is not None:
        deps["productores_por_etapa"] = construir_productores
    for nombre, callable_ in (
        ("obtener_embedding_ca5", obtener_embedding_ca5),
        ("fijar_embedding_ca5", fijar_embedding_ca5),
        ("buscar_near_duplicates_ca5", buscar_near_duplicates_ca5),
        ("generar_embeddings_ca5", generar_embeddings_ca5),
    ):
        if callable(callable_):
            deps[nombre] = callable_
    if configuracion_worker is not None:
        deps["configuracion_worker"] = configuracion_worker
        puertos_contexto_geotemporal = (
            obtener_contexto_geotemporal_reporte,
            coordinar_contexto,
            persistir_contexto_geotemporal_reporte,
        )
        if any(puerto is not None for puerto in puertos_contexto_geotemporal) and not all(
            callable(puerto) for puerto in puertos_contexto_geotemporal
        ):
            raise ValueError("puertos_contexto_geotemporal_incompletos")
        if not all(callable(puerto) for puerto in puertos_contexto_geotemporal):
            raise ValueError("puertos_contexto_geotemporal_no_inyectados")
    if obtener_contexto_geotemporal_reporte is not None:
        if not callable(obtener_contexto_geotemporal_reporte):
            raise ValueError("obtener_contexto_geotemporal_reporte_invalido")
        deps["obtener_contexto_geotemporal_reporte"] = obtener_contexto_geotemporal_reporte
    if coordinar_contexto is not None:
        if not callable(coordinar_contexto):
            raise ValueError("coordinar_contexto_invalido")
        deps["coordinar_contexto"] = coordinar_contexto
    if persistir_contexto_geotemporal_reporte is not None:
        if not callable(persistir_contexto_geotemporal_reporte):
            raise ValueError("persistir_contexto_geotemporal_reporte_invalido")
        deps["persistir_contexto_geotemporal_reporte"] = persistir_contexto_geotemporal_reporte
    if preparar_benchmark_recaptura is not None:
        deps["preparar_benchmark_recaptura"] = preparar_benchmark_recaptura
    if registrar_evaluacion_corrida is not None:
        deps["registrar_evaluacion_corrida"] = registrar_evaluacion_corrida
    if persistir_etapas_cierre is not None:
        deps["persistir_etapas_cierre"] = persistir_etapas_cierre
    # Opt-in: la declaración temprana del origen solo existe cuando se inyecta el puerto.
    # Los arneses legacy sin él conservan el comportamiento (origen queda simulado).
    if callable(declarar_origen):
        deps["declarar_origen"] = declarar_origen
    deps["detalle_cierre"] = detalle_cierre
    return deps


def construir_dependencias_corrida(
    *,
    config: Any,
    postgres: Any,
    repositorio: Any,
    storage: Any,
    coordinador_contexto: Any,
    dinov2: Any = None,
    registro_inferencia: Any = None,
    proveedores_ia: Any = None,
    coordinar_redaccion_fn: Any = None,
    incluir_neurocnt: bool = True,
    accesos: dict[str, Any] | None = None,
    repositorio_neurocnt: Any = None,
    vlm_neurocnt: Any = None,
    evaluador_neurocnt: Any = None,
    consulta_proveedor: Any = None,
    config_neurocnt: Any = None,
    config_neurocnt_vlm: Any = None,
    config_neurocnt_evaluador: Any = None,
    config_ocr: Any = None,
    config_vlm: Any = None,
    config_runt: Any = None,
) -> dict[str, Callable[..., Any]]:
    """Raíz de composición reutilizable de una corrida.

    Extrae el cableado que antes vivía inline en ``__main__.corrida`` para que
    producción y el arnés E2E corran **la misma** composición con la IA
    congelada. Recibe adaptadores ya construidos (Postgres, Storage, DINOv2,
    proveedores) y las funciones del subtrabajo NeuroCNT; sin efectos de
    arranque (no abre señales, no corre el runtime).
    """
    if coordinar_redaccion_fn is None:
        from .orquestacion.redaccion import coordinar_redaccion as coordinar_redaccion_fn
    from .adaptadores.fuentes.exif import extraer_exif_saneado
    from .adaptadores.fuentes.c2pa import verificar_c2pa
    from .adaptadores.inferencia.catnet import FronteraCATNet, configuracion_validada

    if registro_inferencia is None and dinov2 is not None:
        registro_inferencia = {"dinov2_embeddings": dinov2}
    if accesos is None:
        accesos = {}

    def registrar_acceso(evidencia_id, motivo="analisis"):
        acceso = postgres.registrar_acceso(evidencia_id, motivo)
        if not acceso:
            raise RuntimeError("acceso de evidencia no autorizado")
        accesos[evidencia_id] = acceso
        return acceso

    def descargar(ids):
        originales = []
        for evidencia_id in ids:
            acceso = accesos.get(evidencia_id) or registrar_acceso(evidencia_id)
            if not acceso:
                raise RuntimeError("Storage no devolvió una referencia autorizada")
            originales.append(storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"]))
        return originales

    def resolver_derivada(evidencia_id: str) -> bytes:
        """Acceso auditado a la derivada minimizada antes de descargar sus bytes."""
        acceso = accesos.get(evidencia_id) or registrar_acceso(evidencia_id, "neurocnt")
        if not acceso:
            raise RuntimeError("Storage no devolvió una referencia autorizada de la derivada")
        return storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"])

    def escribir_derivada(evidencia_id, tipo, contenido, *, ancho_px, alto_px,
                          modelo_id, regiones_redactadas=None,
                          mime="image/jpeg", sufijo="jpg"):
        ruta = f"{evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.{sufijo}"
        storage.subir_derivada("evidencias-derivadas", ruta, contenido, mime)
        return {
            "evidencia_id": evidencia_id, "tipo": tipo, "ruta_storage": ruta,
            "sha256": hashlib.sha256(contenido).hexdigest(),
            "mime": mime, "tamano_bytes": len(contenido),
            "ancho_px": ancho_px, "alto_px": alto_px,
            "modelo_id": modelo_id, "regiones_redactadas": regiones_redactadas,
        }

    def borrar_derivada(ruta_storage):
        storage.borrar_derivada("evidencias-derivadas", ruta_storage)

    def _observar_evento(evento: dict) -> None:
        import json
        import logging

        try:
            logging.getLogger(__name__).info(
                "neurocnt_evento %s",
                # 2000: cabe el evento visual completo con sus motivos (5 × 160) sin cortar el JSON.
                json.dumps(evento, sort_keys=True, default=str)[:2000],
            )
        except Exception:  # noqa: BLE001
            pass

    if incluir_neurocnt:
        # Los adaptadores del subtrabajo se construyen con el mismo resolver
        # auditado que la corrida para no duplicar lógica ni abrir accesos
        # paralelos; se admiten inyectados para los arneses de prueba.
        if vlm_neurocnt is None and config_neurocnt_vlm is not None:
            from .adaptadores.inferencia.neurocnt_vlm import NeuroCNTVLMInntiDev

            vlm_neurocnt = NeuroCNTVLMInntiDev(
                configuracion=config_neurocnt_vlm,
                resolver_derivada=resolver_derivada,
                observador=_observar_evento,
            )
        if evaluador_neurocnt is None and config_neurocnt_evaluador is not None:
            from .adaptadores.inferencia.neurocnt_evaluador import NeuroCNTEvaluadorInntiDev

            evaluador_neurocnt = NeuroCNTEvaluadorInntiDev(
                configuracion=config_neurocnt_evaluador,
                observador=_observar_evento,
            )

    def ejecutar_neurocnt(trabajo, perfil):
        """Registra el subtrabajo de la corrida y ejecuta un ciclo durable."""
        del perfil
        from .orquestacion.neurocnt import ejecutar_subtrabajo_neurocnt

        return ejecutar_subtrabajo_neurocnt(
            trabajo,
            repositorio=repositorio_neurocnt,
            vlm=vlm_neurocnt,
            evaluador=evaluador_neurocnt,
            consulta_proveedor=consulta_proveedor,
            worker_id=config.worker_id,
            config=config_neurocnt,
            intervalo_latido_s=config.heartbeat_interval_s,
            observador=_observar_evento,
        )

    coordinador = coordinador_contexto
    deps = componer_dependencias(
        tomar_analisis=lambda: postgres.tomar_analisis(config.worker_id),
        perfil_por_id=postgres.perfil_por_id,
        almacen=SimpleNamespace(
            registrar_acceso=registrar_acceso,
            descargar_origen=lambda evidencia_id: descargar([evidencia_id])[0],
        ),
        repositorio=repositorio,
        llamar_pixelguard=ejecutar_pixelguard,
        completar=postgres.completar_analisis,
        reintentar=postgres.reintentar_analisis,
        marcar_incompleto=postgres.marcar_analisis_incompleto_definitivo,
        inspeccionar=inspeccionar_evidencias,
        metadatos_por_evidencia=postgres.metadatos_por_evidencia,
        origenes_por_evidencia=postgres.origenes_por_evidencia,
        buscar_vecinos=lambda ids: [
            row for evidencia_id in ids
            for row in postgres.buscar_vecinos(evidencia_id, 0.92)
        ],
        latir=postgres.latir_analisis,
        calcular_phash=computar_phash,
        persistir_phash=postgres.fijar_phash,
        buscar_vecinos_estructurado=postgres.buscar_vecinos_estructurado,
        construir_productores=lambda perfil: construir_productores_configurados(
            perfil, registro=registro_inferencia, configuracion_worker=config,
            proveedores_ia=proveedores_ia,
            config_runt=config_runt,
            catnet=FronteraCATNet(configuracion=configuracion_validada(
                runtime_dir=getattr(config, "catnet_runtime_dir", ""),
                runtime_python=getattr(config, "catnet_runtime_python", ""),
                source_dir=getattr(config, "catnet_source_dir", ""),
                pesos=getattr(config, "catnet_pesos", ""),
                manifiesto=getattr(config, "catnet_manifiesto", ""),
                timeout_ms=getattr(config, "catnet_timeout_ms", 450000),
                num_threads=getattr(config, "catnet_num_threads", 4),
                max_run_seconds=config.max_run_seconds,
            )),
            catnet_callbacks={
                "escribir_derivada": escribir_derivada,
                "confirmar_registro": repositorio.registrar_derivada,
                "borrar_derivada": borrar_derivada,
                # `getattr` tolera arneses con dobles que no exponen la consulta.
                "consultar_mapa": getattr(repositorio, "consultar_mapa_forense", None),
            },
        ),
        obtener_embedding_ca5=postgres.obtener_embedding_ca5,
        fijar_embedding_ca5=postgres.fijar_embedding_ca5,
        buscar_near_duplicates_ca5=postgres.buscar_near_duplicates_ca5,
        generar_embeddings_ca5=dinov2,
        configuracion_worker=config,
        obtener_contexto_geotemporal_reporte=postgres.obtener_contexto_geotemporal_reporte,
        coordinar_contexto=coordinador.preparar,
        persistir_contexto_geotemporal_reporte=postgres.persistir_contexto_geotemporal_reporte,
        persistir_etapas_cierre=repositorio.escribir_etapas,
        detalle_cierre=getattr(config, "cierre_detalle", "detallado"),
        # `getattr` tolera arneses con dobles que no exponen el adaptador RPC.
        declarar_origen=getattr(postgres, "declarar_origen_analisis", None),
    )
    # Apagado ordenado: el runtime devuelve a la cola la corrida que no terminó
    # dentro del margen (`liberar_analisis`, sin consumir intento).
    liberar = getattr(postgres, "liberar_analisis", None)
    if callable(liberar):
        deps["liberar"] = liberar
    deps.update({
        "extraer_exif_saneado": extraer_exif_saneado,
        "verificar_c2pa": verificar_c2pa,
        "coordinar_redaccion": coordinar_redaccion_fn,
        "consultar_derivada": repositorio.consultar_derivada,
        "escribir_derivada": escribir_derivada,
        "confirmar_registro": repositorio.registrar_derivada,
        "objetivo_redaccion": repositorio.objetivo_redaccion,
        # `marcar_derivada_verificada` vive en PostgresRepositorio (persistencia
        # SQL de la corrida), no en el adaptador RPC PostgresWorker.
        "marcar_derivada_verificada": repositorio.marcar_derivada_verificada,
        "persistir_senales_deterministicas": repositorio.persistir_senales_deterministicas,
        "persistir_parcial": repositorio.persistir_parcial,
    })
    # Lectura OCR de corridas que reutilizan la derivada ya publicada (p. ej. la
    # devolución de un expediente): la descarga usa la ubicación de la fila
    # redactada viva, nunca el original. Solo se inyecta si el repositorio expone
    # el accesor de ruta; sin él el puente no intenta nada (compat con arneses
    # que usan dobles sin el método).
    ruta_derivada = getattr(repositorio, "ruta_derivada_por_id", None)
    if callable(ruta_derivada):
        def descargar_derivada(derivada_id: str) -> bytes:
            acceso = ruta_derivada(derivada_id)
            if not acceso:
                raise RuntimeError("Storage no devolvió una referencia autorizada de la derivada")
            return storage.descargar_origen(acceso["bucket"], acceso["ruta_storage"])

        deps["descargar_derivada"] = descargar_derivada
    if incluir_neurocnt:
        deps["ejecutar_neurocnt"] = ejecutar_neurocnt
    # Lectura OCR de la placa objetivo (fail-closed): solo con la bandera, la
    # URL y el token presentes se inyecta el puerto que arma un consumidor por
    # evidencia con ubicación objetivo utilizable. Apagada/inefectiva -> la
    # clave no existe y `analisis.py` no pasa `ocr_consumidor` (cero llamadas).
    builder_ocr = construir_ocr_por_evidencia(config_ocr)
    if builder_ocr is not None:
        deps["ocr_por_evidencia"] = builder_ocr
    registrar_lectura = getattr(repositorio, "registrar_lectura_placa", None)
    if callable(registrar_lectura):
        deps["registrar_lectura_placa"] = registrar_lectura
    registrar_intento = getattr(repositorio, "registrar_intento_placa", None)
    if callable(registrar_intento):
        deps["registrar_intento_placa"] = registrar_intento
    # Ficha RUNT simulada: el puente de orquestación (`coordinar_runt`) usa este
    # puerto para persistir la ficha minimizada (UPDATE-only). Sin el método, el
    # puente queda sin destino y no inventa fila.
    registrar_ficha_runt = getattr(repositorio, "registrar_ficha_runt", None)
    if callable(registrar_ficha_runt):
        deps["registrar_ficha_runt"] = registrar_ficha_runt
    # Comparador de atributos del vehículo objetivo: la lectura de la ficha
    # registral y la persistencia UPDATE-only de la observación + comparación.
    # Sin los métodos, el comparador no lee ficha / no persiste (fail-closed).
    leer_objetivo_vehiculo = getattr(repositorio, "leer_objetivo_vehiculo", None)
    if callable(leer_objetivo_vehiculo):
        deps["leer_objetivo_vehiculo"] = leer_objetivo_vehiculo
    registrar_comparador = getattr(repositorio, "registrar_comparador_vehiculo", None)
    if callable(registrar_comparador):
        deps["registrar_comparador_vehiculo"] = registrar_comparador
    if config_runt is not None:
        deps["config_runt"] = config_runt
    # Puertos VLM: persistencia de clasificación (fuente vlm) y detecciones. Sin
    # los métodos del repositorio la etapa se corrige igual a `fallido`, pero no
    # se declara persistencia (fail-closed).
    registrar_clasificacion = getattr(repositorio, "registrar_clasificacion_vlm", None)
    if callable(registrar_clasificacion):
        deps["registrar_clasificacion_vlm"] = registrar_clasificacion
    registrar_detecciones = getattr(repositorio, "registrar_detecciones_vlm", None)
    if callable(registrar_detecciones):
        deps["registrar_detecciones_vlm"] = registrar_detecciones
    # Plazo e intentos del VLM: `modelos_ia.parametros` de la fila declarada. Sin el
    # puerto no se arma consumidor (fail-closed, cero llamadas).
    parametros_modelo = getattr(repositorio, "parametros_modelo", None)
    if callable(parametros_modelo):
        deps["parametros_modelo"] = parametros_modelo
    # VLM innti: credencial vigente y destino validado por allowlist. El modelo
    # se resuelve desde la declaración del perfil, no desde acá.
    if proveedores_ia is not None:
        deps["proveedores_ia"] = proveedores_ia
    if config_vlm is not None:
        deps["vlm_config"] = config_vlm
    return deps
