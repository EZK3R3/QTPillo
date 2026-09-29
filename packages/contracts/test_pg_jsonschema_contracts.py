"""pg_jsonschema compatibility (DA-37): lint, accepted-set equivalence, frozen copies and migration 46.

pg_jsonschema in Supabase evaluates draft-7: Draft7Validator stands for it here, Draft202012Validator
for the declared semantics.
"""
import copy
import hashlib
import itertools
import json
import re
from pathlib import Path

import pytest
from jsonschema import Draft7Validator, Draft202012Validator

import backoffice_contracts
import check_contracts
import neurocnt_contracts
import pg_jsonschema_contracts as pgjs
from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema, mapped_schema, sql_literal

PAQUETE = Path(__file__).parent
# sha256 of each frozen copy: the schema file its applied migration was generated with.
CONGELADOS_SHA256 = {
    "congelados/lote26/detecciones.v1.json": "b5c1779cc30210d04caf6334d73d364c80654623543fdacdd88bb54273433cf8",
    "congelados/lote26/pipeline.v1.json": "1318b77a49f9fa56a762a0a76174655b175bfbcf5d73d7c4987ab9e6a3d4b3fe",
    "congelados/lote26/score_card.v3.json": "9ccbc205b082e92855a3a46ab9982836b486e847c52c68292561e12406fa6d86",
    "congelados/lote26/senal_detalle.v1.json": "a4bedf7165e5a6fc22731e0b4ca09fae0dfd8c5250705bcfcaedc971b2954078",
    "congelados/lote29/neurocnt_hechos_visuales.v1.json": "6b868cf74f1897b041b879f2c315e34c4f14ec776009a9eeca7b3da447ed5d71",
    "congelados/lote34/pipeline.v1.json": "db7f71222cb6c94183afbd33e5be17d316988a0d015231fe7e26a4a7dc0d7905",
    "congelados/lote44/detecciones.v1.json": "82a687ecacf59d4859745485d084e6e1a24471d2583fda611ad1cdfc0e56833d",
    "congelados/lote44/evaluacion_corrida.v1.json": "0a7598bcaa6ace122f54608d9700288e0bd0cb103f052c58b0f1f0c7b03b8c66",
    "congelados/lote65/senal_detalle.v1.json": "a553aa71f811facb347a7b7e14a2a4cee7038edfba1c18d202a59dda844c8b00",
    "congelados/lote65/score_card.v3.json": "d14845cbca883d1c483cda3b5878ecf84d4401cbac387524b6f857f489725091",
    "congelados/lote68/senal_detalle.v1.json": "209b0563cee54d29747c940603b8744254b85d05dc3cad94587395f9b8c10e6f",
    "congelados/lote68/score_card.v3.json": "d14845cbca883d1c483cda3b5878ecf84d4401cbac387524b6f857f489725091",
    "congelados/lote108/neurocnt_solicitud_evaluacion_normativa.v1.json": "1862262302d27fcff606c9757c9e9f72e10e500e5234b3e08b84187bbf79fe0b",
}
VALORES = [-0.5, 0, 0.25, 1, 1.5, "0.5", None, True, [0.5]]


def cargar(ruta):
    return json.loads(ruta.read_text(encoding="utf-8"))


def esquema(nombre):
    documento = cargar(SCHEMAS / f"{nombre}.json")
    return expand(documento, documento)


def candidatos_bbox():
    candidatos = [list(c) for n in range(5) for c in itertools.product(VALORES, repeat=n)]
    candidatos += [list(c) for n in (5, 6) for c in itertools.product([0, 1.5], repeat=n)]
    return candidatos + [{}, "0,0,1,1", None, 4, {"x": 0, "y": 0, "ancho": 1, "alto": 1}]


def todos_los_mappings():
    fuentes = check_contracts.MAPPINGS + neurocnt_contracts.MAPPINGS + backoffice_contracts.MAPPINGS + pgjs.MAPPINGS
    return list({m[2]: m for m in fuentes}.values())


