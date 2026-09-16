"""Canonical DB contract literals of migration 26 and its pgTAP test 18, and the pg_jsonschema lint.

Migration 26 is applied and must not change: render() reproduces it byte for byte, using the
schema copies in CONGELADOS for the constraints that a later migration replaces. --write only
regenerates test 18. Later contract changes live in their own migration generators
(neurocnt_contracts.py, backoffice_contracts.py, pg_jsonschema_contracts.py).

Every schema copied into a CHECK uses only what pg_jsonschema in Supabase applies (DA-37): --check
fails when incompatibilidades_pg_jsonschema() finds something in the current schema of a constraint.
"""
import argparse
import json
import re
import textwrap
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]
SCHEMAS = Path(__file__).parent / "schemas"
MIGRATION = ROOT / "supabase/migrations/20260909000200_26_contratos.sql"
SQL_TEST = ROOT / "supabase/tests/18_contratos_canonicos.sql"
FORWARD_PIPELINE_MIGRATION = (
    ROOT / "supabase/migrations/20260914000200_34_pixelguard_senales_deterministicas.sql"
)
# constraint -> schema file migration 26 was generated with. The constraint is replaced by a
# later migration, so test 18 omits it and that migration's test covers the current schema.
CONGELADOS = {
    "evidencias_detecciones_esquema": Path(__file__).parent / "congelados/lote26/detecciones.v1.json",
}
# table, column, constraint, schema, fragment, guard, replace existing
MAPPINGS = [
    ("public.evidencias", "exif_saneado", "evidencias_exif_esquema", "exif_saneado.v1", "", "exif_saneado is null or ", True),
    ("public.evidencias", "detecciones", "evidencias_detecciones_esquema", "detecciones.v1", "", "detecciones is null or ", True),
    ("antifraude.senales_catalogo", "condicion", "senales_catalogo_condicion_esquema", "senal_condicion.v1", "", "condicion is null or ", True),
    ("antifraude.calibracion_senales", "curva", "calibracion_curva_esquema", "calibracion_curva.v1", "", "", True),
    ("antifraude.perfiles_ejecucion", "regla_agregacion", "perfiles_regla_esquema", "agregacion_multiimagen.v1", "", "", True),
    ("public.clasificaciones", "respuesta_cruda", "clasificaciones_vlm_esquema", "vlm_salida.v1", "", "fuente <> 'vlm' or respuesta_cruda is null or ", True),
    ("public.clasificaciones", "detalle", "clasificaciones_motor_esquema", "motor_reglas.v1", "", "fuente <> 'motor_reglas' or ", True),
    ("public.vehiculos_reporte", "runt_snapshot", "vehiculos_runt_esquema", "runt_snapshot.v1", "", "runt_snapshot is null or ", True),
    ("antifraude.senales_antifraude", "detalle", "senales_detalle_esquema", "senal_detalle.v1", "", "", True),
    ("antifraude.scores", "score_card", "scores_card_esquema", "score_card.v3", "", "", True),
    ("public.modelos_ia", "parametros", "modelos_parametros_esquema", "modelo_parametros.v1", "", "", False),
]
for name, version in [("pipeline", 1), ("pesos_senales", 2), ("umbrales_senales", 1), ("umbrales_score", 1), ("limites_captura", 1)]:
    MAPPINGS.append(("public.configuraciones", "valor", f"config_{name}_esquema", f"{name}.v{version}", "", f"clave <> '{name}' or ", False))
for table, column, constraint, fragment in [
    ("scores", "agregacion", "scores_agregacion_esquema", "/properties/agregacion"),
    ("scores", "vetos_aplicados", "scores_vetos_esquema", "/properties/vetos"),
    ("scores", "senales_omitidas", "scores_omitidas_esquema", "/properties/omitidas"),
    ("scores_evidencia", "vetos_aplicados", "scores_ev_vetos_esquema", "/properties/evidencias/items/properties/vetos"),
    ("scores_evidencia", "senales_omitidas", "scores_ev_omitidas_esquema", "/properties/evidencias/items/properties/omitidas"),
]:
    MAPPINGS.append((f"antifraude.{table}", column, constraint, "score_card.v3", fragment, "", True))

