"""Guardas, exits y dobles del arnés E2E local del pipeline (T5)."""

from __future__ import annotations

import copy
import math

import pytest

from qtpillo_worker import pipeline_e2e_cli as cli
from qtpillo_worker.contratos_perfil import (
    cargar_snapshot_perfil,
    perfil_desde_snapshot,
    verificar_desvio_snapshot,
)
from qtpillo_worker.pipeline_e2e_dobles import (
    REGIONES_REDACTADAS_CANONICAS,
    doble_redaccion,
    vector_determinista,
)
from qtpillo_worker.pipeline_e2e_fixture import ErrorE2E

BASE = {
    "QTPILLO_ENTORNO": "desarrollo",
    "QTPILLO_DATABASE_URL": "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    "SUPABASE_URL": "http://127.0.0.1:54321",
    "SUPABASE_SERVICE_ROLE_KEY": "clave",
}


def test_exit_3_sin_opt_in(monkeypatch, capsys):
    monkeypatch.delenv("PIPELINE_E2E", raising=False)
    assert cli.main([]) == 3
    assert "pipeline_e2e_no_habilitada" in capsys.readouterr().out


def test_guarda_entorno_invalido():
    env = {**BASE, "QTPILLO_ENTORNO": "produccion"}
    with pytest.raises(ErrorE2E) as exc:
        cli._cargar_entorno(env)
    assert exc.value.codigo == "pipeline_e2e_entorno_invalido"


def test_guarda_destino_no_local():
    env = {**BASE, "SUPABASE_URL": "https://remoto.example.com"}
    with pytest.raises(ErrorE2E) as exc:
        cli._cargar_entorno(env)
    assert exc.value.codigo == "pipeline_e2e_destino_no_local"


def test_guarda_imagen_ausente():
    env = {**BASE, "QTPILLO_E2E_IMAGEN": "/ruta/que/no/existe.jpeg"}
    with pytest.raises(ErrorE2E) as exc:
        cli._cargar_entorno(env)
    assert exc.value.codigo == "pipeline_e2e_imagen_ausente"


def test_tabla_de_expectativas_completa():
    assert len(cli.EXPECTATIVAS) == 16
    for estado in cli.EXPECTATIVAS.values():
        assert estado in {"ok", "omitida", "fallido", "pendiente"}


def test_comparar_etapas_sin_desvios():
    etapas = [{"etapa": e, "estado": s} for e, s in cli.EXPECTATIVAS.items()]
    assert cli._comparar_etapas(etapas) == []


def test_comparar_etapas_detecta_desvio():
    etapas = [{"etapa": e, "estado": s} for e, s in cli.EXPECTATIVAS.items()]
    etapas[0] = {"etapa": etapas[0]["etapa"], "estado": "fallido"}
    desvios = cli._comparar_etapas(etapas)
    assert len(desvios) == 1
    assert desvios[0]["etapa"] == etapas[0]["etapa"]


def test_vector_determinista_es_reproducible_y_normalizado():
    vector_a = vector_determinista(b"imagen")
    vector_b = vector_determinista(b"imagen")
    vector_c = vector_determinista(b"otra")
    assert vector_a == vector_b
    assert vector_a != vector_c
    assert len(vector_a) == 768
    norma = math.sqrt(sum(v * v for v in vector_a))
    assert abs(norma - 1.0) <= 1e-5


def test_doble_redaccion_reutiliza_si_hay_derivada():
    resultado = doble_redaccion(
        "e1", b"x", modelo_id="m1",
        consultar_derivada=lambda _eid, _modelo: "derivada-1",
    )
    assert resultado["reutilizada"] is True
    assert resultado["derivada_id"] == "derivada-1"
    assert resultado["artefactos"] == []


def test_doble_redaccion_publica_redactada_y_miniatura():
    publicadas = []
    regiones_por_tipo = {}

    def escribir(evidencia_id, tipo, contenido, **kwargs):
        publicadas.append(tipo)
        regiones_por_tipo[tipo] = kwargs.get("regiones_redactadas")
        return {"evidencia_id": evidencia_id, "tipo": tipo, "ruta_storage": "r"}

    resultado = doble_redaccion(
        "e1", b"x", modelo_id="m1",
        consultar_derivada=lambda _eid, _modelo: None,
        escribir_derivada=escribir,
        confirmar_registro=lambda artefacto: artefacto,
    )
    assert publicadas == ["redactada", "miniatura"]
    assert resultado["reutilizada"] is False
    assert len(resultado["artefactos"]) == 2
    # El doble emite el formato canónico ({tipo, bbox}) que publica NeuralMask,
    # cubriendo localmente el seam de `artefactos[].regiones_redactadas`.
    assert regiones_por_tipo["redactada"] == REGIONES_REDACTADAS_CANONICAS
    assert regiones_por_tipo["miniatura"] == REGIONES_REDACTADAS_CANONICAS


def _observado_conforme() -> dict:
    """Observado mínimo que cumple todos los tramos del recorrido."""
    return {
        "estado_analisis": "completado",
        "near_dup": {"estado_evaluacion": "evaluada", "valor": 0.99, "candidato_id": "c"},
        "score": {"valor": 50.0, "decision": "revisar", "score_card": True},
        "derivadas": 2,
        "cadena_integra": True,
        "senales_evaluadas_min": 6,
        "etapas": [],
    }


def test_recorrido_conforme_ok():
    assert cli._recorrido_conforme(
        _observado_conforme(), {"iguales": True, "desvios": []}, 6, [],
    ) is True


def test_recorrido_no_conforme_por_desvio_snapshot():
    """Reglas locales distintas al snapshot congelado ⇒ no conforme."""
    desvio = {"iguales": False, "desvios": [{"campo": "minimo_senales"}]}
    assert cli._recorrido_conforme(
        _observado_conforme(), desvio, 6, [],
    ) is False


def test_recorrido_no_conforme_por_piso_de_senales():
    """Menos señales evaluadas que el piso del perfil ⇒ no conforme."""
    observado = _observado_conforme()
    observado["senales_evaluadas_min"] = 2
    assert cli._recorrido_conforme(
        observado, {"iguales": True, "desvios": []}, 6, [],
    ) is False


def test_recorrido_no_conforme_sin_minimo_senales():
    """Un piso ausente nunca se interpreta como conforme."""
    assert cli._recorrido_conforme(
        _observado_conforme(), {"iguales": True, "desvios": []}, None, [],
    ) is False


def test_desvio_snapshot_detecta_minimo_senales_distinto():
    """El comparador real marca un desvío cuando el piso local difiere."""
    snapshot = cargar_snapshot_perfil()
    local = perfil_desde_snapshot(snapshot)
    assert verificar_desvio_snapshot(local, snapshot)["iguales"] is True

    alterado = copy.deepcopy(snapshot)
    alterado["perfil"]["pipeline"]["minimo_senales"] = 7
    local_alterado = perfil_desde_snapshot(alterado)
    resultado = verificar_desvio_snapshot(local_alterado, snapshot)
    assert resultado["iguales"] is False
    assert any(d["campo"] == "minimo_senales" for d in resultado["desvios"])