def con_bbox(bbox):
    return {"hechos": [{"soportes": [{"bbox": bbox}]}]}


# --- frozen copies and applied migrations ------------------------------------------------------

def test_congelados_byte_a_byte():
    assert {str(p.relative_to(PAQUETE)).replace("\\", "/") for p in PAQUETE.glob("congelados/*/*.json")} == set(CONGELADOS_SHA256)
    for ruta, sha in CONGELADOS_SHA256.items():
        assert hashlib.sha256((PAQUETE / ruta).read_bytes()).hexdigest() == sha, ruta
    assert check_contracts.CONGELADOS == {
        "evidencias_detecciones_esquema": PAQUETE / "congelados/lote26/detecciones.v1.json",
        "scores_card_esquema": PAQUETE / "congelados/lote26/score_card.v3.json",
        "config_pipeline_esquema": PAQUETE / "congelados/lote26/pipeline.v1.json",
        "senales_detalle_esquema": PAQUETE / "congelados/lote26/senal_detalle.v1.json",
    }
    assert neurocnt_contracts.CONGELADOS == {
        "neurocnt_visual_salida_esquema": PAQUETE / "congelados/lote29/neurocnt_hechos_visuales.v1.json",
        "neurocnt_evaluacion_entrada_esquema": PAQUETE / "congelados/lote108/neurocnt_solicitud_evaluacion_normativa.v1.json",
    }
    assert backoffice_contracts.CONGELADOS == {
        "evidencias_detecciones_esquema": PAQUETE / "congelados/lote44/detecciones.v1.json",
        "evaluaciones_corridas_payload_esquema": PAQUETE / "congelados/lote44/evaluacion_corrida.v1.json",
    }


@pytest.mark.parametrize("generador", [neurocnt_contracts, backoffice_contracts], ids=["migracion_29", "migracion_44"])
def test_migracion_aplicada_se_reproduce_con_su_copia_congelada(generador):
    sql = generador.render()
    assert generador.MIGRATION.read_text(encoding="utf-8") == sql
    for constraint in generador.CONGELADOS:
        mapping = next(m for m in generador.MAPPINGS if m[2] == constraint)
        frozen = sql_literal(mapped_schema(mapping, congelado=True, congelados=generador.CONGELADOS))
        actual = sql_literal(mapped_schema(mapping))
        assert frozen in sql
        # A frozen copy normally differs from the current schema (a later migration replaced it with a
        # different contract). When a later migration replaces the constraint without changing the
        # embedded schema (lote 108 accepts v1-or-v2 while keeping the v1 literal frozen), they match.
        if frozen != actual:
            assert actual not in sql
        assert constraint not in generador.render_test()


# --- lint --------------------------------------------------------------------------------------

@pytest.mark.parametrize("ruta,constraint", [
    ("congelados/lote44/detecciones.v1.json", "evidencias_detecciones_esquema"),
    ("congelados/lote29/neurocnt_hechos_visuales.v1.json", "neurocnt_visual_salida_esquema"),
])
def test_lint_detecta_los_literales_que_pg_jsonschema_rechazo(ruta, constraint):
    documento = cargar(PAQUETE / ruta)
    hallazgos = incompatibilidades_pg_jsonschema(expand(documento, documento))
    assert any("/bbox/prefixItems:" in h for h in hallazgos), hallazgos
    assert any("/bbox/items: boolean items" in h for h in hallazgos), hallazgos


def test_lint_acepta_la_copia_del_lote_26():
    documento = cargar(PAQUETE / "congelados/lote26/detecciones.v1.json")
    assert incompatibilidades_pg_jsonschema(expand(documento, documento)) == []


