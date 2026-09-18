import json
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker


ROOT = Path(__file__).parent


def test_contexto_valido_e_invalido():
    schema = json.loads((ROOT / "schemas/contexto_reporte.v1.json").read_text())
    Draft202012Validator.check_schema(schema)
    valido = json.loads((ROOT / "examples/contexto_reporte.v1.valido.json").read_text())["value"]
    invalido = json.loads((ROOT / "examples/contexto_reporte.v1.invalido.json").read_text())["value"]
    assert not list(Draft202012Validator(schema).iter_errors(valido))
    assert len(list(Draft202012Validator(schema).iter_errors(invalido))) >= 2


def test_contexto_no_admite_mapillary_ni_fuentes_duplicadas():
    schema = json.loads((ROOT / "schemas/contexto_reporte.v1.json").read_text())
    valido = json.loads((ROOT / "examples/contexto_reporte.v1.valido.json").read_text())["value"]
    valido["mapillary"] = {}
    assert list(Draft202012Validator(schema).iter_errors(valido))

    duplicado = json.loads((ROOT / "examples/contexto_reporte.v1.valido.json").read_text())["value"]
    duplicado["fuentes"][1] = dict(duplicado["fuentes"][0], proveedor="otro")
    from contexto_geotemporal_contracts import validar_fuentes_unicas

    try:
        validar_fuentes_unicas(duplicado)
    except ValueError:
        pass
    else:
        raise AssertionError("una fuente repetida por nombre debe fallar")


def test_contexto_rechaza_hora_fuera_de_rango():
    schema = json.loads((ROOT / "schemas/contexto_reporte.v1.json").read_text())
    invalido = json.loads((ROOT / "examples/contexto_reporte.v1.valido.json").read_text())["value"]
    invalido["hora_local"] = "24:00:00"
    errores = list(Draft202012Validator(schema, format_checker=FormatChecker()).iter_errors(invalido))
    assert any(error.path[-1] == "hora_local" for error in errores)