# pg_jsonschema in Supabase evaluates draft-7 even when $schema declares 2020-12 (DA-37), so a schema
# copied into a CHECK cannot rely on these keywords. Each reason says whether it was probed with
# extensions.json_matches_schema on qtpillo-development ("verified") or comes from the draft-7
# specification only ([No verificado]). const (draft-6), if/then/else (draft-7), numeric
# exclusiveMinimum and a $defs container without references are applied or inert (verified), so they
# are allowed.
PG_JSONSCHEMA_SIN_SOPORTE = {
    "prefixItems": "ignored by pg_jsonschema (verified)",
    "additionalItems": "draft-7 tuple keyword pg_jsonschema applies (verified) and 2020-12 dropped: the two drafts disagree",
    "unevaluatedItems": "2019-09 keyword ignored by pg_jsonschema (verified)",
    "unevaluatedProperties": "2019-09 keyword ignored by pg_jsonschema (verified)",
    "dependentRequired": "2019-09 keyword ignored by pg_jsonschema (verified)",
    "dependentSchemas": "2019-09 keyword ignored by pg_jsonschema (verified)",
    "minContains": "2019-09 keyword ignored by pg_jsonschema (verified)",
    "maxContains": "2019-09 keyword ignored by pg_jsonschema (verified)",
    "$ref": "reference left after expand(): a CHECK literal is self-contained; local #/$defs references resolve in pg_jsonschema (verified), so expand() must inline them",
    "$anchor": "2019-09 keyword [No verificado]",
    "$dynamicRef": "2020-12 keyword [No verificado]",
    "$dynamicAnchor": "2020-12 keyword [No verificado]",
    "$recursiveRef": "2019-09 keyword [No verificado]",
    "$recursiveAnchor": "2019-09 keyword [No verificado]",
}
_SUBESQUEMA = {"items", "additionalItems", "contains", "propertyNames", "additionalProperties", "not", "if", "then", "else",
               "unevaluatedItems", "unevaluatedProperties"}
_MAPA_DE_SUBESQUEMAS = {"properties", "patternProperties", "$defs", "definitions", "dependentSchemas"}
_LISTA_DE_SUBESQUEMAS = {"allOf", "anyOf", "oneOf", "prefixItems"}
# First and last line of the header of every pgTAP file in supabase/tests.
REGLA_PGTAP = "-- " + "=" * 77


def incompatibilidades_pg_jsonschema(schema, ruta="#"):
    """Keywords of an expanded schema that pg_jsonschema in Supabase does not apply as 2020-12 (DA-37).

    Walks only schema positions: property names and enum/const/default values are data, not keywords.
    """
    if not isinstance(schema, dict):
        return []
    hallazgos = [f"{ruta}/{clave}: {motivo}" for clave, motivo in PG_JSONSCHEMA_SIN_SOPORTE.items() if clave in schema]
    if isinstance(schema.get("items"), bool):
        hallazgos.append(f"{ruta}/items: boolean items; with items: false pg_jsonschema accepts only an empty array (verified)")
    if isinstance(schema.get("items"), list):
        hallazgos.append(f"{ruta}/items: array form, a draft-7 tuple 2020-12 rejects; use a single items schema plus minItems/maxItems")
    for clave, valor in schema.items():
        if clave in _SUBESQUEMA:
            for i, sub in enumerate(valor) if isinstance(valor, list) else [(None, valor)]:
                hallazgos += incompatibilidades_pg_jsonschema(sub, f"{ruta}/{clave}" + ("" if i is None else f"/{i}"))
        elif clave in _MAPA_DE_SUBESQUEMAS and isinstance(valor, dict):
            for nombre, sub in valor.items():
                hallazgos += incompatibilidades_pg_jsonschema(sub, f"{ruta}/{clave}/{nombre}")
        elif clave in _LISTA_DE_SUBESQUEMAS and isinstance(valor, list):
            for i, sub in enumerate(valor):
                hallazgos += incompatibilidades_pg_jsonschema(sub, f"{ruta}/{clave}/{i}")
    return hallazgos


def pgtap(numero, tema, cubre, lotes, garantia, aserciones):
    """Generated pgTAP file with the convention of supabase/tests: header, exact plan and final rollback.

    Every assertion is one line and one test (is, ok or a skip of 1).
    """
    cabecera = [REGLA_PGTAP, f"-- QTPillo · test {numero} · {tema}", f"-- {cubre} · valida {lotes}"]
    cabecera += ["-- " + linea for linea in textwrap.wrap(f"Garantia: {garantia}", 85)]
    return "\n".join(cabecera + [REGLA_PGTAP, "begin;", f"select plan({len(aserciones)});", *aserciones,
                                 "select * from finish();", "rollback;", ""])


