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


_UID_CLIP = "5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"
_REPORTE_CLIP = "2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90"
_HASH_CLIP = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"


def _validador_clip(nombre: str) -> Draft202012Validator:
    document = json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))
    return Draft202012Validator(expand(document, document))


def _foto_clip(n: int) -> dict:
    return {
        "ruta_storage": f"{_UID_CLIP}/{_REPORTE_CLIP}/{n:08d}-4a5b-4c6d-8e9f-0a1b2c3d4e5f.jpg",
        "mime": "image/jpeg",
        "tamano_bytes": 734211,
        "ancho_px": 2048,
        "alto_px": 1536,
        "hash_cliente": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
        "orden": n,
    }


def _ingesta_clip_con(n_fotos: int, **mutaciones: object) -> dict:
    payload = {
        "reporte_id": _REPORTE_CLIP,
        "ubicacion": {"lat": 6.2442, "lon": -75.5812},
        "aviso_legal_id": "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d",
        "consentimiento_hash": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
        "origen_captura": "live",
        "clip": {
            "ruta_storage": f"{_UID_CLIP}/{_REPORTE_CLIP}/7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f.mp4",
            "mime": "video/mp4",
            "tamano_bytes": 1048576,
            "duracion_s": 5,
            "hash_cliente": _HASH_CLIP,
        },
        "evidencias": [_foto_clip(n) for n in range(1, n_fotos + 1)],
    }
    payload.update(mutaciones)
    return payload


def test_clip_ingesta_valida_con_clip_y_dos_fotos() -> None:
    _validador_clip("ingesta_clip.v1").validate(_ingesta_clip_con(2))


def test_clip_ingesta_rechaza_cero_fotos() -> None:
    assert not _validador_clip("ingesta_clip.v1").is_valid(_ingesta_clip_con(0))


def test_clip_ingesta_rechaza_cuatro_fotos() -> None:
    assert not _validador_clip("ingesta_clip.v1").is_valid(_ingesta_clip_con(4))


def test_clip_ingesta_rechaza_sin_clip() -> None:
    payload = _ingesta_clip_con(1)
    del payload["clip"]
    assert not _validador_clip("ingesta_clip.v1").is_valid(payload)


def test_clip_ingesta_rechaza_mime_de_foto_en_el_clip() -> None:
    payload = _ingesta_clip_con(1)
    payload["clip"]["mime"] = "image/jpeg"
    assert not _validador_clip("ingesta_clip.v1").is_valid(payload)


def test_clip_ingesta_rechaza_duracion_24() -> None:
    payload = _ingesta_clip_con(1)
    payload["clip"]["duracion_s"] = 24
    assert not _validador_clip("ingesta_clip.v1").is_valid(payload)


def test_clip_ingesta_excluir_fotos_es_opcional_booleano_y_compatible() -> None:
    documento = json.loads((SCHEMAS / "ingesta_clip.v1.json").read_text(encoding="utf-8"))
    assert documento["properties"]["excluir_fotos_entrenamiento"]["type"] == "boolean"
    assert "excluir_fotos_entrenamiento" not in documento["required"]
    validador = _validador_clip("ingesta_clip.v1")
    assert validador.is_valid(_ingesta_clip_con(1))
    for valor in (True, False):
        assert validador.is_valid(_ingesta_clip_con(1, excluir_fotos_entrenamiento=valor))
    for valor in ("true", 1, 0, None, "false"):
        assert not validador.is_valid(_ingesta_clip_con(1, excluir_fotos_entrenamiento=valor)), valor
    ts = (Path(__file__).parent / "generated/ts/ingesta_clip.v1.ts").read_text(encoding="utf-8")
    assert "excluir_fotos_entrenamiento?: boolean;" in ts


def test_clip_recibo_valido_y_rechaza_mime_de_foto() -> None:
    validador = _validador_clip("recibo_clip_original.v1")
    recibo = {
        "ruta_storage": f"{_UID_CLIP}/{_REPORTE_CLIP}/7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f.webm",
        "sha256_servidor": _HASH_CLIP,
        "tamano_bytes": 1048576,
        "mime": "video/webm",
        "recibo": "v1." + "A" * 40 + "." + "B" * 43,
        "expira_en": "2026-10-08T12:00:00+00:00",
    }
    validador.validate(recibo)
    recibo["mime"] = "image/jpeg"
    assert not validador.is_valid(recibo)


def test_clip_limites_valido_y_rechaza_tope_fuera_de_contrato() -> None:
    validador = _validador_clip("limites_clip.v1")
    limites = {"max_bytes": 33554432, "min_duracion_s": 1, "max_duracion_s": 23, "mime": ["video/mp4", "video/webm"]}
    validador.validate(limites)
    limites["max_bytes"] = 33554433
    assert not validador.is_valid(limites)
    limites["max_bytes"] = 33554432
    limites["max_duracion_s"] = 24
    assert not validador.is_valid(limites)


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
