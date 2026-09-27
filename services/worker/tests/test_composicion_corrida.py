"""Tests de la raíz de composición reutilizable (T1, CA-robustez-bucle-live)."""

from __future__ import annotations

from types import SimpleNamespace

from qtpillo_worker.composicion import construir_dependencias_corrida

CLAVES_ESPERADAS = {
    "tomar_analisis", "perfil_por_id", "registrar_acceso", "descargar_origen",
    "inspeccionar_integridad", "metadatos_por_evidencia", "origenes_por_evidencia",
    "buscar_vecinos", "llamar_pixelguard", "persistir", "completar", "reintentar",
    "marcar_incompleto", "latir", "preparar_duplicados", "productores_por_etapa",
    "obtener_embedding_ca5", "fijar_embedding_ca5", "buscar_near_duplicates_ca5",
    "configuracion_worker",
    "obtener_contexto_geotemporal_reporte", "coordinar_contexto",
    "persistir_contexto_geotemporal_reporte", "extraer_exif_saneado",
    "verificar_c2pa", "coordinar_redaccion", "consultar_derivada",
    "escribir_derivada", "confirmar_registro", "objetivo_redaccion",
    "persistir_senales_deterministicas",
    "marcar_derivada_verificada", "persistir_parcial", "persistir_etapas_cierre",
    "detalle_cierre",
}


def _config(**extra):
    base = dict(
        worker_id="worker-test", max_run_seconds=540, entorno="desarrollo",
        dinov2_modelo_dir=None, heartbeat_interval_s=30, cierre_detalle="detallado",
        catnet_runtime_dir="", catnet_runtime_python="", catnet_source_dir="",
        catnet_pesos="", catnet_manifiesto="", catnet_timeout_ms=450000,
        catnet_num_threads=4,
    )
    base.update(extra)
    return SimpleNamespace(**base)


def _fakes():
    postgres = SimpleNamespace(
        registrar_acceso=lambda *_a, **_k: {"bucket": "b", "ruta_storage": "r"},
        tomar_analisis=lambda *_a: None,
        perfil_por_id=lambda *_a: None,
        metadatos_por_evidencia=lambda *_a: [],
        origenes_por_evidencia=lambda *_a: [],
        buscar_vecinos=lambda *_a: [],
        latir_analisis=lambda *_a: None,
        fijar_phash=lambda *_a: None,
        buscar_vecinos_estructurado=lambda *_a: [],
        completar_analisis=lambda *_a: None,
        reintentar_analisis=lambda *_a: None,
        marcar_analisis_incompleto_definitivo=lambda *_a: None,
        obtener_embedding_ca5=lambda *_a: None,
        fijar_embedding_ca5=lambda *_a: None,
        buscar_near_duplicates_ca5=lambda *_a: [],
        obtener_contexto_geotemporal_reporte=lambda *_a: None,
        persistir_contexto_geotemporal_reporte=lambda *_a: None,
    )
    repositorio = SimpleNamespace(
        persistir_resultado=lambda *_a, **_k: None,
        persistir_parcial=lambda *_a, **_k: None,
        persistir_senales_deterministicas=lambda *_a: None,
        registrar_derivada=lambda *_a: None,
        consultar_derivada=lambda *_a: None,
        escribir_etapas=lambda *_a, **_k: None,
        objetivo_redaccion=lambda *_a: {"placa_objetivo_por_evidencia": {}},
        marcar_derivada_verificada=lambda *_a: "evidencias_derivada_verificada",
    )
    storage = SimpleNamespace(
        descargar_origen=lambda *_a: b"",
        subir_derivada=lambda *_a: None,
        borrar_derivada=lambda *_a: None,
    )
    coordinador = SimpleNamespace(preparar=lambda datos: {"contexto": datos})
    return postgres, repositorio, storage, coordinador