@pytest.mark.parametrize("fragmento,ruta", [
    ({"type": "array", "prefixItems": [{"type": "number"}]}, "#/prefixItems"),
    ({"type": "array", "items": False}, "#/items"),
    ({"type": "array", "items": True}, "#/items"),
    ({"type": "array", "items": [{"type": "number"}], "additionalItems": False}, "#/items"),
    ({"type": "array", "additionalItems": False}, "#/additionalItems"),
    ({"type": "array", "unevaluatedItems": False}, "#/unevaluatedItems"),
    ({"type": "object", "unevaluatedProperties": False}, "#/unevaluatedProperties"),
    ({"dependentRequired": {"a": ["b"]}}, "#/dependentRequired"),
    ({"dependentSchemas": {"a": {"required": ["b"]}}}, "#/dependentSchemas"),
    ({"contains": {"const": 1}, "minContains": 2}, "#/minContains"),
    ({"contains": {"const": 1}, "maxContains": 1}, "#/maxContains"),
    ({"$defs": {"n": {"type": "number"}}, "$ref": "#/$defs/n"}, "#/$ref"),
    ({"$anchor": "a"}, "#/$anchor"),
    ({"$dynamicRef": "#a"}, "#/$dynamicRef"),
    ({"$dynamicAnchor": "a"}, "#/$dynamicAnchor"),
    ({"$recursiveRef": "#"}, "#/$recursiveRef"),
    ({"$recursiveAnchor": True}, "#/$recursiveAnchor"),
    ({"properties": {"a": {"prefixItems": []}}}, "#/properties/a/prefixItems"),
    ({"items": {"allOf": [{}, {"unevaluatedProperties": False}]}}, "#/items/allOf/1/unevaluatedProperties"),
    ({"if": {"const": 1}, "then": {"items": False}}, "#/then/items"),
    ({"not": {"patternProperties": {"^x": {"dependentRequired": {}}}}}, "#/not/patternProperties/^x/dependentRequired"),
    ({"$defs": {"t": {"type": "array", "prefixItems": []}}}, "#/$defs/t/prefixItems"),
])
def test_lint_detecta_cada_palabra_clave_sin_soporte(fragmento, ruta):
    assert any(h.startswith(ruta + ":") for h in incompatibilidades_pg_jsonschema(fragmento)), incompatibilidades_pg_jsonschema(fragmento)


def test_lint_no_confunde_datos_ni_nombres_de_propiedad_con_palabras_clave():
    esquema_con_nombres = {
        "type": "object",
        "required": ["prefixItems", "dependentRequired"],
        "properties": {"prefixItems": {"type": "string"}, "items": {"type": "number"}, "$ref": {"const": {"$ref": "#"}}},
        "enum": [{"items": False, "unevaluatedProperties": False}],
        "default": {"prefixItems": []},
        "examples": [{"minContains": 1}],
        "$defs": {"inerte": {"type": "number", "exclusiveMinimum": 0}},
        "allOf": [{"if": {"properties": {"a": {"const": True}}}, "then": {"required": ["b"]}}],
    }
    assert incompatibilidades_pg_jsonschema(esquema_con_nombres) == []


def test_ningun_check_vigente_usa_palabras_que_pg_jsonschema_no_aplica():
    hallazgos = {m[2]: incompatibilidades_pg_jsonschema(mapped_schema(m)) for m in todos_los_mappings()}
    assert {c: h for c, h in hallazgos.items() if h} == {}


def test_cada_palabra_de_la_lista_declara_si_se_verifico_en_remoto():
    for clave, motivo in check_contracts.PG_JSONSCHEMA_SIN_SOPORTE.items():
        assert ("(verified)" in motivo) != ("[No verificado]" in motivo), clave


@pytest.mark.parametrize("mapping", [m for m in todos_los_mappings() if (PAQUETE / "examples" / f"{m[3]}.valido.json").exists()],
                         ids=lambda m: m[2])
def test_draft_7_y_2020_12_coinciden_en_los_ejemplos_de_cada_check(mapping):
    literal = mapped_schema(mapping)
    for tipo, aceptado in (("valido", True), ("invalido", False)):
        valor = backoffice_contracts.example(mapping[3], tipo)
        assert Draft202012Validator(literal).is_valid(valor) is aceptado, tipo
        assert Draft7Validator(literal).is_valid(valor) is aceptado, tipo


# --- accepted-set equivalence ------------------------------------------------------------------

