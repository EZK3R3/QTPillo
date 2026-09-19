"""Backoffice contracts: migration 44 and pgTAP test 32 generated from packages/contracts/schemas.

Five bindings: the evaluation run payload, the three backoffice configuration keys and
detecciones.v1 with its ordered bbox (it replaces the constraint migration 26 installed, which
stays frozen in check_contracts.CONGELADOS). Migration 44 is applied: render() reproduces it with
the schema copies in CONGELADOS for the constraints migration 46 replaces, and test 32 omits them.
A contract change needs a new corrective migration.

It also holds the semantic rules JSON Schema cannot express (evaluation run coherence and
unique goals), which the database enforces in its RPCs.
"""
import argparse
import json
from pathlib import Path

from jsonschema import Draft202012Validator

from check_contracts import ROOT, SCHEMAS, expand, mapped_schema, pgtap, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
MIGRATION = ROOT / "supabase/migrations/20260915000900_44_contratos_backoffice.sql"
SQL_TEST = ROOT / "supabase/tests/32_contratos_backoffice.sql"
# table, column, constraint, schema, fragment, guard, replace existing
MAPPINGS = [
    ("public.evaluaciones_corridas", "payload", "evaluaciones_corridas_payload_esquema", "evaluacion_corrida.v1", "", "", True),
    ("public.configuraciones", "valor", "config_limites_ingesta_esquema", "limites_ingesta.v1", "", "clave <> 'limites_ingesta' or ", True),
    ("public.configuraciones", "valor", "config_mapa_calor_esquema", "mapa_calor.v1", "", "clave <> 'mapa_calor' or ", True),
    ("public.configuraciones", "valor", "config_metas_reto_esquema", "metas_reto.v1", "", "clave <> 'metas_reto' or ", True),
    ("public.evidencias", "detecciones", "evidencias_detecciones_esquema", "detecciones.v1", "", "detecciones is null or ", True),
]
# constraint -> schema file migration 44 was generated with; migration 46 replaces the constraint.
CONGELADOS = {
    "evidencias_detecciones_esquema": Path(__file__).parent / "congelados/lote44/detecciones.v1.json",
    "evaluaciones_corridas_payload_esquema": Path(__file__).parent / "congelados/lote44/evaluacion_corrida.v1.json",
}
# Tolerance registrar_evaluacion_corrida() applies when recomputing declared metrics.
TOLERANCIA = 0.0005
HARNESS_SKIP = ("select case when current_setting('qtpillo.harness', true) = 'true' "
                "then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1) else ")


def example(schema, kind):
    return json.loads((EXAMPLES / f"{schema}.{kind}.json").read_text(encoding="utf-8"))["value"]


def _ratio(part, total):
    return None if total == 0 else part / total


def _differs(declared, expected):
    if declared is None or expected is None:
        return declared is not expected
    return abs(declared - expected) > TOLERANCIA


def _rate(errors, path, part, total, declared):
    if part > total:
        errors.append(f"{path}: count greater than its total")
    if _differs(declared, _ratio(part, total)):
        errors.append(f"{path}: rate does not match its counts")


def incoherencias_evaluacion(valor):
    """Arithmetic incoherences of an evaluacion_corrida.v1 already valid against its schema.

    A metric is null exactly when its denominator is 0; otherwise it must match its counts
    within TOLERANCIA. Categories, codes and stages do not repeat; p50_ms <= p95_ms.
    """
    resultados = valor["resultados"]
    errors = []
    for key, items in (("categoria", resultados["fraude"]), ("codigo", resultados["clasificacion"]),
                       ("etapa", resultados["latencias"])):
        seen = [item[key] for item in items]
        errors += [f"{key} repeated: {value}" for value in sorted({v for v in seen if seen.count(v) > 1})]
    for item in resultados["fraude"]:
        vp, fp, fn = item["vp"], item["fp"], item["fn"]
        expected = {"precision": _ratio(vp, vp + fp), "recall": _ratio(vp, vp + fn), "f1": _ratio(2 * vp, 2 * vp + fp + fn)}
        errors += [f"fraude.{item['categoria']}.{metric}: does not match vp/fp/fn"
                   for metric, value in expected.items() if _differs(item[metric], value)]
    for item in resultados["clasificacion"]:
        _rate(errors, f"clasificacion.{item['codigo']}.accuracy", item["aciertos"], item["muestras"], item["accuracy"])
    if resultados["ocr"] is not None:
        ocr = resultados["ocr"]
        _rate(errors, "ocr.exactitud", ocr["aciertos"], ocr["muestras"], ocr["exactitud"])
    for item in resultados["latencias"]:
        if item["p50_ms"] > item["p95_ms"]:
            errors.append(f"latencias.{item['etapa']}: p50_ms greater than p95_ms")
    if resultados["integridad"] is not None:
        integridad = resultados["integridad"]
        _rate(errors, "integridad.tasa_integridad", integridad["integros"], integridad["reportes"], integridad["tasa_integridad"])
        if integridad["rupturas"] > integridad["reportes"]:
            errors.append("integridad.rupturas: count greater than its total")
    if resultados["guardrails"] is not None:
        guardrails = resultados["guardrails"]
        _rate(errors, "guardrails.tasa_deteccion", guardrails["detectadas"], guardrails["muestras"], guardrails["tasa_deteccion"])
        _rate(errors, "guardrails.tasa_desviacion", guardrails["desviadas"], guardrails["muestras"], guardrails["tasa_desviacion"])
    if resultados["cobertura"] is not None:
        cobertura = resultados["cobertura"]
        total = cobertura["corridas_reales"] + cobertura["corridas_simuladas"]
        _rate(errors, "cobertura.tasa_real", cobertura["corridas_reales"], total, cobertura["tasa_real"])
    return errors