def _construir(**overrides):
    postgres, repositorio, storage, coordinador = _fakes()
    kwargs = dict(
        config=_config(), postgres=postgres, repositorio=repositorio,
        storage=storage, coordinador_contexto=coordinador, incluir_neurocnt=False,
    )
    kwargs.update(overrides)
    return construir_dependencias_corrida(**kwargs)


def test_mapa_de_deps_con_claves_esperadas():
    deps = _construir()
    assert CLAVES_ESPERADAS <= set(deps)
    assert callable(deps["productores_por_etapa"])
    assert callable(deps["persistir"])
    assert callable(deps["persistir_parcial"])
    assert callable(deps["persistir_etapas_cierre"])
    assert deps["detalle_cierre"] == "detallado"
    # NeuroCNT no se arma cuando `incluir_neurocnt=False`.
    assert "ejecutar_neurocnt" not in deps


def test_semilla_productiva_dinov2_registra_near_dup():
    perfil = SimpleNamespace(
        recaptura=None, ia_generada=None, splicing=None,
        productores_por_etapa={"duplicados": (SimpleNamespace(
            productor_id="dinov2_near_duplicates", modelo_clave="embedding-dinov2-base",
            modelo_id="00000000-0000-4000-8000-000000000001",
            senales_esperadas=("embedding_near_dup",), timeout_ms=None, insumos=(),
        ),)},
    )

    def doble(_contextos):
        return {"mediciones_por_evidencia": {}, "embeddings": [], "artefactos": [],
                "metricas": {}}

    deps = _construir(dinov2=doble)
    productores = deps["productores_por_etapa"](perfil)
    ejecutor = productores["duplicados"][0]
    assert getattr(ejecutor.callable, "no_disponible", False) is False


def test_fail_closed_de_la_semilla_sin_dinov2():
    perfil = SimpleNamespace(
        recaptura=None, ia_generada=None, splicing=None,
        productores_por_etapa={"duplicados": (SimpleNamespace(
            productor_id="dinov2_near_duplicates", modelo_clave="embedding-dinov2-base",
            modelo_id="00000000-0000-4000-8000-000000000001",
            senales_esperadas=("embedding_near_dup",), timeout_ms=None, insumos=(),
        ),)},
    )
    deps = _construir(dinov2=None)
    productores = deps["productores_por_etapa"](perfil)
    ejecutor = productores["duplicados"][0]
    assert getattr(ejecutor.callable, "no_disponible", False) is True


def test_coordinar_redaccion_inyectado():
    marcador = lambda *_a, **_k: {"artefactos": []}
    deps = _construir(coordinar_redaccion_fn=marcador)
    assert deps["coordinar_redaccion"] is marcador


def test_marcar_derivada_verificada_proviene_del_repositorio():
    _, repositorio, _, _ = _fakes()
    deps = _construir(repositorio=repositorio)
    assert deps["marcar_derivada_verificada"] is repositorio.marcar_derivada_verificada


def test_objetivo_redaccion_proviene_del_repositorio():
    _, repositorio, _, _ = _fakes()
    deps = _construir(repositorio=repositorio)
    assert deps["objetivo_redaccion"] is repositorio.objetivo_redaccion


def test_raiz_productiva_bindea_puertos_del_repositorio():
    """La raíz real (PostgresWorker + PostgresRepositorio) no referencia atributos ausentes.

    Los dobles con `SimpleNamespace` podían ocultar un `postgres.marcar_derivada_verificada`
    inexistente; con los adaptadores reales la raíz debe construirse sin AttributeError.
    """
    from qtpillo_worker.adaptadores.postgres import PostgresWorker
    from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio

    postgres = PostgresWorker("postgres://test")
    repositorio = PostgresRepositorio("postgres://test")
    deps = _construir(postgres=postgres, repositorio=repositorio)
    assert deps["marcar_derivada_verificada"] == repositorio.marcar_derivada_verificada
    assert deps["objetivo_redaccion"] == repositorio.objetivo_redaccion


def test_detalle_cierre_configurable():
    deps = _construir(config=_config(cierre_detalle="minimo"))
    assert deps["detalle_cierre"] == "minimo"