def test_detecciones_bbox_mismo_conjunto_que_la_migracion_44_en_2020_12_y_en_draft_7():
    lote44 = cargar(PAQUETE / "congelados/lote44/detecciones.v1.json")["items"]["properties"]["bbox"]
    lote26 = cargar(PAQUETE / "congelados/lote26/detecciones.v1.json")["items"]["properties"]["bbox"]
    vigente = esquema("detecciones.v1")["items"]["properties"]["bbox"]
    anterior, historico = Draft202012Validator(lote44), Draft202012Validator(lote26)
    declarado, pg_jsonschema = Draft202012Validator(vigente), Draft7Validator(vigente)
    aceptados = 0
    for candidato in candidatos_bbox():
        esperado = anterior.is_valid(candidato)
        assert historico.is_valid(candidato) is esperado, candidato
        assert declarado.is_valid(candidato) is esperado, candidato
        assert pg_jsonschema.is_valid(candidato) is esperado, candidato
        aceptados += esperado
    assert aceptados == 3 ** 4
    # The literal of migration 44, read as draft-7, accepts no bbox at all: the defect migration 46 fixes.
    assert not any(Draft7Validator(lote44).is_valid(c) for c in candidatos_bbox())


def test_neurocnt_bbox_mismo_conjunto_que_la_migracion_29_con_la_regla_sql():
    lote29 = cargar(PAQUETE / "congelados/lote29/neurocnt_hechos_visuales.v1.json")
    ruta = ["properties", "hechos", "items", "properties", "soportes", "items", "properties", "bbox"]
    anterior_bbox, vigente_bbox = lote29, esquema("neurocnt_hechos_visuales.v1")
    for parte in ruta:
        anterior_bbox, vigente_bbox = anterior_bbox[parte], vigente_bbox[parte]
    anterior, declarado, pg_jsonschema = Draft202012Validator(anterior_bbox), Draft202012Validator(vigente_bbox), Draft7Validator(vigente_bbox)
    aceptados = 0
    for candidato in candidatos_bbox():
        con_area = pgjs.bbox_sin_area(con_bbox(candidato)) == []
        esperado = anterior.is_valid(candidato)
        assert (declarado.is_valid(candidato) and con_area) is esperado, candidato
        assert (pg_jsonschema.is_valid(candidato) and con_area) is esperado, candidato
        aceptados += esperado
    # x and y accept {0, 0.25, 1}; ancho and alto accept {0.25, 1}.
    assert aceptados == 3 * 3 * 2 * 2
    assert not any(Draft7Validator(anterior_bbox).is_valid(c) for c in candidatos_bbox())


def test_neurocnt_documento_completo_mismo_conjunto_con_la_regla_sql():
    documento = cargar(PAQUETE / "congelados/lote29/neurocnt_hechos_visuales.v1.json")
    anterior = Draft202012Validator(expand(documento, documento))
    declarado, pg_jsonschema = Draft202012Validator(esquema("neurocnt_hechos_visuales.v1")), Draft7Validator(esquema("neurocnt_hechos_visuales.v1"))
    base = backoffice_contracts.example("neurocnt_hechos_visuales.v1", "valido")
    aceptados = 0
    for bbox in itertools.product([-0.1, 0, 0.5, 1, 1.2], repeat=4):
        valor = copy.deepcopy(base)
        valor["hechos"][1]["soportes"][0]["bbox"] = list(bbox)
        con_area = pgjs.bbox_sin_area(valor) == []
        esperado = anterior.is_valid(valor)
        assert (declarado.is_valid(valor) and con_area) is esperado, bbox
        assert (pg_jsonschema.is_valid(valor) and con_area) is esperado, bbox
        aceptados += esperado
    assert aceptados == 3 * 3 * 2 * 2


