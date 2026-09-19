from __future__ import annotations

import json
from pathlib import Path

from jsonschema import Draft202012Validator

from recaptura_contracts import CORTES_REPORTE, es_oficial, validar_recaptura_shadow


ROOT = Path(__file__).parent


def _ejemplo(nombre: str) -> dict:
    return json.loads((ROOT / "examples" / nombre).read_text(encoding="utf-8"))["value"]


def _base() -> dict:
    return {
        "version": 1, "ejecutada_en": "2026-09-18T00:00:00Z",
        "perfil_ejecucion_id": "10000000-0000-4000-8000-000000000001",
        "prompt_version": None,
        "dataset": {"version": "ds-2026-09-v1", "hash": "a" * 64, "particion": "test", "semilla": None},
        "origen_dato": "real", "herramienta": {"nombre": "worker", "version": "1", "commit": None},
        "mvp": False, "estado": "completo",
        "resultados": {
            "fraude": [], "clasificacion": [], "ocr": None, "latencias": [],
            "integridad": None, "guardrails": None, "cobertura": None,
            "recaptura_shadow": {
                "modelo_id": "recaptura-qtpillo-fft-v1", "revision": "recaptura_fft_cpu.v1",
                "modo": "shadow", "origen_dato": "real",
                "cortes": [{"corte": c, "tp": 1, "fp": 0, "fn": 0, "tn": 1, "abstenciones": 0, "no_evaluables": 0, "fallos": 0, "cobertura": 1} for c in CORTES_REPORTE],
                "corte_reporte": 0.5, "cobertura": 1, "latencias_ms": {"p50": 1, "p95": 2},
                "segmentos": [], "muestras_esperadas": 2, "muestras_evaluadas": 2,
                "oficialidad": "oficial", "causas_no_oficialidad": [],
            },
        },
    }


def test_bloque_shadow_valido():
    assert validar_recaptura_shadow(_base()) == []


def test_curva_incompleta_rechazada():
    payload = _base()
    payload["resultados"]["recaptura_shadow"]["cortes"] = payload["resultados"]["recaptura_shadow"]["cortes"][:-1]
    assert "curva_incompleta" in validar_recaptura_shadow(payload)


def test_fixture_no_es_oficial():
    assert not es_oficial(dataset_listo=True, dataset_activo=True, hash_coincide=True,
                          particion="test", origen_dato="simulado", revision="recaptura_fft_cpu.v1",
                           licencia_aprobada=True, muestras_completas=True)


def test_ejemplos_contractuales_shadow():
    schema = json.loads((ROOT / "schemas" / "evaluacion_corrida.v1.json").read_text(encoding="utf-8"))
    validator = Draft202012Validator(schema)
    valido = _ejemplo("evaluacion_corrida_recaptura_shadow.v1.valido.json")
    invalido = _ejemplo("evaluacion_corrida_recaptura_shadow.v1.invalido.json")
    assert validator.is_valid(valido)
    assert not validator.is_valid(invalido)
    assert validar_recaptura_shadow(valido) == []