def metas_duplicadas(valor):
    """(familia, metrica, dimension_tipo, dimension_valor) repeated in a metas_reto.v1 value."""
    combos = [(m["familia"], m["metrica"], m["dimension_tipo"], m["dimension_valor"]) for m in valor["metas"]]
    return sorted({combo for combo in combos if combos.count(combo) > 1})


SEMANTICA = {"evaluacion_corrida.v1": incoherencias_evaluacion, "metas_reto.v1": metas_duplicadas}


def render():
    lines = ["-- Generated by packages/contracts/backoffice_contracts.py; backoffice contracts.",
             "-- Adding each constraint validates existing rows; incompatible data aborts the migration.", "begin;", ""]
    for m in MAPPINGS:
        table, column, constraint, name, fragment, guard, _ = m
        lines.extend([f"-- {name}.json#{fragment} -> {table}.{column}",
                      f"alter table {table} drop constraint if exists {constraint};",
                      f"alter table {table} add constraint {constraint} check ({guard}extensions.json_matches_schema({sql_literal(mapped_schema(m, congelado=True, congelados=CONGELADOS))}, {column}::json));",
                      ""])
    return "\n".join(lines) + "commit;\n"


def render_test():
    aserciones = []
    for m in MAPPINGS:
        table, _, constraint, name, _, _, _ = m
        if constraint in CONGELADOS:
            continue
        literal = sql_literal(
            mapped_schema(
                m,
                congelado=m[2] in CONGELADOS,
                congelados=CONGELADOS,
            )
        )
        aserciones.append(f"select is((select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)::jsonb from pg_constraint where conrelid='{table}'::regclass and conname='{constraint}'), ({literal})::jsonb, '{constraint}: exact canonical schema');")
        for value, accepted, label in [(None, False, "rejects JSON null"),
                                       (example(name, "valido"), True, f"accepts examples/{name}.valido.json"),
                                       (example(name, "invalido"), False, f"rejects examples/{name}.invalido.json")]:
            check = f"extensions.json_matches_schema({literal}, {sql_literal(value)})"
            aserciones.append(f"{HARNESS_SKIP}ok({check if accepted else 'not ' + check}, '{constraint}: {label}') end;")
    esquemas = ", ".join(sorted({m[3] for m in MAPPINGS if m[2] not in CONGELADOS}))
    return pgtap(32, "contratos JSON del backoffice", "Cubre E13 (sdd/reto1-bo-base-datos/spec)", "lote 44",
                 f"los CHECK de {esquemas} son copia exacta de su esquema en packages/contracts (generado por "
                 "backoffice_contracts.py) y en pg_jsonschema real rechazan null y el ejemplo invalido y aceptan el "
                 "valido; en el arnes esas tres comprobaciones se omiten con skip y las valida Python. La restriccion "
                 "de las detecciones que reemplaza la migracion 46 la cubre la prueba de esa migracion.", aserciones)


def generados_presentes():
    return MIGRATION.exists() or SQL_TEST.exists()


def check_schemas():
    for name in sorted({m[3] for m in MAPPINGS}):
        document = json.loads((SCHEMAS / f"{name}.json").read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(expand(document, document))
        assert document["title"] == name and document["$id"].endswith(f"/{name}.json"), name
        validator = Draft202012Validator(expand(document, document))
        validator.validate(example(name, "valido"))
        assert not validator.is_valid(example(name, "invalido")), f"{name}: invalido example accepted"
        if name in SEMANTICA:
            assert SEMANTICA[name](example(name, "valido")) == [], f"{name}: valido example is incoherent"


def check(write=False):
    """Validate schemas and examples; compare generated files once they exist. Returns their presence."""
    check_schemas()
    if write:
        MIGRATION.write_text(render(), encoding="utf-8", newline="\n")
        SQL_TEST.write_text(render_test(), encoding="utf-8", newline="\n")
    if generados_presentes():
        for path, expected in [(MIGRATION, render()), (SQL_TEST, render_test())]:
            assert path.exists(), f"{path.name}: missing; run backoffice_contracts.py --write"
            assert path.read_text(encoding="utf-8") == expected, f"{path.name}: contract drift"
    return generados_presentes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    generated = check(args.write)
    state = "generated" if generated else "migration 44 and test 32 not generated"
    print(f"OK: {len({m[3] for m in MAPPINGS})} backoffice schemas; {len(MAPPINGS)} SQL constraints ({state})")


if __name__ == "__main__":
    main()