# Results of BBOX_SIN_AREA with jsonb_path_exists on PostgreSQL 17.9 (literal SELECT, no objects).
@pytest.mark.parametrize("valor,con_hallazgo", [
    ({"hechos": [{"soportes": [{"bbox": [0.2, 0.2, 0.1, 0.1]}, {"bbox": [0.5, 0.4, 0.5, 0.6]}]}]}, False),
    ({"hechos": [{"soportes": [{"bbox": [0.2, 0.2, 0.1, 0.1]}]}, {"soportes": [{"bbox": [0.2, 0.2, 0, 0.1]}]}]}, True),
    (con_bbox([0, 0, 1, 0]), True),
    (con_bbox([0, 0, 1, -0.5]), True),
    (con_bbox([0, 0, 0.5, 0.5]), False),
    (con_bbox([0, 0]), False),
    (con_bbox("0,0,0,0"), False),
    (con_bbox([0, 0, "0", None]), False),
    ({}, False),
    (5, False),
])
def test_espejo_python_de_la_regla_jsonpath(valor, con_hallazgo):
    assert bool(pgjs.bbox_sin_area(valor)) is con_hallazgo


def test_la_regla_posicional_solo_aplica_a_su_restriccion():
    ancho_cero = copy.deepcopy(backoffice_contracts.example("neurocnt_hechos_visuales.v1", "valido"))
    ancho_cero["hechos"][0]["soportes"][0]["bbox"][2] = 0
    assert pgjs.incoherencias_posicionales("neurocnt_visual_salida_esquema", ancho_cero) == ["hechos[0].soportes[0].bbox[2]: not greater than 0"]
    assert pgjs.incoherencias_posicionales("evidencias_detecciones_esquema", ancho_cero) == []


# --- generated migration 46 and test 33 --------------------------------------------------------

def test_mappings_de_la_migracion_46_son_los_de_las_restricciones_reemplazadas():
    assert pgjs.MAPPINGS == [
        ("public.evidencias", "detecciones", "evidencias_detecciones_esquema", "detecciones.v1", "", "detecciones is null or ", True),
        ("public.extracciones_visuales", "respuesta_canonica", "neurocnt_visual_salida_esquema", "neurocnt_hechos_visuales.v1", "", "respuesta_canonica is null or ", True),
    ]
    assert pgjs.MIGRATION.name == "20260915001100_46_contratos_compatibles_pg_jsonschema.sql"
    assert pgjs.SQL_TEST.name == "33_contratos_compatibles_pg_jsonschema.sql"


def test_migracion_46_idempotente_con_los_literales_vigentes_y_la_regla_posicional():
    sql = pgjs.render()
    assert sql.startswith("-- Generated by packages/contracts/pg_jsonschema_contracts.py") and sql.endswith("commit;\n")
    for mapping in pgjs.MAPPINGS:
        table, column, constraint, _, _, guard, _ = mapping
        drop = f"alter table {table} drop constraint if exists {constraint};"
        add = f"alter table {table} add constraint {constraint} check ({guard}extensions.json_matches_schema({sql_literal(mapped_schema(mapping))}, {column}::json));"
        assert sql.count(drop) == 1 and sql.count(add) == 1 and sql.index(drop) < sql.index(add)
    drop = "alter table public.extracciones_visuales drop constraint if exists neurocnt_visual_salida_bbox_positiva;"
    add = ("alter table public.extracciones_visuales add constraint neurocnt_visual_salida_bbox_positiva check (respuesta_canonica is null "
           "or not jsonb_path_exists(respuesta_canonica, '$.hechos[*].soportes[*].bbox[2,3] ? (@ <= 0)'));")
    assert sql.count(drop) == 1 and sql.count(add) == 1 and sql.index(drop) < sql.index(add)
    assert '"prefixItems"' not in sql and '"items":false' not in sql


