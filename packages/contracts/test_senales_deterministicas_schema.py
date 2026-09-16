"""Contratos forward-only de captura y resumen C2PA (CA3)."""

import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, ValidationError


SCHEMAS = Path(__file__).parent / "schemas"
MIGRATION = (
    Path(__file__).parents[2]
    / "supabase"
    / "migrations"
    / "20260914000200_34_pixelguard_senales_deterministicas.sql"
)


def _schema(name: str) -> dict:
    return json.loads((SCHEMAS / name).read_text(encoding="utf-8"))


def test_pipeline_acepta_captura_cerrada():
    validator = Draft202012Validator(_schema("pipeline.v1.json"))
    validator.validate(
        {
            "version": "v3",
            "etapas": ["integridad", "exif_gps", "score"],
            "captura": {
                "clientes_compatibles": ["qtpillo-pwa"],
                "bandas_precision_gps": [
                    {"nombre": "fina", "max_m": 10},
                    {"nombre": "aceptable", "max_m": 50},
                    {"nombre": "maxima", "max_m": 200},
                ],
            },
        }
    )


@pytest.mark.parametrize(
    "captura",
    [
        {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
            "extra": True,
        },
        {
            "clientes_compatibles": ["qtpillo-pwa"],
            "bandas_precision_gps": [
                {"nombre": "fina", "max_m": 10, "extra": True}
            ],
        },
    ],
)
def test_pipeline_rechaza_extras_anidados(captura):
    validator = Draft202012Validator(_schema("pipeline.v1.json"))
    with pytest.raises(ValidationError):
        validator.validate(
            {"version": "v3", "etapas": ["integridad"], "captura": captura}
        )


def test_c2pa_acepta_resumen_y_rechaza_manifiesto():
    validator = Draft202012Validator(_schema("c2pa.v1.json"))
    validator.validate(
        {
            "presente": True,
            "valida": True,
            "emisor": "Emisor de prueba",
            "claim_generator": "qtpillo-test",
            "fuente": "c2pa-python",
            "confianza": 1.0,
            "origen_dato": "real",
        }
    )
    with pytest.raises(ValidationError):
        validator.validate({"presente": True, "manifiesto": {"claims": []}})


def test_migracion_nueva_publica_configuracion_sin_editar_historia():
    sql = MIGRATION.read_text(encoding="utf-8")
    assert "evidencias_c2pa_esquema" in sql
    assert "config_pipeline_esquema" in sql
    assert "'pipeline',\n    3" in sql
    assert "'perfil-2026-09-v3'" in sql
    assert "'qtpillo-pwa'" in sql
    assert "alter table public.evidencias" in sql
    assert "create or replace function antifraude.perfil_por_id" in sql
    assert "'familia', catalogo.familia::text" in sql
    assert "'politica', catalogo.politica::text" in sql
    assert "'senales_esperadas'" in sql
    assert "'productor_id', m.clave" in sql
    assert "update public.configuraciones\n     set valor" not in sql.lower()
