"""Adaptador de perfil: la fila de perfil_por_id + el catálogo cargan en PixelGuard."""

from __future__ import annotations

import pytest
from dobles_simulador import modelo_id_de

from qtpillo_simulador.perfil import MOTOR_LOCAL, PerfilNoAdaptable, preparar_perfil


def test_fila_del_seed_carga_con_el_catalogo(perfil_seed_fila, catalogo_seed):
    perfil_sim = preparar_perfil(perfil_seed_fila, catalogo_seed)
    perfil = perfil_sim.perfil
    assert perfil.perfil_id == perfil_seed_fila["perfil_id"]
    assert perfil_sim.clave == "perfil-2026-09-v1"
    assert perfil_sim.calibrado is False
    assert len(perfil.pipeline_etapas) == 16
    assert perfil.umbrales["ia_generada_prob"]["familia"] == "ia_generada"
    assert perfil.umbrales["ia_generada_prob"]["politica"] == "bloqueante"
    assert perfil.umbrales["calidad_imagen"]["politica"] == "informativa"
    assert perfil_sim.senales_catalogo_activas == 17


def test_reparto_de_senales_entre_dos_modelos(perfil_seed_fila, catalogo_seed):
    perfil_sim = preparar_perfil(perfil_seed_fila, catalogo_seed)
    assert perfil_sim.modelo_por_senal["phash_dup"] == modelo_id_de("hash-phash-imagehash")
    assert perfil_sim.modelo_por_senal["embedding_near_dup"] == modelo_id_de("embedding-dinov2-base")
    assert perfil_sim.modelo_por_senal["trufor_prob"] == modelo_id_de("splicing-trufor")
    assert perfil_sim.modelo_por_senal["splicing_prob"] == modelo_id_de("splicing-catnet")
    assert perfil_sim.modelo_por_senal["ia_generada_prob"] == modelo_id_de("detector-ia-siglip-dinov2")
    productores = perfil_sim.perfil.productores_por_etapa
    assert sorted(sum((list(d.senales_esperadas) for d in productores["duplicados"]), [])) == ["embedding_near_dup", "phash_dup"]
    assert all(len(d.senales_esperadas) == 1 for d in productores["splicing"])


def test_etapas_sin_modelo_reciben_productor_estructural(perfil_seed_fila, catalogo_seed):
    perfil_sim = preparar_perfil(perfil_seed_fila, catalogo_seed)
    for etapa in ("integridad", "exif_gps", "contexto", "runt", "miniatura"):
        declaraciones = perfil_sim.perfil.productores_por_etapa[etapa]
        assert [d.modelo_id for d in declaraciones] == [MOTOR_LOCAL]
        assert perfil_sim.modelo_de_etapa(etapa) is None, "MOTOR_LOCAL nunca llega a la base"
    assert perfil_sim.modelo_de_etapa("redaccion") == modelo_id_de("redaccion-egoblur-gen2")
    assert perfil_sim.modelo_de_etapa("clasificacion_vlm") == modelo_id_de("vlm-claude-haiku-4-5")


def test_no_sobrescribe_familia_ni_politica_explicitas(perfil_pixelguard_fila, catalogo_seed):
    perfil_sim = preparar_perfil(perfil_pixelguard_fila, catalogo_seed)
    assert perfil_sim.perfil.umbrales["splicing_prob"]["politica"] == "degradante"
    assert perfil_sim.perfil.pipeline_etapas == ("integridad", "contexto", "duplicados", "score")


def test_senal_fuera_del_catalogo_es_error(perfil_seed_fila, catalogo_seed):
    import copy

    fila = copy.deepcopy(perfil_seed_fila)
    fila["umbrales"]["senales"]["senal_inventada"] = {"normalizacion": "identidad", "params": {}, "umbral": None, "veto": None}
    with pytest.raises(PerfilNoAdaptable):
        preparar_perfil(fila, catalogo_seed)


def test_fila_vacia_es_error(catalogo_seed):
    with pytest.raises(PerfilNoAdaptable):
        preparar_perfil({}, catalogo_seed)