def test_prueba_33_paridad_ejemplos_y_casos_posicionales():
    prueba = pgjs.render_test()
    assert prueba.endswith("select * from finish();\nrollback;\n")
    for _, _, constraint, nombre, *_ in pgjs.MAPPINGS:
        assert prueba.count(f"'{constraint}: ") == 4, constraint
        assert f"'{constraint}: exact canonical schema'" in prueba
        assert f"'{constraint}: accepts examples/{nombre}.valido.json'" in prueba
        assert f"'{constraint}: rejects examples/{nombre}.invalido.json'" in prueba
    assert prueba.count(backoffice_contracts.HARNESS_SKIP) == 3 * len(pgjs.MAPPINGS)
    posicionales = [linea for linea in prueba.splitlines() if "neurocnt_visual_salida_bbox_positiva: " in linea]
    assert [re.search(r"'neurocnt_visual_salida_bbox_positiva: ([^']*)'\);$", l).group(1) for l in posicionales] == [
        "CHECK uses the bbox jsonpath",
        "accepts examples/neurocnt_hechos_visuales.v1.valido.json",
        "accepts bbox [0, 0, 0.5, 0.5]",
        "rejects bbox with ancho 0",
        "rejects bbox with alto 0",
    ]
    # jsonb_path_exists is core PostgreSQL: the positional checks also run in the harness.
    assert not any(backoffice_contracts.HARNESS_SKIP in l for l in posicionales)


def test_migracion_46_y_prueba_33_generadas_sin_deriva():
    pgjs.check()


# --- pgTAP convention of the generated tests ---------------------------------------------------

@pytest.mark.parametrize("generador,numero,lotes", [(check_contracts, 18, "lote 26"), (neurocnt_contracts, 20, "lote 29"),
                                                    (backoffice_contracts, 32, "lote 44"), (pgjs, 33, "lote 46")],
                         ids=["test_18", "test_20", "test_32", "test_33"])
def test_pgtap_generado_con_cabecera_del_proyecto_y_plan_exacto(generador, numero, lotes):
    prueba = generador.render_test()
    lineas = prueba.splitlines()
    manual = (check_contracts.ROOT / "supabase/tests/31_solicitar_sello_expediente.sql").read_text(encoding="utf-8").splitlines()
    assert lineas[0] == manual[0] == check_contracts.REGLA_PGTAP
    assert re.fullmatch(rf"-- QTPillo · test {numero} · \S.*", lineas[1]), lineas[1]
    assert re.fullmatch(rf"-- Cubre \S.* · valida {lotes}", lineas[2]), lineas[2]
    assert lineas[3].startswith("-- Garantia: ")
    fin = lineas.index(check_contracts.REGLA_PGTAP, 1)
    assert all(l.startswith("-- ") and len(l) <= 88 for l in lineas[1:fin])
    assert lineas[fin + 1] == "begin;" and lineas[-2:] == ["select * from finish();", "rollback;"]
    plan = re.fullmatch(r"select plan\((\d+)\);", lineas[fin + 2])
    aserciones = lineas[fin + 3:-2]
    assert plan and int(plan.group(1)) == len(aserciones) > 0 and "no_plan" not in prueba
    assert all(re.match(r"select (is|ok|case when current_setting)\(|select case when current_setting", l) for l in aserciones)
    assert prueba.count("\nbegin;\n") == 1 and prueba.count("\nrollback;\n") == 1
    assert generador.SQL_TEST.name.startswith(f"{numero}_") and generador.SQL_TEST.read_text(encoding="utf-8") == prueba


def test_pruebas_32_y_33_cubren_e13_del_change():
    for generador in (backoffice_contracts, pgjs):
        assert "-- Cubre E13 (sdd/reto1-bo-base-datos/spec) · valida " in generador.render_test()


# --- published TypeScript types ----------------------------------------------------------------

def test_tipos_ts_publicados_sin_prefix_items_y_bbox_number_array():
    generador = (PAQUETE / "scripts/generar_ts.mjs").read_text(encoding="utf-8")
    publicados = re.findall(r'"([^"]+)"', re.search(r"const PUBLICADOS = \[(.*?)\];", generador, re.S).group(1))
    assert "detecciones.v1" in publicados and "prefixItems" not in generador
    for nombre in publicados:
        assert "prefixItems" not in (SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"), nombre
    assert "  bbox: number[];\n" in (PAQUETE / "generated/ts/detecciones.v1.ts").read_text(encoding="utf-8")
