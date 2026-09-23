"""Contrato dataset_limites.v1: forma cerrada, rango del limite y paridad con la migracion 78.

La migracion 78 instala el CHECK `config_dataset_limites_esquema` con el literal exacto de
`schemas/dataset_limites.v1.json` expandido con `check_contracts.expand` y serializado con
`sql_literal`. Estos tests comprueban esa paridad y que la siembra v1 coincide con el ejemplo
valido; alterar el literal o la siembra de la migracion los hace fallar.
"""
import json
import re
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from check_contracts import (
    ROOT,
    SCHEMAS,
    expand,
    incompatibilidades_pg_jsonschema,
    sql_literal,
)

NOMBRE = "dataset_limites.v1"
CONSTRAINT = "config_dataset_limites_esquema"
MIGRATION = ROOT / "supabase/migrations/20260922000200_78_dataset_reutilizacion_contenido.sql"
EXAMPLES = Path(__file__).parent / "examples"
LIMITE_MINIMO = 1048576
LIMITE_MAXIMO = 67108864


def documento():
    return json.loads((SCHEMAS / f"{NOMBRE}.json").read_text(encoding="utf-8"))


def validador():
    d = documento()
    return Draft202012Validator(expand(d, d))


def ejemplo(tipo="valido"):
    return json.loads((EXAMPLES / f"{NOMBRE}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def literal_en_migracion(sql=None):
    """Literal del CHECK tal como quedo escrito en la migracion, des-escapado."""
    sql = MIGRATION.read_text(encoding="utf-8") if sql is None else sql
    marca = f"{CONSTRAINT} check ("
    inicio = sql.index(marca) + len(marca)
    inicio = sql.index("json_matches_schema('", inicio) + len("json_matches_schema('")
    fin = sql.index("'::json", inicio)
    return sql[inicio:fin].replace("''", "'")


def siembra_en_migracion():
    """Valor JSON de la fila v1 de dataset_limites sembrada por la migracion."""
    sql = MIGRATION.read_text(encoding="utf-8")
    encontrado = re.search(
        r"select\s+'dataset_limites'\s*,\s*1\s*,\s*'((?:[^']|'')*)'::jsonb", sql)
    assert encontrado, "migracion 78: no se encontro la siembra de dataset_limites v1"
    return json.loads(encontrado.group(1).replace("''", "'"))


# --- forma del esquema ------------------------------------------------------------------------

def test_esquema_identidad_cerrado_y_required_explicito():
    d = documento()
    Draft202012Validator.check_schema(expand(d, d))
    assert d["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    assert d["$id"] == f"https://qtpillo.quipux.com/schemas/{NOMBRE}.json"
    assert d["title"] == NOMBRE
    assert d["type"] == "object"
    assert d["additionalProperties"] is False
    assert set(d["required"]) == {"version", "limite_bytes"}
    assert set(d["properties"]) == set(d["required"])


def test_version_es_constante_1():
    assert documento()["properties"]["version"] == {"const": 1}
    dato = ejemplo()
    dato["version"] = 2
    assert not validador().is_valid(dato)


@pytest.mark.parametrize("campo,valor,valido", [
    ("limite_bytes", LIMITE_MINIMO, True),
    ("limite_bytes", LIMITE_MAXIMO, True),
    ("limite_bytes", 16777216, True),
    ("limite_bytes", LIMITE_MINIMO - 1, False),
    ("limite_bytes", LIMITE_MAXIMO + 1, False),
    ("limite_bytes", 0, False),
    ("limite_bytes", -1, False),
    ("limite_bytes", 1048576.5, False),
    ("limite_bytes", "16777216", False),
    ("limite_bytes", None, False),
])
def test_limite_bytes_rango(campo, valor, valido):
    dato = ejemplo()
    dato[campo] = valor
    assert validador().is_valid(dato) is valido


@pytest.mark.parametrize("clave", ["ruta_local", "ruta_storage", "sha256", "autor_id", "bucket"])
def test_rechaza_claves_fuera_del_contrato(clave):
    dato = ejemplo()
    dato[clave] = "dato"
    assert not validador().is_valid(dato)


# --- ejemplos y lint pg_jsonschema ------------------------------------------------------------

def test_ejemplos_validan_y_son_coherentes():
    validador().validate(ejemplo())
    assert len(list(validador().iter_errors(ejemplo("invalido")))) >= 2


def test_incompatibilidades_pg_jsonschema_vacio():
    assert incompatibilidades_pg_jsonschema(expand(documento(), documento())) == []


# --- paridad con la migracion 78 --------------------------------------------------------------

def test_literal_de_la_migracion_es_el_esquema_canonico():
    literal = literal_en_migracion()
    reconstruido = "'" + literal.replace("'", "''") + "'::json"
    assert reconstruido == sql_literal(expand(documento(), documento()))


def test_mutar_el_literal_hace_fallar_la_paridad():
    sql = MIGRATION.read_text(encoding="utf-8")
    mutado = sql.replace('"minimum":1048576', '"minimum":1048577')
    assert mutado != sql, "el literal esperado no aparece en la migracion"
    literal = literal_en_migracion(mutado)
    reconstruido = "'" + literal.replace("'", "''") + "'::json"
    assert reconstruido != sql_literal(expand(documento(), documento()))


def test_siembra_v1_igual_al_ejemplo_valido():
    assert siembra_en_migracion() == ejemplo()
    assert validador().is_valid(siembra_en_migracion())
