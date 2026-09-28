"""Cobertura de composición y caminos CA4 sin PostgreSQL ni Storage."""

from types import SimpleNamespace

import pytest

from qtpillo_worker.composicion import (
    componer_dependencias,
    construir_productores_configurados,
)
from qtpillo_worker.adaptadores.inferencia.productores import (
    _productor_near_duplicates,
    construir_productores_por_etapa,
)
from qtpillo_pixelguard.contratos import ProductorDeclaracion
from qtpillo_worker.orquestacion.analisis import procesar_corrida


def _componentes():
    repositorio = SimpleNamespace(
        persistir_resultado=lambda *_args: None,
    )
    almacen = SimpleNamespace(
        registrar_acceso=lambda *_args: None,
        descargar_origen=lambda evidencia_id: evidencia_id.encode(),
    )
    return almacen, repositorio


def _deps_base(perfil, *, preparar, metadata, extras=None, intento=1):
    llamadas = []
    trabajo = {
        "analisis_id": "analisis-ca4",
        "reporte_id": "reporte-ca4",
        "perfil_ejecucion_id": "perfil-ca4",
        "intento": intento,
        "evidencia_ids": ["e1", "e2"],
    }
    deps = {
        "tomar_analisis": lambda: trabajo,
        "perfil_por_id": lambda _perfil_id: perfil,
        "registrar_acceso": lambda *_args: None,
        "descargar_origen": lambda _ids: [b"uno", b"dos"],
        "inspeccionar_integridad": lambda _originales, _metadatos: [],
        "metadatos_por_evidencia": lambda _ids: metadata,
        "preparar_duplicados": preparar,
        "llamar_pixelguard": lambda *_args, **_kwargs: {},
        "validar": lambda *_args, **_kwargs: None,
        "persistir": lambda *_args: llamadas.append("persistir"),
        "completar": lambda _id: llamadas.append("completar"),
        "reintentar": lambda *_args: llamadas.append("reintentar"),
        "marcar_incompleto": lambda *_args: llamadas.append("incompleto"),
        "latir": lambda _id: None,
    }
    deps.update(extras or {})
    return deps, llamadas


def test_composicion_inyecta_preparacion_y_fabrica_ca4():
    almacen, repositorio = _componentes()
    orden = []

    def calcular(original):
        orden.append(("calcular", original))
        return 1

    def persistir(evidencia_id, phash):
        orden.append(("fijar", evidencia_id, phash))

    def buscar(evidencia_id, ventana, limite):
        orden.append(("buscar", evidencia_id, ventana, limite))
        return [{"evidencia_id": f"vecino-{evidencia_id}"}]

    def fabricar(_perfil):
        return {"duplicados": []}

    deps = componer_dependencias(
        tomar_analisis=lambda: None,
        perfil_por_id=lambda _id: None,
        almacen=almacen,
        repositorio=repositorio,
        llamar_pixelguard=lambda *_args: None,
        completar=lambda _id: None,
        reintentar=lambda *_args: None,
        marcar_incompleto=lambda *_args: None,
        calcular_phash=calcular,
        persistir_phash=persistir,
        buscar_vecinos_estructurado=buscar,
        construir_productores=fabricar,
    )
    perfil = SimpleNamespace(duplicados_ventana_dias=3650, duplicados_limite_candidatos=1000)

    contextos = deps["preparar_duplicados"](
        ["e1", "e2"], [b"a", b"b"], perfil, [{"m": 1}, {"m": 2}]
    )

    assert "productores_por_etapa" in deps
    assert deps["productores_por_etapa"] is fabricar
    assert list(contextos) == ["e1", "e2"]
    assert orden == [
        ("calcular", b"a"),
        ("fijar", "e1", "0000000000000001"),
        ("buscar", "e1", 3650, 1000),
        ("calcular", b"b"),
        ("fijar", "e2", "0000000000000001"),
        ("buscar", "e2", 3650, 1000),
    ]


def test_fabrica_resuelve_productor_clave_y_modelo_en_precedencia():
    declaracion = ProductorDeclaracion(
        productor_id="productor-preferido",
        modelo_id="22222222-2222-4222-8222-222222222222",
        modelo_clave="modelo-preferido",
        senales_esperadas=(),
    )
    perfil = type("Perfil", (), {"productores_por_etapa": {"recaptura": (declaracion,)}, "recaptura": None})()
    por_productor = lambda _ctx: {"mediciones_por_evidencia": {}}
    por_clave = lambda _ctx: {"mediciones_por_evidencia": {}}
    por_modelo = lambda _ctx: {"mediciones_por_evidencia": {}}

    ejecutores = construir_productores_por_etapa(
        perfil,
        registro={
            declaracion.productor_id: por_productor,
            declaracion.modelo_clave: por_clave,
            declaracion.modelo_id: por_modelo,
        },
    )
    assert ejecutores["recaptura"][0].callable is por_productor

    solo_clave = construir_productores_por_etapa(
        perfil, registro={declaracion.modelo_clave: por_clave}
    )
    assert solo_clave["recaptura"][0].callable is por_clave

    solo_modelo = construir_productores_por_etapa(
        perfil, registro={declaracion.modelo_id: por_modelo}
    )
    assert solo_modelo["recaptura"][0].callable is por_modelo


