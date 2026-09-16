"""Pruebas locales del contrato de configuración CA4."""

import json
from pathlib import Path

import jsonschema
import pytest


SCHEMA = json.loads((Path(__file__).parent / "schemas" / "pipeline.v1.json").read_text())


def test_pipeline_acepta_ventana_y_limite_ca4():
    jsonschema.validate(
        {
            "version": "v4",
            "etapas": ["integridad", "duplicados", "score"],
            "near_dup_umbral": 0.92,
            "phash_hamming_max": 6,
            "duplicados_ventana_dias": 3650,
            "duplicados_limite_candidatos": 1000,
            "captura": {
                "clientes_compatibles": ["qtpillo-pwa"],
                "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
            },
        },
        SCHEMA,
    )


def test_pipeline_conserva_defaults_operativos():
    datos = {
        "version": "v4",
        "etapas": ["duplicados"],
        "duplicados_ventana_dias": 365,
        "duplicados_limite_candidatos": 500,
    }
    jsonschema.validate(datos, SCHEMA)


@pytest.mark.parametrize(
    ("campo", "valor"),
    [("duplicados_ventana_dias", 3651), ("duplicados_limite_candidatos", 1001)],
)
def test_pipeline_rechaza_maximo_contractual_excedido(campo, valor):
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(
            {"version": "v4", "etapas": ["duplicados"], campo: valor},
            SCHEMA,
        )


@pytest.mark.parametrize(
    "campo",
    ["duplicados_ventana_dias", "duplicados_limite_candidatos"],
)
def test_pipeline_rechaza_cero_en_parametros_contractuales(campo):
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(
            {"version": "v4", "etapas": ["duplicados"], campo: 0},
            SCHEMA,
        )
