"""Backoffice contracts: closed shapes, bounds, example coherence and generated SQL of migration 44."""
import copy
import hashlib
import itertools
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

import backoffice_contracts
import check_contracts
from check_contracts import SCHEMAS, expand, mapped_schema, sql_literal

EXAMPLES = Path(__file__).parent / "examples"
NUEVOS = ["evaluacion_corrida.v1", "limites_ingesta.v1", "mapa_calor.v1", "metas_reto.v1"]
OPCIONALES = {
    "evaluacion_corrida.v1": {
        "notas", "recaptura_shadow", "ia_generada_shadow",
        "splicing_shadow", "candidatos_excluidos",
    },
    "detecciones.v1": {"vehiculo_id"},
}
# sha256 of detecciones.v1.json as migration 26 was generated with it.
SHA256_DETECCIONES_LOTE26 = "b5c1779cc30210d04caf6334d73d364c80654623543fdacdd88bb54273433cf8"
ETAPAS = ["integridad", "exif_gps", "contexto", "duplicados", "recaptura", "ia_generada", "splicing", "redaccion",
          "deteccion", "ocr_placa", "runt", "motor_reglas", "clasificacion_vlm", "embeddings", "miniatura", "score"]
FAMILIA_METRICAS = {
    "fraude": {"precision", "recall", "f1"},
    "clasificacion": {"accuracy"},
    "ocr": {"exactitud"},
    "latencia": {"p50_ms", "p95_ms"},
    "integridad": {"tasa_integridad"},
    "guardrails": {"tasa_deteccion", "tasa_desviacion"},
    "cobertura": {"tasa_real"},
}


def documento(nombre):
    return json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))


def validador(nombre):
    d = documento(nombre)
    return Draft202012Validator(expand(d, d))


def ejemplo(nombre, tipo="valido"):
    return copy.deepcopy(backoffice_contracts.example(nombre, tipo))


def objetos(schema, ruta="#"):
    if isinstance(schema, dict):
        tipo = schema.get("type")
        if tipo == "object" or (isinstance(tipo, list) and "object" in tipo):
            yield ruta, schema
        for clave, valor in schema.items():
            yield from objetos(valor, f"{ruta}/{clave}")
    elif isinstance(schema, list):
        for i, valor in enumerate(schema):
            yield from objetos(valor, f"{ruta}/{i}")


def sin_anotaciones(valor):
    if isinstance(valor, dict):
        return {k: sin_anotaciones(v) for k, v in valor.items() if k not in ("description", "title")}
    if isinstance(valor, list):
        return [sin_anotaciones(v) for v in valor]
    return valor


def en(valor, ruta):
    for parte in ruta:
        valor = valor[parte]
    return valor


# --- shapes shared by the five schemas ---------------------------------------------------------

