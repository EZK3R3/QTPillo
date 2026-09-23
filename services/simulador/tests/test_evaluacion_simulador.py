"""`evaluacion generar|registrar`: contrato, coherencia y única vía de escritura."""

from __future__ import annotations

import json

import pytest
from backoffice_contracts import incoherencias_evaluacion
from dobles_simulador import PERFIL_SEED_ID, ConexionFalsa

from qtpillo_simulador import evaluacion
from qtpillo_simulador.esquemas import validar


def test_generar_es_valido_coherente_y_simulado():
    payload = evaluacion.generar(particion="test", fecha="2026-09-15T14:00:00Z", semilla=42, perfil_ejecucion_id=PERFIL_SEED_ID)
    validar(payload, "evaluacion_corrida.v1")
    assert incoherencias_evaluacion(payload) == []
    assert payload["origen_dato"] == "simulado"
    assert payload["herramienta"] == {"nombre": "qtpillo-simulador", "version": "0.1.0", "commit": None}
    assert payload["dataset"] == {"version": "ds-2026-09-v1", "hash": payload["dataset"]["hash"], "particion": "test", "semilla": 42}
    assert payload["ejecutada_en"] == "2026-09-15T14:00:00Z"
    assert payload["resultados"]["cobertura"] == {"corridas_reales": 0, "corridas_simuladas": 45, "tasa_real": 0}
    assert {e["etapa"] for e in payload["resultados"]["latencias"]} == set(evaluacion.ETAPAS) | {"total"}
    assert all(item["p50_ms"] <= item["p95_ms"] for item in payload["resultados"]["latencias"])
    assert len(json.dumps(payload)) < 20000


@pytest.mark.parametrize("semilla", [0, 1, 7, 99, 2026])
@pytest.mark.parametrize("particion", ["train", "valid", "test", "completo"])
def test_generar_coherente_para_varias_semillas(semilla, particion):
    payload = evaluacion.generar(particion=particion, fecha="2026-09-15", semilla=semilla, perfil_ejecucion_id=PERFIL_SEED_ID, corridas=12)
    validar(payload, "evaluacion_corrida.v1")
    assert incoherencias_evaluacion(payload) == []


def test_generar_es_determinista_y_distingue_semillas():
    a = evaluacion.generar(particion="test", fecha="2026-09-15", semilla=5, perfil_ejecucion_id=PERFIL_SEED_ID)
    b = evaluacion.generar(particion="test", fecha="2026-09-15", semilla=5, perfil_ejecucion_id=PERFIL_SEED_ID)
    c = evaluacion.generar(particion="test", fecha="2026-09-15", semilla=6, perfil_ejecucion_id=PERFIL_SEED_ID)
    assert a == b and a != c


def test_generar_rechaza_fecha_y_particion_invalidas():
    with pytest.raises(evaluacion.EvaluacionInvalida):
        evaluacion.generar(particion="test", fecha="ayer", semilla=1, perfil_ejecucion_id=PERFIL_SEED_ID)
    with pytest.raises(evaluacion.EvaluacionInvalida):
        evaluacion.generar(particion="prod", fecha="2026-09-15", semilla=1, perfil_ejecucion_id=PERFIL_SEED_ID)


def test_registrar_valida_y_llama_a_la_unica_via():
    payload = evaluacion.generar(particion="test", fecha="2026-09-15T14:00:00Z", semilla=1, perfil_ejecucion_id=PERFIL_SEED_ID)
    base = ConexionFalsa({"registrar_evaluacion_corrida": [{"id": "9d1e0d5c-0c7f-4b4e-9d9c-2f7c1a2b3c4d"}]})
    evaluacion_id = evaluacion.registrar(base, payload)
    assert evaluacion_id == "9d1e0d5c-0c7f-4b4e-9d9c-2f7c1a2b3c4d"
    llamadas = base.sql_de("registrar_evaluacion_corrida")
    assert len(llamadas) == 1 and llamadas[0]["sql"].strip().startswith("select public.registrar_evaluacion_corrida(%s::jsonb)")
    assert json.loads(llamadas[0]["params"][0]) == payload
    assert base.commits == 1
    assert "insert into" not in base.todo_el_sql()


def test_registrar_rechaza_origen_real_y_payload_invalido():
    payload = evaluacion.generar(particion="test", fecha="2026-09-15", semilla=1, perfil_ejecucion_id=PERFIL_SEED_ID)
    base = ConexionFalsa()
    with pytest.raises(evaluacion.EvaluacionInvalida):
        evaluacion.registrar(base, {**payload, "origen_dato": "real"})
    import jsonschema

    with pytest.raises(jsonschema.ValidationError):
        evaluacion.registrar(base, {**payload, "version": 2})
    assert base.sentencias == []


def test_ejemplo_canonico_de_contracts_pasa_por_registrar():
    from pathlib import Path

    from dobles_simulador import RAIZ

    ejemplo = json.loads((RAIZ / "packages/contracts/examples/evaluacion_corrida.v1.valido.json").read_text(encoding="utf-8"))["value"]
    base = ConexionFalsa({"registrar_evaluacion_corrida": [{"id": "1"}]})
    assert evaluacion.registrar(base, ejemplo) == "1"
    assert Path(RAIZ / "packages/contracts/schemas/evaluacion_corrida.v1.json").exists()


def test_perfil_ultima_corrida_simulada_consulta_solo_analisis():
    base = ConexionFalsa({"from public.analisis": [{"perfil": PERFIL_SEED_ID}]})
    assert evaluacion.perfil_ultima_corrida_simulada(base) == PERFIL_SEED_ID
    sql = base.sentencias[0]["sql"]
    assert "consumidor = 'simulador'" in sql and "order by creado_en desc" in sql