@pytest.mark.parametrize(
    "dinov2_modelo_dir",
    [None, "/srv/modelos/dinov2-base-f9e44c8"],
    ids=["pre-siembra-sin-dir", "pre-siembra-con-dir"],
)
def test_near_dup_registra_productor_real_con_capacidad_dinov2(dinov2_modelo_dir):
    """T3a: con la capacidad DINOv2 pre-sembrada, el near-dup resuelve al real.

    Repro del fallo 836eae59: `__main__` pre-siembra `dinov2_embeddings`, el
    bloque que construye el adaptador no corre y el near-dup caía al fail-closed.
    """
    declaracion = ProductorDeclaracion(
        productor_id="dinov2_near_duplicates",
        modelo_id="22222222-2222-4222-8222-222222222222",
        senales_esperadas=("embedding_near_dup",),
    )
    perfil = SimpleNamespace(productores_por_etapa={"duplicados": (declaracion,)})

    ejecutores = construir_productores_por_etapa(
        perfil,
        registro={"dinov2_embeddings": lambda _ctxs: {"embeddings": []}},
        dinov2_modelo_dir=dinov2_modelo_dir,
    )

    ejecutor = ejecutores["duplicados"][0]
    assert ejecutor.callable is _productor_near_duplicates
    assert ejecutor.callable({})["mediciones_por_evidencia"] == {}


def test_near_dup_sin_capacidad_dinov2_reporta_omitida():
    """T3a negativo: sin dir ni pre-siembra el productor declarado sin adaptador
    se reporta omitido con causa (no falla ni fabrica valor)."""
    declaracion = ProductorDeclaracion(
        productor_id="dinov2_near_duplicates",
        modelo_id="22222222-2222-4222-8222-222222222222",
        senales_esperadas=("embedding_near_dup",),
    )
    perfil = SimpleNamespace(
        productores_por_etapa={"duplicados": (declaracion,)},
        umbrales={"embedding_near_dup": {"familia": "duplicado"}},
    )

    ejecutores = construir_productores_por_etapa(
        perfil, registro={}, dinov2_modelo_dir=None
    )

    ejecutor = ejecutores["duplicados"][0]
    assert getattr(ejecutor.callable, "no_disponible", False) is True
    salida = ejecutor.callable({"e1": {"original": b"x", "origen_dato": "real"}})
    medicion = salida["mediciones_por_evidencia"]["e1"][0]
    assert medicion["clave"] == "embedding_near_dup"
    assert medicion["estado"] == "omitida"
    assert medicion["motivo_omision"] == "desactivada_por_configuracion"
    assert medicion["valor"] is None
    assert medicion["detalle"]["causa"] == "adaptador_no_disponible"


def test_composicion_productiva_no_autodescubre_puertos_contexto_geotemporal():
    almacen, repositorio = _componentes()
    with pytest.raises(ValueError, match="puertos_contexto_geotemporal_no_inyectados"):
        componer_dependencias(
            tomar_analisis=lambda: None,
            perfil_por_id=lambda _id: None,
            almacen=almacen,
            repositorio=repositorio,
            llamar_pixelguard=lambda *_args: None,
            completar=lambda _id: None,
            reintentar=lambda *_args: None,
            marcar_incompleto=lambda *_args: None,
            configuracion_worker=SimpleNamespace(entorno="produccion"),
        )


def test_composicion_productiva_propaga_directorio_dinov2(monkeypatch):
    llamadas = {}

    def fabrica(perfil, *, registro, dinov2_modelo_dir):
        llamadas.update(
            perfil=perfil,
            registro=registro,
            dinov2_modelo_dir=dinov2_modelo_dir,
        )
        return {}

    monkeypatch.setattr(
        "qtpillo_worker.adaptadores.inferencia.construir_productores_por_etapa",
        fabrica,
    )
    perfil = object()
    registro = {"dinov2_embeddings": object()}
    config = SimpleNamespace(dinov2_modelo_dir="/srv/modelos/dinov2-base-f9e44c8")

    assert construir_productores_configurados(
        perfil, registro=registro, configuracion_worker=config
    ) == {}
    assert llamadas == {
        "perfil": perfil,
        "registro": registro,
        "dinov2_modelo_dir": "/srv/modelos/dinov2-base-f9e44c8",
    }


def test_camino_normal_reusa_metadatos_y_completa_sin_error_local():
    perfil = SimpleNamespace(umbrales={"sha256_dup": {}}, modelos_por_etapa={})
    metadatos = [{"evidencia": "e1"}, {"evidencia": "e2"}]
    preparados = []

    def preparar(ids, originales, _perfil, metas):
        preparados.append((list(ids), list(originales), metas))
        return {
            evidencia_id: {
                "original": original,
                "metadatos": metas[indice],
                "vecinos": {"estado": "ok", "candidatos": []},
            }
            for indice, (evidencia_id, original) in enumerate(zip(ids, originales))
        }

    deps, llamadas = _deps_base(perfil, preparar=preparar, metadata=metadatos)
    decision = procesar_corrida(deps)

    assert decision.accion == "completar"
    assert preparados == [(["e1", "e2"], [b"uno", b"dos"], metadatos)]
    assert llamadas == ["persistir", "completar"]