def pointer(document, fragment):
    for part in fragment.strip("/").split("/") if fragment else []:
        document = document[part.replace("~1", "/").replace("~0", "~")]
    return document


def expand(value, document):
    if isinstance(value, list):
        return [expand(item, document) for item in value]
    if not isinstance(value, dict):
        return value
    if "$ref" in value:
        file, _, fragment = value["$ref"].partition("#")
        target = json.loads((SCHEMAS / file).read_text(encoding="utf-8")) if file else document
        resolved = expand(pointer(target, fragment), target)
        siblings = {k: expand(v, document) for k, v in value.items() if k != "$ref"}
        # Preserve both validations when a reference has sibling keywords.
        return {"allOf": [resolved, siblings]} if siblings else resolved
    return {k: expand(v, document) for k, v in value.items()}


def mapped_schema(mapping, *, historical=False, congelado=False, congelados=None):
    """Return the current or historical schema for a mapped constraint."""
    congelados = CONGELADOS if congelados is None else congelados
    if congelado and mapping[2] in congelados:
        path = congelados[mapping[2]]
    else:
        path = SCHEMAS / (mapping[3] + ".json")
    document = json.loads(path.read_text(encoding="utf-8"))
    if historical and mapping[2] == "config_pipeline_esquema":
        # Migration 26 is an immutable historical snapshot. Pipeline evolves
        # forward-only in migration 34, so its original schema is reconstructed
        # solely for the drift check without rewriting history.
        document.get("properties", {}).pop("captura", None)
    return expand(pointer(document, mapping[4]), document)


def sql_literal(value):
    return "'" + json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("'", "''") + "'::json"


def render():
    lines = ["-- Canonical contracts, generated by packages/contracts/check_contracts.py.",
             "-- Corrective migration: validates existing rows; aborts on incompatible data.", "begin;", ""]
    for mapping in MAPPINGS:
        table, column, constraint, schema, fragment, guard, replace = mapping
        lines.append(f"-- {schema}.json#{fragment} -> {table}.{column}")
        lines.append(f"alter table {table} drop constraint if exists {constraint};")
        lines.append(f"alter table {table} add constraint {constraint} check ({guard}extensions.json_matches_schema({sql_literal(mapped_schema(mapping, historical=True, congelado=True))}, {column}::json));")
        lines.append("")
    return "\n".join(lines) + "commit;\n"


def render_test():
    aserciones = []
    for mapping in MAPPINGS:
        table, _, constraint, _, _, _, _ = mapping
        if constraint in CONGELADOS:
            continue
        literal = sql_literal(mapped_schema(mapping))
        aserciones.append(f"select is((select replace((regexp_match(pg_get_expr(conbin, conrelid), $re$json_matches_schema\\('((?:[^']|'')*)'::json$re$))[1], $q$''$q$, $q$'$q$)::jsonb from pg_constraint where conrelid='{table}'::regclass and conname='{constraint}'), ({literal})::jsonb, '{constraint}: exact canonical schema');")
        aserciones.append(f"select case when current_setting('qtpillo.harness', true) = 'true' then skip('pg_jsonschema no disponible en arnes; validacion Python separada', 1) else ok(not extensions.json_matches_schema({literal}, 'null'::json), '{constraint}: rejects JSON null') end;")
    return pgtap(18, "contratos JSON canonicos del modelo", "Cubre los CHECK json_matches_schema (packages/contracts/README.md)",
                 "lote 26", "cada CHECK de la migracion 26 que ninguna migracion posterior reemplaza es copia exacta de "
                 "su esquema en packages/contracts (generado por check_contracts.py) y rechaza JSON null en pg_jsonschema "
                 "real; en el arnes ese rechazo se omite con skip y lo valida Python. Las restricciones reemplazadas las "
                 "cubre la prueba de la migracion que las reemplaza.", aserciones)