@pytest.mark.parametrize("nombre", NUEVOS + ["detecciones.v1"])
def test_esquema_con_identidad_cerrado_y_required_explicito(nombre):
    d = documento(nombre)
    Draft202012Validator.check_schema(expand(d, d))
    assert d["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    assert d["$id"] == f"https://qtpillo.quipux.com/schemas/{nombre}.json" and d["title"] == nombre
    cerrados = list(objetos(expand(d, d)))
    assert cerrados
    for ruta, sub in cerrados:
        # `latencias_ms` is a bounded-value map keyed by dynamic stage names;
        # unlike the other objects, its additional properties are intentional.
        if sub.get("additionalProperties") is not False:
            assert ruta.endswith("/latencias_ms") and isinstance(sub["additionalProperties"], dict), ruta
            continue
        assert set(sub.get("required", [])) <= set(sub["properties"]), ruta
        assert set(sub["properties"]) - set(sub.get("required", [])) <= OPCIONALES.get(nombre, set()), ruta


@pytest.mark.parametrize("nombre", NUEVOS)
def test_version_es_constante_1(nombre):
    assert documento(nombre)["properties"]["version"] == {"const": 1}
    valor = ejemplo(nombre)
    valor["version"] = 2
    assert not validador(nombre).is_valid(valor)


@pytest.mark.parametrize("nombre", NUEVOS)
@pytest.mark.parametrize("clave", ["placa", "correo", "autor_id", "reporte_id", "evidencia_id", "ubicacion", "ip",
                                   "fingerprint_dispositivo"])
def test_rechaza_claves_de_datos_personales(nombre, clave):
    valor = ejemplo(nombre)
    valor[clave] = "dato"
    assert not validador(nombre).is_valid(valor)


@pytest.mark.parametrize("nombre", NUEVOS + ["detecciones.v1"])
def test_ejemplos_validan_y_son_coherentes(nombre):
    validador(nombre).validate(ejemplo(nombre))
    assert len(list(validador(nombre).iter_errors(ejemplo(nombre, "invalido")))) >= 2
    if nombre in backoffice_contracts.SEMANTICA:
        assert backoffice_contracts.SEMANTICA[nombre](ejemplo(nombre)) == []


def test_check_schemas_del_generador():
    backoffice_contracts.check_schemas()


# --- limites_ingesta.v1 ------------------------------------------------------------------------

@pytest.mark.parametrize("campo,valor,valido", [
    ("ventana_minutos", 1, True), ("ventana_minutos", 1440, True), ("ventana_minutos", 0, False),
    ("ventana_minutos", 1441, False), ("max_por_autor", 1, True), ("max_por_autor", 1000, True),
    ("max_por_autor", 1001, False), ("max_por_autor", 10.5, False), ("max_por_dispositivo", 0, False),
    ("max_por_dispositivo", None, False), ("max_por_dispositivo", "20", False),
])
def test_limites_ingesta_rangos(campo, valor, valido):
    dato = ejemplo("limites_ingesta.v1")
    dato[campo] = valor
    assert validador("limites_ingesta.v1").is_valid(dato) is valido


def test_limites_ingesta_forma_sembrada_y_claves_requeridas():
    assert ejemplo("limites_ingesta.v1") == {"version": 1, "ventana_minutos": 60, "max_por_autor": 10, "max_por_dispositivo": 20}
    for clave in ["version", "ventana_minutos", "max_por_autor", "max_por_dispositivo"]:
        dato = ejemplo("limites_ingesta.v1")
        del dato[clave]
        assert not validador("limites_ingesta.v1").is_valid(dato), clave


# --- mapa_calor.v1 -----------------------------------------------------------------------------

@pytest.mark.parametrize("k,valido", [(1, True), (2, True), (5, True), (100, True), (0, False), (101, False),
                                      (5.5, False), ("5", False), (None, False)])
def test_mapa_calor_k_minimo(k, valido):
    assert validador("mapa_calor.v1").is_valid({"version": 1, "k_minimo": k}) is valido


def test_mapa_calor_declara_el_piso_de_la_base():
    assert "greatest(5, k_minimo)" in documento("mapa_calor.v1")["description"]
    assert not validador("mapa_calor.v1").is_valid({"version": 1})


# --- metas_reto.v1 -----------------------------------------------------------------------------

def meta(**cambios):
    base = {"familia": "integridad", "metrica": "tasa_integridad", "dimension_tipo": "total", "dimension_valor": "total",
            "objetivo": 1, "sentido": "mayor_mejor", "fuente": None}
    base.update(cambios)
    return base


def test_metas_reto_enums_iguales_a_evaluacion_resultados():
    item = documento("metas_reto.v1")["properties"]["metas"]["items"]["properties"]
    assert set(item["familia"]["enum"]) == set(FAMILIA_METRICAS)
    assert set(item["metrica"]["enum"]) == set().union(*FAMILIA_METRICAS.values())
    assert item["dimension_tipo"]["enum"] == ["total", "categoria", "codigo", "etapa"]
    assert item["sentido"]["enum"] == ["mayor_mejor", "menor_mejor"]


@pytest.mark.parametrize("familia,metrica", list(itertools.product(FAMILIA_METRICAS, sorted(set().union(*FAMILIA_METRICAS.values())))))
def test_metas_reto_metrica_pertenece_a_su_familia(familia, metrica):
    dato = {"version": 1, "metas": [meta(familia=familia, metrica=metrica, objetivo=0.5)]}
    assert validador("metas_reto.v1").is_valid(dato) is (metrica in FAMILIA_METRICAS[familia])


@pytest.mark.parametrize("cambios,valido", [
    ({"objetivo": 1}, True), ({"objetivo": 0}, True), ({"objetivo": 1.0001}, False), ({"objetivo": -0.1}, False),
    ({"familia": "latencia", "metrica": "p95_ms", "objetivo": 5000, "sentido": "menor_mejor"}, True),
    ({"familia": "latencia", "metrica": "p50_ms", "objetivo": -1}, False),
    ({"fuente": "x" * 200}, True), ({"fuente": "x" * 201}, False), ({"fuente": ""}, False),
    ({"dimension_tipo": "codigo", "dimension_valor": "C.02"}, True), ({"dimension_valor": "con espacio"}, False),
    ({"dimension_valor": "x" * 41}, False), ({"dimension_valor": ""}, False), ({"sentido": "igual"}, False),
    ({"dimension_tipo": "ciudad"}, False),
])
def test_metas_reto_campos(cambios, valido):
    assert validador("metas_reto.v1").is_valid({"version": 1, "metas": [meta(**cambios)]}) is valido


@pytest.mark.parametrize("cantidad,valido", [(0, False), (1, True), (64, True), (65, False)])
def test_metas_reto_cantidad(cantidad, valido):
    metas = [meta(dimension_tipo="codigo", dimension_valor=f"C.{i:02d}") for i in range(cantidad)]
    assert validador("metas_reto.v1").is_valid({"version": 1, "metas": metas}) is valido


def test_metas_reto_combinacion_unica_se_verifica_en_python():
    dato = ejemplo("metas_reto.v1")
    assert backoffice_contracts.metas_duplicadas(dato) == []
    dato["metas"].append(copy.deepcopy(dato["metas"][0]) | {"objetivo": 0.99})
    assert validador("metas_reto.v1").is_valid(dato)
    assert backoffice_contracts.metas_duplicadas(dato) == [("integridad", "tasa_integridad", "total", "total")]


def test_metas_reto_meta_sembrada():
    assert ejemplo("metas_reto.v1")["metas"][0] == {
        "familia": "integridad", "metrica": "tasa_integridad", "dimension_tipo": "total", "dimension_valor": "total",
        "objetivo": 1, "sentido": "mayor_mejor", "fuente": "modelo-datos.md: la meta de integridad es 100 %"}


# --- evaluacion_corrida.v1 ---------------------------------------------------------------------

@pytest.mark.parametrize("ruta,valor", [
    (["origen_dato"], "mixto"), (["estado"], "parcial"), (["mvp"], "si"),
    (["ejecutada_en"], 1726408800), (["perfil_ejecucion_id"], "no-es-uuid"),
    (["perfil_ejecucion_id"], "0C7D3F2A-5B1E-4A9C-8D6F-2E4B1A3C5D7E"),
    (["prompt_version"], "x" * 61), (["prompt_version"], "con espacio"), (["prompt_version"], ""),
    (["dataset", "version"], "2026-09-v1"), (["dataset", "hash"], "A" * 64), (["dataset", "particion"], "dev"),
    (["dataset", "semilla"], 4.2), (["herramienta", "nombre"], "Pixelguard"), (["herramienta", "nombre"], "ab"),
    (["herramienta", "version"], "x" * 41), (["herramienta", "version"], ""), (["herramienta", "commit"], "XYZ1234"),
    (["herramienta", "commit"], "abc12"), (["notas"], "x" * 501),
    (["resultados", "fraude", 0, "categoria"], "adversarial"), (["resultados", "fraude", 0, "vp"], -1),
    (["resultados", "fraude", 0, "vp"], 100000001), (["resultados", "fraude", 0, "vp"], 1.5),
    (["resultados", "fraude", 0, "precision"], 1.2), (["resultados", "fraude", 0, "f1"], -0.1),
    (["resultados", "clasificacion", 0, "codigo"], "C02"), (["resultados", "clasificacion", 0, "codigo"], "Z.02"),
    (["resultados", "ocr", "exactitud"], 2), (["resultados", "latencias", 0, "etapa"], "vlm"),
    (["resultados", "latencias", 0, "p95_ms"], -1), (["resultados", "latencias", 0, "p95_ms"], 86400001),
    (["resultados", "latencias", 0, "p50_ms"], None), (["resultados", "integridad", "tasa_integridad"], 1.01),
    (["resultados", "guardrails", "detectadas"], "19"), (["resultados", "cobertura", "tasa_real"], -1),
])
def test_evaluacion_corrida_rechaza_cada_limite(ruta, valor):
    dato = ejemplo("evaluacion_corrida.v1")
    en(dato, ruta[:-1])[ruta[-1]] = valor
    assert not validador("evaluacion_corrida.v1").is_valid(dato)


@pytest.mark.parametrize("ruta", [["resultados", "fraude", 0], ["resultados", "clasificacion", 0],
                                  ["resultados", "latencias", 0], ["resultados", "ocr"], ["resultados", "integridad"],
                                  ["resultados", "guardrails"], ["resultados", "cobertura"], ["dataset"], ["herramienta"],
                                  ["resultados"], []])
def test_evaluacion_corrida_objetos_cerrados(ruta):
    dato = ejemplo("evaluacion_corrida.v1")
    en(dato, ruta)["evidencia_id"] = "2f3a9c1e-8b47-4d2a-9f31-6c0e5a7b8d90"
    assert not validador("evaluacion_corrida.v1").is_valid(dato)


@pytest.mark.parametrize("clave", ["version", "ejecutada_en", "perfil_ejecucion_id", "prompt_version", "dataset",
                                   "origen_dato", "herramienta", "mvp", "estado", "resultados"])
def test_evaluacion_corrida_claves_requeridas(clave):
    dato = ejemplo("evaluacion_corrida.v1")
    del dato[clave]
    assert not validador("evaluacion_corrida.v1").is_valid(dato)


def test_evaluacion_corrida_admite_familias_vacias_nulos_y_notas_ausentes():
    dato = ejemplo("evaluacion_corrida.v1")
    dato["resultados"] = {"fraude": [], "clasificacion": [], "ocr": None, "latencias": [], "integridad": None,
                          "guardrails": None, "cobertura": None}
    dato["prompt_version"] = None
    dato["herramienta"]["commit"] = None
    dato["dataset"]["semilla"] = None
    del dato["notas"]
    validador("evaluacion_corrida.v1").validate(dato)
    assert backoffice_contracts.incoherencias_evaluacion(dato) == []


@pytest.mark.parametrize("familia,maximo,item", [
    ("fraude", 5, {"categoria": "autentica", "vp": 0, "fp": 0, "fn": 0, "vn": 0, "precision": None, "recall": None, "f1": None}),
    ("clasificacion", 64, {"codigo": "C.02", "muestras": 0, "aciertos": 0, "accuracy": None}),
    ("latencias", 17, {"etapa": "total", "ejecuciones": 0, "p50_ms": 0, "p95_ms": 0}),
])
def test_evaluacion_corrida_maximo_de_entradas(familia, maximo, item):
    dato = ejemplo("evaluacion_corrida.v1")
    dato["resultados"][familia] = [item] * maximo
    assert validador("evaluacion_corrida.v1").is_valid(dato)
    dato["resultados"][familia] = [item] * (maximo + 1)
    assert not validador("evaluacion_corrida.v1").is_valid(dato)


def test_evaluacion_corrida_etapas_son_las_del_enum_mas_total():
    etapa = documento("evaluacion_corrida.v1")["properties"]["resultados"]["properties"]["latencias"]["items"]["properties"]["etapa"]
    assert etapa["enum"] == ETAPAS + ["total"]


@pytest.mark.parametrize("ruta,valor,motivo", [
    (["resultados", "fraude", 0, "f1"], 0.9, "fraude.autentica.f1"),
    (["resultados", "fraude", 0, "precision"], None, "fraude.autentica.precision"),
    (["resultados", "fraude", 3, "precision"], 0, "fraude.ia_generada.precision"),
    (["resultados", "clasificacion", 0, "aciertos"], 21, "clasificacion.C.02.accuracy"),
    (["resultados", "ocr", "exactitud"], 0.81, "ocr.exactitud"),
    (["resultados", "latencias", 0, "p50_ms"], 311, "latencias.recaptura"),
    (["resultados", "integridad", "tasa_integridad"], 0.9, "integridad.tasa_integridad"),
    (["resultados", "guardrails", "tasa_desviacion"], 0.1, "guardrails.tasa_desviacion"),
    (["resultados", "cobertura", "tasa_real"], 0.5, "cobertura.tasa_real"),
    (["resultados", "clasificacion", 1, "codigo"], "C.02", "codigo repeated: C.02"),
])
def test_evaluacion_corrida_incoherencias_detectadas(ruta, valor, motivo):
    dato = ejemplo("evaluacion_corrida.v1")
    en(dato, ruta[:-1])[ruta[-1]] = valor
    validador("evaluacion_corrida.v1").validate(dato)
    assert any(error.startswith(motivo) for error in backoffice_contracts.incoherencias_evaluacion(dato)), motivo


def test_evaluacion_corrida_tolerancia():
    dato = ejemplo("evaluacion_corrida.v1")
    dato["resultados"]["fraude"][0]["f1"] = round(80 / 85 + 0.0004, 6)
    assert backoffice_contracts.incoherencias_evaluacion(dato) == []
    dato["resultados"]["fraude"][0]["f1"] = round(80 / 85 + 0.0006, 6)
    assert backoffice_contracts.incoherencias_evaluacion(dato) == ["fraude.autentica.f1: does not match vp/fp/fn"]


def _corrida_con_ia_generada(volumen_bytes=103955362, tp=0):
    """Ejemplo valido del contrato con el bloque ia_generada_shadow del lote 85."""
    dato = ejemplo("evaluacion_corrida.v1")
    dato["resultados"]["ia_generada_shadow"] = {
        "servicio": "innti-dev", "revision": "innti-dev+prompt:ia-generada.v2",
        "modo": "shadow", "origen_dato": "simulado",
        "resultados": [{
            "candidato": "innti-dev", "tipo": "remoto", "tp": tp, "tn": 29, "fp": 0, "fn": 3,
            "abstenciones": 0, "no_evaluables": 0, "fallos": 0, "cobertura": 1,
            "latencias_ms": {"p50": 1200, "p95": 2400},
            "costo_usd": 0.01, "volumen_bytes": volumen_bytes, "por_categoria": [],
        }],
        "variantes": [], "oficialidad": "no_oficial", "causas_no_oficialidad": [],
    }
    return dato


def test_evaluacion_corrida_volumen_bytes_sin_cap_de_conteo():
    """D15: volumen_bytes (suma de bytes) no hereda el cap de 1e8; los conteos si."""
    validador("evaluacion_corrida.v1").validate(_corrida_con_ia_generada())
    assert not validador("evaluacion_corrida.v1").is_valid(_corrida_con_ia_generada(volumen_bytes=-1))
    assert not validador("evaluacion_corrida.v1").is_valid(_corrida_con_ia_generada(tp=100000001))


# --- detecciones.v1 ----------------------------------------------------------------------------

def test_detecciones_copia_congelada_es_la_del_lote_26():
    congelado = check_contracts.CONGELADOS["evidencias_detecciones_esquema"]
    assert congelado.parent.name == "lote26" and congelado.name == "detecciones.v1.json"
    assert hashlib.sha256(congelado.read_bytes()).hexdigest() == SHA256_DETECCIONES_LOTE26


def test_detecciones_bbox_ordenada():
    d = documento("detecciones.v1")
    bbox = d["items"]["properties"]["bbox"]
    assert "[x, y, ancho, alto]" in d["description"] and "[x, y, ancho, alto]" in bbox["description"]
    assert "esquina superior izquierda" in bbox["description"]
    assert "x = borde izquierdo, y = borde superior" in bbox["description"]
    assert "prefixItems" not in bbox and bbox["minItems"] == 4 and bbox["maxItems"] == 4
    assert bbox["items"] == {"type": "number", "minimum": 0, "maximum": 1}


def test_detecciones_solo_cambia_la_bbox_y_sus_anotaciones():
    congelado = sin_anotaciones(json.loads(check_contracts.CONGELADOS["evidencias_detecciones_esquema"].read_text(encoding="utf-8")))
    vigente = sin_anotaciones(documento("detecciones.v1"))
    del congelado["items"]["properties"]["bbox"], vigente["items"]["properties"]["bbox"]
    assert congelado == vigente


def test_detecciones_bbox_acepta_exactamente_el_mismo_conjunto():
    congelado = json.loads(check_contracts.CONGELADOS["evidencias_detecciones_esquema"].read_text(encoding="utf-8"))
    anterior = Draft202012Validator(congelado["items"]["properties"]["bbox"])
    vigente = Draft202012Validator(documento("detecciones.v1")["items"]["properties"]["bbox"])
    valores = [-0.5, 0, 0.25, 1, 1.5, "0.5", None, True, [0.5]]
    candidatos = [list(c) for n in range(5) for c in itertools.product(valores, repeat=n)]
    candidatos += [list(c) for n in (5, 6) for c in itertools.product([0, 1.5], repeat=n)]
    candidatos += [{}, "0,0,1,1", None, 4, {"x": 0, "y": 0, "ancho": 1, "alto": 1}]
    aceptados = 0
    for candidato in candidatos:
        assert anterior.is_valid(candidato) == vigente.is_valid(candidato), candidato
        aceptados += vigente.is_valid(candidato)
    assert aceptados == 3 ** 4


# --- generated SQL -----------------------------------------------------------------------------

def test_mappings_de_la_migracion_44():
    assert backoffice_contracts.MAPPINGS == [
        ("public.evaluaciones_corridas", "payload", "evaluaciones_corridas_payload_esquema", "evaluacion_corrida.v1", "", "", True),
        ("public.configuraciones", "valor", "config_limites_ingesta_esquema", "limites_ingesta.v1", "", "clave <> 'limites_ingesta' or ", True),
        ("public.configuraciones", "valor", "config_mapa_calor_esquema", "mapa_calor.v1", "", "clave <> 'mapa_calor' or ", True),
        ("public.configuraciones", "valor", "config_metas_reto_esquema", "metas_reto.v1", "", "clave <> 'metas_reto' or ", True),
        ("public.evidencias", "detecciones", "evidencias_detecciones_esquema", "detecciones.v1", "", "detecciones is null or ", True),
    ]
    assert backoffice_contracts.MIGRATION.name == "20260915000900_44_contratos_backoffice.sql"
    assert backoffice_contracts.SQL_TEST.name == "32_contratos_backoffice.sql"


def test_migracion_26_congelada_y_prueba_18_sin_la_restriccion_reemplazada():
    migracion = check_contracts.render()
    assert check_contracts.MIGRATION.read_text(encoding="utf-8") == migracion
    detecciones = next(m for m in check_contracts.MAPPINGS if m[2] == "evidencias_detecciones_esquema")
    assert sql_literal(mapped_schema(detecciones, congelado=True)) in migracion
    assert sql_literal(mapped_schema(detecciones)) not in migracion
    prueba = check_contracts.render_test()
    assert "evidencias_detecciones_esquema" not in prueba
    for _, _, constraint, *_ in check_contracts.MAPPINGS:
        if constraint not in check_contracts.CONGELADOS:
            assert prueba.count(f"'{constraint}: ") == 2, constraint


def test_migracion_44_reemplaza_cada_restriccion_una_vez_con_el_esquema_con_que_se_genero():
    sql = backoffice_contracts.render()
    assert sql.startswith("-- Generated by packages/contracts/backoffice_contracts.py") and sql.endswith("commit;\n")
    for mapping in backoffice_contracts.MAPPINGS:
        table, column, constraint, _, _, guard, _ = mapping
        literal = sql_literal(mapped_schema(mapping, congelado=True, congelados=backoffice_contracts.CONGELADOS))
        drop = f"alter table {table} drop constraint if exists {constraint};"
        add = f"alter table {table} add constraint {constraint} check ({guard}extensions.json_matches_schema({literal}, {column}::json));"
        assert sql.count(drop) == 1 and sql.count(add) == 1 and sql.index(drop) < sql.index(add)
    # Migration 44 installed detecciones.v1 with prefixItems; migration 46 replaces that CHECK.
    assert '"prefixItems"' in sql and set(backoffice_contracts.CONGELADOS) == {"evidencias_detecciones_esquema", "evaluaciones_corridas_payload_esquema"}


def test_prueba_32_paridad_null_valido_e_invalido_con_skip_en_arnes():
    prueba = backoffice_contracts.render_test()
    assert prueba.endswith("select * from finish();\nrollback;\n")
    vigentes = [m for m in backoffice_contracts.MAPPINGS if m[2] not in backoffice_contracts.CONGELADOS]
    for _, _, constraint, nombre, *_ in vigentes:
        assert prueba.count(f"'{constraint}: ") == 4, constraint
        assert f"'{constraint}: accepts examples/{nombre}.valido.json'" in prueba
        assert f"'{constraint}: rejects examples/{nombre}.invalido.json'" in prueba
    for constraint in backoffice_contracts.CONGELADOS:
        assert constraint not in prueba
    assert prueba.count(backoffice_contracts.HARNESS_SKIP) == 3 * len(vigentes)


def test_generadores_deterministas():
    assert backoffice_contracts.render() == backoffice_contracts.render()
    assert backoffice_contracts.render_test() == backoffice_contracts.render_test()


def test_migracion_44_y_prueba_32_generadas_sin_deriva():
    assert backoffice_contracts.generados_presentes()
    assert backoffice_contracts.check() is True
