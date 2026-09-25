"""Contrato SQL de metadatos_captura.v1: el CHECK reportes_metadatos_captura_esquema del lote 96.

La migración 96 (número de expediente al crear, columna, inmutabilidad, crear_reporte) se escribe a
mano porque lleva más que el contrato. Este módulo vigila la parte contractual: la línea del CHECK
de public.reportes.metadatos_captura es copia exacta de schemas/metadatos_captura.v1.json, el
ejemplo válido cumple el esquema y el inválido no, y el literal que la prueba 73 compara con
pg_constraint es el mismo. Un cambio del esquema exige una migración
correctiva nueva que reemplace el CHECK.
"""
import argparse
import json
from pathlib import Path

from jsonschema import Draft202012Validator

from check_contracts import ROOT, mapped_schema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
MIGRATIONS = ROOT / "supabase/migrations"
SQL_TEST = ROOT / "supabase/tests/73_metadatos_captura.sql"
# table, column, constraint, schema, fragment, guard, replace existing
MAPPING = ("public.reportes", "metadatos_captura", "reportes_metadatos_captura_esquema", "metadatos_captura.v1", "",
           "metadatos_captura is null or ", True)


def literal():
    return sql_literal(mapped_schema(MAPPING))


def lineas_check():
    table, column, constraint, _, _, guard, _ = MAPPING
    return [f"alter table {table} drop constraint if exists {constraint};",
            f"alter table {table} add constraint {constraint} check ({guard}extensions.json_matches_schema({literal()}, {column}::json));"]


def migraciones():
    return sorted(MIGRATIONS.glob("*_96_expediente_captura.sql"))


def presente():
    """La columna existe solo desde el lote 96: el export del arnés no la consulta antes."""
    return len(migraciones()) == 1


def example(kind):
    return json.loads((EXAMPLES / f"metadatos_captura.v1.{kind}.json").read_text(encoding="utf-8"))["value"]


def check():
    validator = Draft202012Validator(mapped_schema(MAPPING))
    validator.validate(example("valido"))
    assert not validator.is_valid(example("invalido")), "metadatos_captura.v1: el ejemplo inválido pasa"
    encontradas = migraciones()
    assert len(encontradas) == 1, f"lote 96: se esperaba una migración *_96_expediente_captura.sql, hay {len(encontradas)}"
    texto = encontradas[0].read_text(encoding="utf-8").splitlines()
    for linea in lineas_check():
        assert linea in texto, f"{encontradas[0].name}: el CHECK no es copia exacta de metadatos_captura.v1"
    prueba = SQL_TEST.read_text(encoding="utf-8")
    assert f"({literal()})::jsonb" in prueba, f"{SQL_TEST.name}: el literal no es copia exacta de metadatos_captura.v1"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--literal", action="store_true", help="imprime las líneas SQL del CHECK")
    args = parser.parse_args()
    if args.literal:
        print("\n".join(lineas_check()))
        return
    check()
    print("OK: metadatos_captura.v1; CHECK del lote 96 exacto")


if __name__ == "__main__":
    main()