def sync_forward_pipeline_constraint(*, write=False):
    """Keep migration 34 aligned with the current expanded pipeline schema."""
    mapping = next(m for m in MAPPINGS if m[2] == "config_pipeline_esquema")
    literal = sql_literal(mapped_schema(mapping))
    content = FORWARD_PIPELINE_MIGRATION.read_text(encoding="utf-8")
    pattern = re.compile(
        r"(config_pipeline_esquema check \(\n"
        r"  clave <> 'pipeline' or extensions\.json_matches_schema\(\n"
        r"    )'.*?'::json(,\n    valor::json\n  \)\n\);)",
        re.DOTALL,
    )
    updated, count = pattern.subn(rf"\g<1>{literal}\g<2>", content, count=1)
    assert count == 1, "Migration 34 pipeline constraint not found"
    if write:
        FORWARD_PIPELINE_MIGRATION.write_text(updated, encoding="utf-8", newline="\n")
    else:
        assert updated == content, "Migration 34 pipeline contract drift"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="regenerate test 18 (migration 26 is never rewritten)")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--export-query", action="store_true")
    parser.add_argument("--validate-export", type=Path)
    args = parser.parse_args()
    from neurocnt_contracts import MAPPINGS as NEUROCNT_MAPPINGS, check as check_neurocnt
    import backoffice_contracts
    import pg_jsonschema_contracts
    # Backoffice constraints join the export only once migration 44 exists: its tables are
    # created by migrations 37-39, and querying them earlier would break the harness.
    backoffice = backoffice_contracts.MAPPINGS if backoffice_contracts.generados_presentes() else []
    # One mapping per constraint; the last generator that replaces a constraint defines it.
    all_mappings = list({m[2]: m for m in MAPPINGS + NEUROCNT_MAPPINGS + backoffice}.values())
    if args.export_query:
        queries = []
        for mapping in all_mappings:
            table, column, constraint, _, _, guard, _ = mapping
            where = f"{column} is not null"
            if guard:
                where += " and not (" + guard.removesuffix(" or ") + ")"
            queries.append(f"select jsonb_build_object('contract','{constraint}','value',{column})::text from {table} where {where}")
        print(" union all ".join(queries))
        return
    if args.validate_export:
        validators = {m[2]: Draft202012Validator(mapped_schema(m)) for m in all_mappings}
        count = 0
        for line in args.validate_export.read_text(encoding="utf-8-sig").splitlines():
            row = json.loads(line)
            for error in validators[row["contract"]].iter_errors(row["value"]):
                raise ValueError(f"{row['contract']} {list(error.path)}: {error.message}")
            for error in pg_jsonschema_contracts.incoherencias_posicionales(row["contract"], row["value"]):
                raise ValueError(f"{row['contract']} {error}")
            count += 1
        print(f"OK: {count} exported JSON values")
        return
    schemas = list(SCHEMAS.glob("*.json"))
    for file in schemas:
        document = json.loads(file.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(expand(document, document))
        assert document["title"] == file.stem, file
        assert document["$id"].endswith("/" + file.name), file
    for constraint, path in CONGELADOS.items():
        document = json.loads(path.read_text(encoding="utf-8"))
        Draft202012Validator.check_schema(expand(document, document))
        assert any(m[2] == constraint for m in MAPPINGS), constraint
    # Lint every constraint of every generator, whether or not its migration exists yet.
    generadores = MAPPINGS + NEUROCNT_MAPPINGS + backoffice_contracts.MAPPINGS + pg_jsonschema_contracts.MAPPINGS
    lint = {m[2]: incompatibilidades_pg_jsonschema(mapped_schema(m)) for m in generadores}
    lint = {constraint: found for constraint, found in lint.items() if found}
    assert not lint, f"pg_jsonschema does not apply these keywords (DA-37): {lint}"
    assert MIGRATION.read_text(encoding="utf-8") == render(), "Migration 26 contract drift"
    if args.write:
        SQL_TEST.write_text(render_test(), encoding="utf-8", newline="\n")
        sync_forward_pipeline_constraint(write=True)
    assert SQL_TEST.read_text(encoding="utf-8") == render_test(), "pgTAP contract drift"
    sync_forward_pipeline_constraint()
    check_neurocnt()
    generated = backoffice_contracts.check()
    pg_jsonschema_contracts.check()
    state = "generated" if generated else "migration 44 and test 32 pending: backoffice_contracts.py --write"
    print(f"OK: {len(schemas)} schemas; {len(MAPPINGS)} base constraints in migration 26 ({len(CONGELADOS)} frozen) "
          f"+ {len(NEUROCNT_MAPPINGS)} NeuroCNT + {len(backoffice_contracts.MAPPINGS)} backoffice ({state}) "
          f"+ {len(pg_jsonschema_contracts.MAPPINGS)} replaced in migration 46; pg_jsonschema lint clean on {len({m[2] for m in generadores})} constraints")


if __name__ == "__main__":
    main()
