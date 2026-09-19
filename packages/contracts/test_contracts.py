"""Regressions for holes in the former hand-written SQL schema subsets."""
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from check_contracts import MAPPINGS, SCHEMAS, expand, mapped_schema, render

EXAMPLES = Path(__file__).parent / "examples"
EXAMPLE_SCHEMA_ALIASES = {
    "evaluacion_corrida_recaptura_shadow.v1": "evaluacion_corrida.v1",
}


def example_files(kind):
    """examples/<schema>.valido.json or examples/<schema>.invalido.json (wrapper with `value`)."""
    return sorted(p for p in EXAMPLES.glob("*.json") if p.name.split(".")[-2] == kind)


def example_validator(path):
    schema_name = ".".join(path.name.split(".")[:-2])
    schema_name = EXAMPLE_SCHEMA_ALIASES.get(schema_name, schema_name)
    document = json.loads((SCHEMAS / f"{schema_name}.json").read_text(encoding="utf-8"))
    return Draft202012Validator(expand(document, document))


def test_examples_use_spanish_suffixes_in_pairs():
    kinds = {}
    for path in EXAMPLES.glob("*.json"):
        schema_name, kind = ".".join(path.name.split(".")[:-2]), path.name.split(".")[-2]
        assert kind in ("valido", "invalido"), path.name
        schema_name = EXAMPLE_SCHEMA_ALIASES.get(schema_name, schema_name)
        assert (SCHEMAS / f"{schema_name}.json").exists(), path.name
        kinds.setdefault(schema_name, set()).add(kind)
    assert kinds and all(found == {"valido", "invalido"} for found in kinds.values()), kinds


@pytest.mark.parametrize("path", example_files("valido"), ids=lambda p: p.name)
def test_valid_examples_are_accepted(path):
    example = json.loads(path.read_text(encoding="utf-8"))
    example_validator(path).validate(example["value"])


@pytest.mark.parametrize("path", example_files("invalido"), ids=lambda p: p.name)
def test_invalid_examples_are_rejected_for_more_than_one_reason(path):
    example = json.loads(path.read_text(encoding="utf-8"))
    errors = list(example_validator(path).iter_errors(example["value"]))
    assert len(errors) >= 2, [e.message for e in errors]


def test_examples_exist_for_the_ingest_boundary():
    names = {p.name for p in EXAMPLES.glob("ingesta_reporte.v1.*.json")}
    assert names == {"ingesta_reporte.v1.valido.json", "ingesta_reporte.v1.invalido.json"}


@pytest.mark.parametrize("mutation,path", [
    ({"placa": "ABC123"}, ""),
    ({"ubicacion": {"lat": 95, "lon": 0}}, ""),
    ({"consentimiento_hash": "abc"}, ""),
    ({"origen_captura": "camara"}, ""),
    ({"fingerprint_dispositivo": "zz"}, ""),
    ({"reporte_externo_id": ""}, ""),
    ({"descripcion": "x" * 501}, ""),
    ({"evidencias": []}, ""),
    ({"mime": "image/gif"}, "evidencias"),
    ({"tamano_bytes": 1572865}, "evidencias"),
    ({"ancho_px": 2049}, "evidencias"),
    ({"orden": 4}, "evidencias"),
    ({"ruta_storage": "5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b/foto.jpg"}, "evidencias"),
    ({"sha256_servidor": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}, "evidencias"),
])
def test_ingesta_reporte_rejects_each_boundary_violation(mutation, path):
    valid = json.loads((EXAMPLES / "ingesta_reporte.v1.valido.json").read_text(encoding="utf-8"))["value"]
    target = valid["evidencias"][0] if path == "evidencias" else valid
    target.update(mutation)
    assert not example_validator(EXAMPLES / "ingesta_reporte.v1.valido.json").is_valid(valid)


def test_corrective_sql_replaces_every_constraint_on_reapplication():
    sql = render()
    for table, _, constraint, *_ in MAPPINGS:
        drop = f"alter table {table} drop constraint if exists {constraint};"
        add = f"alter table {table} add constraint {constraint} "
        assert sql.count(drop) == 1
        assert sql.count(add) == 1
        assert sql.index(drop) < sql.index(add)


def validator(constraint):
    return Draft202012Validator(mapped_schema(next(m for m in MAPPINGS if m[2] == constraint)))


@pytest.mark.parametrize("constraint,payload", [
    ("evidencias_exif_esquema", {"gps_lat": "invalid"}),
    ("evidencias_exif_esquema", {"propietario": "unexpected"}),
    ("senales_detalle_esquema", {"propietario": "unexpected"}),
    ("senales_detalle_esquema", {"similitud": 2}),
    ("calibracion_curva_esquema", {"roc": [{"fpr": 2, "tpr": 0.5}], "pr": []}),
    ("scores_card_esquema", {"version": 3, "score": 50, "score_bruto": 50,
     "decision_umbral": "revisar", "perfil_id": "x", "calibrado": False,
     "evidencias": [], "agregacion": {}, "vetos": [], "omitidas": []}),
    ("scores_ev_vetos_esquema", [{"clave": "phash_dup", "valor": 1,
      "umbral_veto": 6, "tope_score": 39}]),
    ("scores_agregacion_esquema", {"metodo": "minimo_con_consenso", "promedio": 50,
     "divergencia": 0, "revision_sugerida": False, "evidencia_determinante_id": None,
     "datos_personales": "unexpected"}),
])
def test_rejects_previously_lax_payloads(constraint, payload):
    assert not validator(constraint).is_valid(payload)


@pytest.mark.parametrize("constraint,payload", [
    ("evidencias_exif_esquema", {"gps_lat": 6.2442, "gps_lon": -75.5812, "orientation": 1}),
    ("senales_detalle_esquema", {"similitud": 0.96, "umbral": 0.92, "confianza": 0.98}),
    ("scores_ev_vetos_esquema", [{"clave": "phash_dup", "valor": 1,
      "umbral_veto": 6, "tope_score": 39, "operador": "lte"}]),
    ("scores_agregacion_esquema", {"metodo": "minimo_con_consenso", "promedio": 50,
     "divergencia": 0, "revision_sugerida": False, "evidencia_determinante_id": None}),
])
def test_valid_boundary_examples(constraint, payload):
    validator(constraint).validate(payload)
