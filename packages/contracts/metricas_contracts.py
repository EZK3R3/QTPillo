"""Contratos SQL del lote de métricas y medición: el CHECK de la instantánea pública y el lote de uso.

estadisticas_publicas.v1 respalda el CHECK estadisticas_publicas_instantaneas_datos_esquema de
public.estadisticas_publicas_instantaneas.datos, y eventos_uso.v1 es el literal con el que
public.registrar_eventos_uso(p_lote jsonb) valida cada lote. La migración del lote (*_metricas_y_medicion.sql) y
su prueba pgTAP se escriben a mano porque llevan más que el contrato; este módulo vigila la parte contractual:

- los contratos del lote y las salidas de métricas (metricas_operacion.v1 y metricas_uso.v1 de este lote,
  metricas_evaluacion_continua.v1 y metricas_impacto.v1 del lote de evaluación e impacto, que las pruebas de sus lotes
  comparan con su contrato en pg_jsonschema real) usan solo palabras clave que pg_jsonschema aplica (DA-37), y sus
  ejemplos válidos cumplen el esquema expandido con semántica 2020-12 y draft-7 mientras los inválidos no;
- cuando la migración existe, el CHECK y el json_matches_schema de registrar_eventos_uso son copia exacta del
  esquema expandido (`--literal` imprime el SQL que hay que copiar), y la prueba del lote, si ya existe, compara
  el CHECK con pg_constraint usando el mismo literal.

Un cambio de estos esquemas exige una migración correctiva nueva que reemplace el CHECK y la función.
"""
import argparse
import json
from pathlib import Path

from jsonschema import Draft7Validator, Draft202012Validator

from check_contracts import ROOT, SCHEMAS, expand, incompatibilidades_pg_jsonschema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
MIGRATIONS = ROOT / "supabase/migrations"
TESTS = ROOT / "supabase/tests"
TEMA = "metricas_y_medicion"
# table, column, constraint, schema, fragment, guard, replace existing
MAPPING = ("public.estadisticas_publicas_instantaneas", "datos", "estadisticas_publicas_instantaneas_datos_esquema",
           "estadisticas_publicas.v1", "", "", True)
# Argumento de una función, no una columna: no entra en el export del arnés.
FUNCION_LOTE, ARGUMENTO_LOTE, CONTRATO_LOTE = "public.registrar_eventos_uso", "p_lote", "eventos_uso.v1"
# Salidas de funciones que la prueba del lote compara con su contrato en pg_jsonschema real.
SALIDAS = ("metricas_operacion.v1", "metricas_uso.v1", "metricas_evaluacion_continua.v1", "metricas_impacto.v1")
CONTRATOS = (MAPPING[3], CONTRATO_LOTE, *SALIDAS)


def esquema(nombre):
    """Esquema expandido: el que se copia a SQL (sin $ref; un $defs sin referencias es inerte en pg_jsonschema)."""
    documento = json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))
    return expand(documento, documento)


def literal(nombre):
    return sql_literal(esquema(nombre))


def expresion_check():
    """Restricción de la columna datos, inline en create table o con alter table ... add constraint."""
    _, column, constraint, nombre, _, guard, _ = MAPPING
    return f"constraint {constraint} check ({guard}extensions.json_matches_schema({literal(nombre)}, {column}::json))"


def lineas_check():
    table, _, constraint, _, _, _, _ = MAPPING
    return [f"alter table {table} drop constraint if exists {constraint};",
            f"alter table {table} add {expresion_check()};"]


def expresion_lote():
    """Validación de contrato del lote dentro de registrar_eventos_uso (antes de la coherencia por tipo en plpgsql)."""
    return f"extensions.json_matches_schema({literal(CONTRATO_LOTE)}, {ARGUMENTO_LOTE}::json)"


def asercion_pgtap():
    """Fragmento que la prueba del lote compara con el CHECK leído de pg_constraint."""
    return f"({literal(MAPPING[3])})::jsonb"


def migraciones():
    return sorted(MIGRATIONS.glob(f"*_{TEMA}.sql"))


def pruebas():
    return sorted(TESTS.glob(f"*_{TEMA}.sql"))


def presente():
    """La tabla de la instantánea nace con la migración del lote: el export del arnés no la consulta antes."""
    return len(migraciones()) == 1


def example(nombre, kind):
    return json.loads((EXAMPLES / f"{nombre}.{kind}.json").read_text(encoding="utf-8"))["value"]


def comprobar_contratos():
    """Lint pg_jsonschema y ejemplos de los contratos del lote y de las salidas, con semánticas 2020-12 y draft-7."""
    for nombre in CONTRATOS:
        expandido = esquema(nombre)
        hallazgos = incompatibilidades_pg_jsonschema(expandido)
        assert not hallazgos, f"{nombre}: pg_jsonschema no aplica estas palabras clave (DA-37): {hallazgos}"
        for validador in (Draft202012Validator(expandido), Draft7Validator(expandido)):
            validador.validate(example(nombre, "valido"))
            assert not validador.is_valid(example(nombre, "invalido")), f"{nombre}: el ejemplo inválido pasa"


def check():
    comprobar_contratos()
    encontradas = migraciones()
    if not encontradas:
        return f"migracion *_{TEMA}.sql pendiente; contratos y lint comprobados"
    assert len(encontradas) == 1, f"se esperaba una migración *_{TEMA}.sql, hay {len(encontradas)}"
    texto = encontradas[0].read_text(encoding="utf-8")
    assert expresion_check() in texto, \
        f"{encontradas[0].name}: el CHECK {MAPPING[2]} no es copia exacta de {MAPPING[3]} (--literal)"
    assert expresion_lote() in texto, \
        f"{encontradas[0].name}: {FUNCION_LOTE} no valida {ARGUMENTO_LOTE} con la copia exacta de {CONTRATO_LOTE} (--literal)"
    encontradas_pruebas = pruebas()
    if not encontradas_pruebas:
        return f"{encontradas[0].name} exacta; prueba *_{TEMA}.sql pendiente"
    assert len(encontradas_pruebas) == 1, f"se esperaba una prueba *_{TEMA}.sql, hay {len(encontradas_pruebas)}"
    assert asercion_pgtap() in encontradas_pruebas[0].read_text(encoding="utf-8"), \
        f"{encontradas_pruebas[0].name}: no compara {MAPPING[2]} con la copia exacta de {MAPPING[3]}"
    return f"{encontradas[0].name} y {encontradas_pruebas[0].name} exactas"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--literal", nargs="?", const="sql", choices=["sql", *CONTRATOS],
                        help="sin valor: las líneas SQL del CHECK y de la validación del lote; con un contrato: su literal")
    args = parser.parse_args()
    if args.literal == "sql":
        print("\n".join([*lineas_check(), "", f"-- {FUNCION_LOTE}({ARGUMENTO_LOTE} jsonb):", expresion_lote(), "",
                         "-- prueba del lote (comparación con pg_constraint):", asercion_pgtap()]))
        return
    if args.literal:
        print(literal(args.literal))
        return
    print(f"OK: {', '.join(CONTRATOS)}; {check()}")


if __name__ == "__main__":
    main()