def test_procesar_corrida_propaga_intento_1based_a_pixelguard():
    """T2: el worker entrega el intento 1-based recibido, sin sumar 1.

    Cubre la ruta legacy (ejecutores) y la multi-productor (productores).
    """
    perfil = SimpleNamespace(umbrales={"sha256_dup": {}}, modelos_por_etapa={})

    def preparar(ids, originales, _perfil, metas):
        return {
            evidencia_id: {
                "original": original,
                "metadatos": metas[indice],
                "vecinos": {"estado": "ok", "candidatos": []},
            }
            for indice, (evidencia_id, original) in enumerate(zip(ids, originales))
        }

    productores = {"duplicados": [SimpleNamespace(callable=lambda _ctx: {})]}
    for intento in (1, 3):
        for extras_productores in ({}, {"productores_por_etapa": productores}):
            capturado = {}

            def llamar(*_args, **kwargs):
                capturado["intento"] = kwargs.get("intento")
                return {}

            deps, llamadas = _deps_base(
                perfil,
                preparar=preparar,
                metadata=[{"evidencia": "e1"}, {"evidencia": "e2"}],
                extras={"llamar_pixelguard": llamar, **extras_productores},
                intento=intento,
            )
            decision = procesar_corrida(deps)

            assert decision.accion == "completar"
            assert capturado["intento"] == intento
            assert llamadas == ["persistir", "completar"]


def test_camino_parcial_prepara_solo_validas_y_no_cierra_global():
    perfil = SimpleNamespace(umbrales={"sha256_dup": {}}, modelos_por_etapa={})
    preparados = []

    def preparar(ids, originales, _perfil, metas):
        preparados.append((list(ids), list(originales), list(metas)))
        return {
            "e2": {
                "original": originales[0],
                "metadatos": metas[0],
                "vecinos": {"estado": "ok", "candidatos": []},
            }
        }

    parcial = []
    extras = {
        "coordinar_redaccion": lambda evidencia_id, *_args, **_kwargs: (
            (_ for _ in ()).throw(RuntimeError("redaccion fallida"))
            if evidencia_id == "e1" else {"artefactos": []}
        ),
        "persistir_parcial": lambda *_args: parcial.append(True),
    }
    deps, llamadas = _deps_base(
        perfil,
        preparar=preparar,
        metadata=[{"evidencia": "e1"}, {"evidencia": "e2"}],
        extras=extras,
    )

    decision = procesar_corrida(deps)

    assert decision.accion == "reintentar_analisis"
    assert preparados == [(["e2"], [b"dos"], [{"evidencia": "e2"}])]
    assert parcial == [True]
    assert llamadas == ["reintentar"]


def test_fallo_rpc_estructurado_reintenta_y_no_fabrica_false():
    perfil = SimpleNamespace(umbrales={"sha256_dup": {}}, modelos_por_etapa={})

    def preparar(*_args):
        raise RuntimeError("RPC estructurado no disponible")

    deps, llamadas = _deps_base(
        perfil,
        preparar=preparar,
        metadata=[{}, {}],
    )

    decision = procesar_corrida(deps)

    assert decision.accion == "reintentar_analisis"
    assert llamadas == ["reintentar"]


def test_composicion_propaga_proveedores_ia_al_productor_remoto():
    """CA8: la composición entrega gobierno y clave al productor remoto."""
    from types import SimpleNamespace

    from qtpillo_pixelguard.contratos import ProductorDeclaracion
    from qtpillo_worker.adaptadores.inferencia.ia_generada import GobiernoIA

    declaracion = ProductorDeclaracion(
        productor_id="ia_generada_remota_shadow",
        modelo_id="22222222-2222-4222-8222-222222222222",
        modelo_clave="innti-dev",
        senales_esperadas=("ia_generada_prob",),
        timeout_ms=30000,
        insumos=("original",),
    )
    perfil = SimpleNamespace(
        recaptura=None,
        ia_generada={
            "modo": "shadow", "servicio": "innti-dev",
            "revision_autorizada": "innti-dev+prompt:ia-generada.v2",
            "prompt_version": "ia-generada.v2",
            "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
        },
        productores_por_etapa={"ia_generada": (declaracion,)},
    )
    configuracion = SimpleNamespace(dinov2_modelo_dir=None)
    gobierno = GobiernoIA(autorizacion=lambda: None)
    productores = construir_productores_configurados(
        perfil,
        registro={},
        configuracion_worker=configuracion,
        proveedores_ia={"gobierno": gobierno, "api_key": "clave"},
    )
    ejecutor = productores["ia_generada"][0]
    assert ejecutor.declaracion.senales_esperadas == ("ia_generada_prob",)
    assert "clave" not in repr(ejecutor.callable)
