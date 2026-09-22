"""Contrato SQL de integracion_demo.v1: el CHECK del lote 79 y su comprobación exacta en pgTAP 57.

La migración 79 (dominio de claves, CHECK, fila inicial) y la prueba 57 (lectura, publicación,
auditoría) se escriben a mano porque llevan más que el contrato. Este módulo vigila la parte
contractual: la línea del CHECK config_integracion_demo_esquema de la migración y el literal
que la prueba compara con pg_constraint son copia exacta de schemas/integracion_demo.v1.json;
la fila inicial y el ejemplo válido cumplen el esquema y el inválido no. Un cambio del esquema
exige una migración correctiva nueva que reemplace el CHECK.
"""
import argparse
import json
from pathlib import Path

from jsonschema import Draft202012Validator

from check_contracts import ROOT, SCHEMAS, mapped_schema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
MIGRATIONS = ROOT / "supabase/migrations"
SQL_TEST = ROOT / "supabase/tests/57_integracion_demo.sql"
# table, column, constraint, schema, fragment, guard, replace existing
MAPPING = ("public.configuraciones", "valor", "config_integracion_demo_esquema", "integracion_demo.v1", "",
           "clave <> 'integracion_demo' or ", True)
# Valor con el que nace la clave: modo demo apagado, nada oculto.
FILA_INICIAL = {"version": 1, "activo": False, "ocultar": []}


def literal():
    return sql_literal(mapped_schema(MAPPING))


def lineas_check():
    table, column, constraint, _, _, guard, _ = MAPPING
    return [f"alter table {table} drop constraint if exists {constraint};",
            f"alter table {table} add constraint {constraint} check ({guard}extensions.json_matches_schema({literal()}, {column}::json));"]


def migracion():
    encontradas = sorted(MIGRATIONS.glob("*_79_integracion_demo.sql"))
    assert len(encontradas) == 1, f"lote 79: se esperaba una migración *_79_integracion_demo.sql, hay {len(encontradas)}"
    return encontradas[0]


def example(kind):
    return json.loads((EXAMPLES / f"integracion_demo.v1.{kind}.json").read_text(encoding="utf-8"))["value"]


def check():
    validator = Draft202012Validator(mapped_schema(MAPPING))
    validator.validate(FILA_INICIAL)
    validator.validate(example("valido"))
    assert not validator.is_valid(example("invalido")), "integracion_demo.v1: el ejemplo inválido pasa"
    texto = migracion().read_text(encoding="utf-8").splitlines()
    for linea in lineas_check():
        assert linea in texto, f"{migracion().name}: el CHECK no es copia exacta de integracion_demo.v1"
    assert (f"'{json.dumps(FILA_INICIAL, separators=(',', ':'))}'::jsonb" in "\n".join(texto)), \
        f"{migracion().name}: la fila inicial no es {FILA_INICIAL}"
    prueba = SQL_TEST.read_text(encoding="utf-8")
    assert f"({literal()})::jsonb" in prueba, f"{SQL_TEST.name}: el literal no es copia exacta de integracion_demo.v1"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--literal", action="store_true", help="imprime el literal SQL del esquema")
    args = parser.parse_args()
    if args.literal:
        print("\n".join(lineas_check()))
        return
    check()
    print("OK: integracion_demo.v1; CHECK del lote 79 y literal de la prueba 57 exactos")


if __name__ == "__main__":
    main()
