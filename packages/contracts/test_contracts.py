"""Regressions for holes in the former hand-written SQL schema subsets."""
import pytest
from jsonschema import Draft202012Validator

from check_contracts import MAPPINGS, mapped_schema, render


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
