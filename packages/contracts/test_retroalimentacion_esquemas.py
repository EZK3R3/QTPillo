"""Esquemas de la retroalimentación del equipo: la solicitud (argumento de registrar_retroalimentacion, copia literal
en el lote 140, vigilada por retroalimentacion_contracts.py), la lectura del expediente (retroalimentaciones_reporte) y
la métrica por campo y fuente (metricas_retroalimentacion, lote 141). Cerrados, versionados, compatibles con
pg_jsonschema (draft-7) y con la matriz campo × objetivo × veredicto × valor de la spec: el servidor fija el valor del
sistema y la fuente, la placa del sistema nunca se copia y solo la lectura del expediente lleva la placa corregida."""
import copy
import importlib
import json
import sys
from pathlib import Path

import pytest
from jsonschema import Draft7Validator, Draft202012Validator, FormatChecker

from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema

RAIZ = Path(__file__).parent
EXAMPLES = RAIZ / "examples"
SOLICITUD, EXPEDIENTE, METRICAS = ("retroalimentacion_solicitud.v1", "retroalimentacion_expediente.v1",
                                   "metricas_retroalimentacion.v1")
NOMBRES = (SOLICITUD, EXPEDIENTE, METRICAS)
CAMPOS = ["placa", "tipo_vehiculo", "color", "marca", "vehiculo_objetivo", "infraccion", "hecho_visual",
          "evaluacion_autenticidad", "senal", "contexto", "otro"]
FUENTES = ["ocr", "analisis", "declarado", "dispositivo", "vlm", "motor_reglas", "neurocnt", "neurocnt_percepcion",
           "pixelguard", "contexto", "sistema"]
# Columnas que el servidor copia del objetivo: la solicitud no las admite (RB-06).
DEL_SERVIDOR = ("valor_sistema", "fuente", "modelo_id", "prompt_version", "analisis_id", "placa_distancia",
                "placa_forma_valida", "autor_id", "creado_en")
# Nombres de propiedad de datos personales o de rastreo que ninguno de los tres admite.
PROHIBIDOS = {"correo", "email", "ip", "nombre", "documento", "telefono", "autor", "autor_id", "usuario", "usuario_id",
              "validador_id", "lat", "lon", "latitud", "longitud", "ubicacion", "coordenadas", "fingerprint", "motivo",
              "relato", "descripcion", "numero_expediente"}
UUID = ["5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b", "0b6f8e1a-3c2d-4e5f-8a9b-1c2d3e4f5a6b",
        "1c7a9f2b-4d3e-4f6a-9b0c-2d3e4f5a6b7c", "2d8b0a3c-5e4f-4a7b-8c1d-3e4f5a6b7c8d"]


def cargar(nombre):
    return json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))


def expandido(nombre):
    documento = cargar(nombre)
    return expand(documento, documento)


def ejemplo(nombre, tipo="valido"):
    return json.loads((EXAMPLES / f"{nombre}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def validadores(nombre):
    """2020-12 con formatos (Python, TS) y draft-7 sobre el esquema expandido (lo que aplica pg_jsonschema, DA-37)."""
    return [Draft202012Validator(cargar(nombre), format_checker=FormatChecker()), Draft7Validator(expandido(nombre))]


def acepta(nombre, valor):
    return all(v.is_valid(valor) for v in validadores(nombre))


def rechaza(nombre, valor):
    return all(not v.is_valid(valor) for v in validadores(nombre))


def propiedades(nodo):
    if isinstance(nodo, dict):
        propias = list(nodo["properties"]) if isinstance(nodo.get("properties"), dict) else []
        return propias + [p for valor in nodo.values() for p in propiedades(valor)]
    if isinstance(nodo, list):
        return [p for valor in nodo for p in propiedades(valor)]
    return []


def objetos_cerrados(nodo, ruta="#"):
    if isinstance(nodo, dict):
        if nodo.get("type") == "object" and "properties" in nodo:
            assert nodo.get("additionalProperties") is False, ruta
            assert set(nodo.get("required", [])) == set(nodo["properties"]), f"{ruta}: todo campo es obligatorio"
        for clave, valor in nodo.items():
            objetos_cerrados(valor, f"{ruta}/{clave}")
    elif isinstance(nodo, list):
        for i, valor in enumerate(nodo):
            objetos_cerrados(valor, f"{ruta}/{i}")


def ramas_allof(nodo):
    if isinstance(nodo, dict):
        for clave, valor in nodo.items():
            if clave == "allOf":
                yield from valor
            yield from ramas_allof(valor)
    elif isinstance(nodo, list):
        for valor in nodo:
            yield from ramas_allof(valor)


def solicitud(**cambios):
    base = {"version": 1, "reporte_id": UUID[0], "campo": "placa", "objetivo_tipo": "vehiculo", "objetivo_id": UUID[1],
            "objetivo_clave": None, "objetivo_evidencia_id": None, "veredicto": "correcto", "valor_corregido": None,
            "comentario": None, "reemplaza_id": None}
    return {**base, **cambios}


# --- forma general -------------------------------------------------------------------------------

@pytest.mark.parametrize("nombre", NOMBRES)
def test_retro_esquema_cerrado_versionado_y_compatible_con_pg_jsonschema(nombre):
    documento = cargar(nombre)
    Draft202012Validator.check_schema(documento)
    Draft7Validator.check_schema(expandido(nombre))
    assert documento["title"] == nombre and documento["$id"].endswith(f"/{nombre}.json")
    assert documento["properties"]["version"] == {"type": "integer", "const": 1}
    assert not incompatibilidades_pg_jsonschema(expandido(nombre))
    objetos_cerrados(documento)


@pytest.mark.parametrize("nombre", NOMBRES)
def test_retro_ejemplos_validos_e_invalidos_con_ambas_semanticas(nombre):
    for validador in validadores(nombre):
        validador.validate(ejemplo(nombre))
        assert len(list(validador.iter_errors(ejemplo(nombre, "invalido")))) >= 2


@pytest.mark.parametrize("nombre", NOMBRES)
def test_retro_sin_propiedades_de_datos_personales(nombre):
    assert not set(propiedades(cargar(nombre))) & PROHIBIDOS


def test_retro_la_placa_corregida_no_llega_a_la_metrica():
    assert "placa" in propiedades(cargar(SOLICITUD)) and "placa" in propiedades(cargar(EXPEDIENTE))
    assert "placa" not in propiedades(cargar(METRICAS))


def test_retro_enums_y_valores_compartidos_entre_los_tres_contratos():
    solicitud_doc, expediente_doc, metricas_doc = (cargar(n) for n in NOMBRES)
    assert solicitud_doc["properties"]["campo"]["enum"] == CAMPOS
    assert expediente_doc["$defs"]["item"]["properties"]["campo"]["enum"] == CAMPOS
    assert metricas_doc["$defs"]["campo"]["enum"] == CAMPOS
    assert expediente_doc["$defs"]["fuente"]["enum"] == FUENTES == metricas_doc["$defs"]["fuente"]["enum"]
    for nombre in ("valor_placa", "valor_ilegible", "valor_tipo", "valor_color", "valor_marca", "valor_vehiculo",
                   "valor_ninguno", "valor_infraccion", "valor_indeterminado", "valor_autenticidad"):
        definicion = {k: v for k, v in solicitud_doc["$defs"][nombre].items() if k != "description"}
        assert {k: v for k, v in expediente_doc["$defs"][nombre].items() if k != "description"} == definicion, nombre


def test_retro_ninguna_rama_del_allof_lleva_description():
    """json-schema-to-typescript convierte una rama con description en un índice abierto: el comentario va en $comment."""
    for nombre in NOMBRES:
        assert all("description" not in rama for rama in ramas_allof(cargar(nombre))), nombre


# --- solicitud: matriz de la spec (B) ------------------------------------------------------------

@pytest.mark.parametrize("cambios", [
    {},
    {"veredicto": "no_evaluable"},
    {"veredicto": "incorrecto", "valor_corregido": {"placa": "ABC123"}},
    {"veredicto": "parcial", "valor_corregido": {"placa": "ABC12D"}},
    {"veredicto": "incorrecto", "valor_corregido": {"ilegible": True}},
    {"campo": "tipo_vehiculo", "veredicto": "incorrecto", "valor_corregido": {"tipo": "moto"}},
    {"campo": "tipo_vehiculo", "objetivo_tipo": "reporte", "objetivo_id": None, "objetivo_clave": "declarado"},
    {"campo": "tipo_vehiculo", "objetivo_tipo": "reporte", "objetivo_id": None, "objetivo_clave": "dispositivo",
     "veredicto": "incorrecto", "valor_corregido": {"tipo": "taxi"}},
    {"campo": "color", "veredicto": "incorrecto", "valor_corregido": {"color": "plateado"}},
    {"campo": "marca", "veredicto": "incorrecto", "valor_corregido": {"marca": "Citroën"}},
    {"campo": "marca", "veredicto": "incorrecto", "valor_corregido": {"marca": "Mercedes-Benz"}},
    {"campo": "vehiculo_objetivo", "veredicto": "incorrecto", "valor_corregido": {"vehiculo_id": UUID[2]}},
    {"campo": "vehiculo_objetivo", "veredicto": "incorrecto", "valor_corregido": {"ninguno": True}},
    {"campo": "infraccion", "objetivo_tipo": "clasificacion", "veredicto": "parcial",
     "valor_corregido": {"codigo": "C.24", "literal": "e"}},
    {"campo": "infraccion", "objetivo_tipo": "clasificacion", "veredicto": "incorrecto",
     "valor_corregido": {"codigo": "C.02", "literal": None}},
    {"campo": "hecho_visual", "objetivo_tipo": "hecho", "veredicto": "incorrecto",
     "valor_corregido": {"valor": "ausente"}},
    {"campo": "hecho_visual", "objetivo_tipo": "hecho", "veredicto": "incorrecto", "valor_corregido": {"valor": True}},
    {"campo": "hecho_visual", "objetivo_tipo": "hecho", "veredicto": "incorrecto", "valor_corregido": {"valor": 2}},
    {"campo": "hecho_visual", "objetivo_tipo": "hecho", "veredicto": "incorrecto",
     "valor_corregido": {"indeterminado": True}},
    {"campo": "evaluacion_autenticidad", "objetivo_tipo": "score", "veredicto": "incorrecto",
     "valor_corregido": {"autenticidad": "manipulada"}},
    {"campo": "senal", "objetivo_tipo": "senal", "objetivo_clave": "phash_dup", "objetivo_evidencia_id": UUID[3],
     "veredicto": "incorrecto"},
    {"campo": "contexto", "objetivo_tipo": "reporte", "objetivo_id": None, "objetivo_clave": "clima",
     "veredicto": "incorrecto"},
    {"campo": "otro", "objetivo_tipo": "reporte", "objetivo_id": None, "veredicto": "no_evaluable",
     "comentario": "La foto de la segunda evidencia está girada."},
    {"reemplaza_id": UUID[3], "comentario": "x" * 500},
])
def test_retro_solicitud_acepta_cada_combinacion_de_la_matriz(cambios):
    assert acepta(SOLICITUD, solicitud(**cambios)), cambios


@pytest.mark.parametrize("cambios", [
    # valor con correcto o no_evaluable; sin valor con incorrecto o parcial
    {"valor_corregido": {"placa": "ABC123"}},
    {"veredicto": "no_evaluable", "valor_corregido": {"ilegible": True}},
    {"veredicto": "incorrecto"},
    {"campo": "infraccion", "objetivo_tipo": "clasificacion", "veredicto": "parcial"},
    # forma del valor
    {"veredicto": "incorrecto", "valor_corregido": {"placa": "abc123"}},
    {"veredicto": "incorrecto", "valor_corregido": {"placa": "ABC-123"}},
    {"veredicto": "incorrecto", "valor_corregido": {"ilegible": False}},
    {"veredicto": "incorrecto", "valor_corregido": {"tipo": "moto"}},
    {"campo": "tipo_vehiculo", "veredicto": "incorrecto", "valor_corregido": {"tipo": "patineta"}},
    {"campo": "color", "veredicto": "incorrecto", "valor_corregido": {"color": "fucsia"}},
    {"campo": "marca", "veredicto": "incorrecto", "valor_corregido": {"marca": "<script>"}},
    {"campo": "marca", "veredicto": "incorrecto", "valor_corregido": {"marca": "x"}},
    {"campo": "infraccion", "objetivo_tipo": "clasificacion", "veredicto": "incorrecto",
     "valor_corregido": {"codigo": "D.02"}},
    {"campo": "infraccion", "objetivo_tipo": "clasificacion", "veredicto": "incorrecto",
     "valor_corregido": {"codigo": "C.2", "literal": None}},
    {"campo": "hecho_visual", "objetivo_tipo": "hecho", "veredicto": "incorrecto",
     "valor_corregido": {"valor": "x" * 201}},
    {"campo": "evaluacion_autenticidad", "objetivo_tipo": "score", "veredicto": "incorrecto",
     "valor_corregido": {"autenticidad": "falsa"}},
    # veredictos fuera del campo
    {"campo": "tipo_vehiculo", "veredicto": "parcial", "valor_corregido": {"tipo": "moto"}},
    {"campo": "vehiculo_objetivo", "veredicto": "no_evaluable"},
    {"campo": "otro", "objetivo_tipo": "reporte", "objetivo_id": None, "veredicto": "correcto",
     "comentario": "Comentario"},
    # senal y contexto no admiten valor
    {"campo": "senal", "objetivo_tipo": "senal", "objetivo_clave": "phash_dup", "objetivo_evidencia_id": UUID[3],
     "veredicto": "incorrecto", "valor_corregido": {"valor": 1}},
    {"campo": "contexto", "objetivo_tipo": "reporte", "objetivo_id": None, "objetivo_clave": "clima",
     "veredicto": "incorrecto", "valor_corregido": {"valor": "lluvia"}},
    # otro exige comentario
    {"campo": "otro", "objetivo_tipo": "reporte", "objetivo_id": None, "veredicto": "no_evaluable"},
    {"comentario": ""},
    {"comentario": "x" * 501},
    # forma del objetivo
    {"objetivo_tipo": "clasificacion"},
    {"objetivo_id": None},
    {"objetivo_clave": "declarado"},
    {"objetivo_evidencia_id": UUID[3]},
    {"campo": "tipo_vehiculo", "objetivo_tipo": "reporte", "objetivo_id": None, "objetivo_clave": "barrio"},
    {"campo": "tipo_vehiculo", "objetivo_tipo": "reporte", "objetivo_clave": "declarado"},
    {"campo": "senal", "objetivo_tipo": "senal", "objetivo_clave": "phash_dup", "veredicto": "incorrecto"},
    {"campo": "senal", "objetivo_tipo": "senal", "objetivo_clave": None, "objetivo_evidencia_id": UUID[3],
     "veredicto": "incorrecto"},
    {"campo": "contexto", "objetivo_tipo": "reporte", "objetivo_id": None, "objetivo_clave": "placa",
     "veredicto": "incorrecto"},
    {"campo": "otro", "objetivo_tipo": "reporte", "objetivo_id": None, "objetivo_clave": "via",
     "veredicto": "no_evaluable", "comentario": "Comentario"},
    # identificadores y versión
    {"reporte_id": "5E8D1C2B-7A6F-4E3D-9C1B-0A2F3E4D5C6B"},
    {"reemplaza_id": "no-es-uuid"},
    {"version": 2},
])
def test_retro_solicitud_rechaza_cada_combinacion_fuera_de_la_matriz(cambios):
    assert rechaza(SOLICITUD, solicitud(**cambios)), cambios


@pytest.mark.parametrize("columna", DEL_SERVIDOR)
def test_retro_solicitud_no_admite_lo_que_fija_el_servidor(columna):
    assert rechaza(SOLICITUD, {**solicitud(), columna: None})


@pytest.mark.parametrize("ausente", list(solicitud()))
def test_retro_solicitud_exige_cada_propiedad(ausente):
    datos = solicitud()
    del datos[ausente]
    assert rechaza(SOLICITUD, datos)


# --- lectura del expediente --------------------------------------------------------------------

def item(**cambios):
    return {**ejemplo(EXPEDIENTE)["items"][0], **cambios}


def lectura(*items):
    return {**ejemplo(EXPEDIENTE), "items": list(items)}


@pytest.mark.parametrize("cambios", [
    {"valor_sistema": {"valor": "ABC120"}},
    {"fuente": "vlm"},
    {"campo": "infraccion", "objetivo_tipo": "clasificacion", "fuente": "vlm", "valor_corregido": None,
     "veredicto": "correcto", "placa_distancia": 1, "placa_forma_valida": None},
    {"anonimizada": True},
    {"anonimizada": True, "comentario": None},
    {"placa_distancia": 7},
    {"autor_id": UUID[2]},
    {"es_propia": None},
])
def test_retro_lectura_rechaza_placa_del_sistema_y_restos_tras_anonimizar(cambios):
    assert rechaza(EXPEDIENTE, lectura(item(**cambios))), cambios


def test_retro_color_y_marca_son_lo_observado_por_el_vlm():
    color = item(campo="color", fuente="vlm", veredicto="incorrecto", valor_sistema={"color": "gris"},
                 valor_corregido={"color": "plateado"}, placa_distancia=None, placa_forma_valida=None)
    assert acepta(EXPEDIENTE, lectura(color))
    assert rechaza(EXPEDIENTE, lectura({**color, "fuente": "ocr"}))
    assert rechaza(METRICAS, metricas(fila("marca", "ocr")))


def test_retro_lectura_anonimizada_sin_placa_ni_comentario_y_vacia_son_validas():
    anonimizada = item(anonimizada=True, comentario=None, valor_corregido=None, placa_distancia=None)
    assert acepta(EXPEDIENTE, lectura(anonimizada))
    assert acepta(EXPEDIENTE, lectura(item(anonimizada=True, comentario=None, valor_corregido={"ilegible": True})))
    assert acepta(EXPEDIENTE, lectura())


def test_retro_ejemplo_de_lectura_coherente_con_la_solicitud():
    """Cada elemento del ejemplo es una solicitud válida más lo que agrega el servidor."""
    agregados = {"id", "fuente", "valor_sistema", "placa_distancia", "placa_forma_valida", "es_propia", "vigente",
                 "creado_en", "anonimizada"}
    for elemento in ejemplo(EXPEDIENTE)["items"]:
        pedido = {k: v for k, v in elemento.items() if k not in agregados}
        assert acepta(SOLICITUD, {"version": 1, "reporte_id": ejemplo(EXPEDIENTE)["reporte_id"], **pedido}), elemento


# --- métricas -------------------------------------------------------------------------------------

PARES = {"placa": {"ocr"}, "color": {"vlm"}, "marca": {"vlm"}, "tipo_vehiculo": {"analisis", "declarado", "dispositivo"},
         "vehiculo_objetivo": {"analisis"}, "infraccion": {"vlm", "motor_reglas", "neurocnt"},
         "hecho_visual": {"neurocnt_percepcion"}, "evaluacion_autenticidad": {"pixelguard"}, "senal": {"pixelguard"},
         "contexto": {"contexto"}, "otro": {"sistema"}}


def fila(campo, fuente, correctos=1, incorrectos=0, parciales=0, no_evaluables=0):
    return {"campo": campo, "fuente": fuente, "n": correctos + incorrectos + parciales + no_evaluables,
            "correctos": correctos, "incorrectos": incorrectos, "parciales": parciales, "no_evaluables": no_evaluables}


def metricas(*filas):
    return {**ejemplo(METRICAS), "por_campo": list(filas)}


def test_retro_metricas_aceptan_exactamente_los_pares_campo_fuente_de_la_spec():
    assert sum(len(f) for f in PARES.values()) == cargar(METRICAS)["properties"]["por_campo"]["maxItems"]
    for campo in CAMPOS:
        for fuente in FUENTES:
            datos = metricas(fila(campo, fuente, correctos=0 if campo == "otro" else 1,
                                  no_evaluables=1 if campo == "otro" else 0))
            assert acepta(METRICAS, datos) == (fuente in PARES[campo]), (campo, fuente)


@pytest.mark.parametrize("datos", [
    fila("tipo_vehiculo", "analisis", parciales=1),
    fila("vehiculo_objetivo", "analisis", no_evaluables=1),
    fila("otro", "sistema", correctos=1),
    {**fila("placa", "ocr"), "n": 0},
    {**fila("placa", "ocr"), "placa": "ABC123"},
])
def test_retro_metricas_rechazan_veredictos_imposibles_y_campos_ajenos(datos):
    assert rechaza(METRICAS, metricas(datos))


def test_retro_ejemplo_de_metricas_aritmeticamente_coherente():
    datos = ejemplo(METRICAS)
    for f in datos["por_campo"]:
        assert f["n"] == f["correctos"] + f["incorrectos"] + f["parciales"] + f["no_evaluables"]
    assert len({(f["campo"], f["fuente"]) for f in datos["por_campo"]}) == len(datos["por_campo"])
    universo, cobertura, descartados = datos["universo"], datos["cobertura"], datos["descartados"]
    assert universo["con_retroalimentacion"] <= universo["reportes"] and universo["con_decision"] <= universo["reportes"]
    assert cobertura["con_retroalimentacion"] <= cobertura["revisados"] == universo["con_decision"]
    assert all(c["reportes"] <= cobertura["revisados"] for c in cobertura["por_campo"])
    assert descartados["correctos"] + descartados["incorrectos"] + descartados["no_evaluables"] \
        <= descartados["con_retroalimentacion"] <= descartados["reportes"]
    assert all(a["coinciden"] <= a["pares"] for a in datos["acuerdo"])


def test_retro_modelo_pydantic_de_metricas_aplica_el_contrato():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    modulo = importlib.import_module("qtpillo_contratos.metricas_retroalimentacion_v1")
    from pydantic import ValidationError
    modelo = modulo.MetricasRetroalimentacionV1
    modelo.model_validate(ejemplo(METRICAS))
    malo = copy.deepcopy(ejemplo(METRICAS))
    malo["por_campo"][0]["fuente"] = "vlm"
    with pytest.raises(ValidationError):
        modelo.model_validate(malo)


def test_retro_tipos_publicados_en_ts_y_py():
    ts = (RAIZ / "scripts/generar_ts.mjs").read_text(encoding="utf-8")
    py = (RAIZ / "scripts/generar_py.py").read_text(encoding="utf-8")
    for nombre in NOMBRES:
        assert f'"{nombre}"' in ts and (RAIZ / "generated/ts" / f"{nombre}.ts").is_file(), nombre
        assert "[k: string]" not in (RAIZ / "generated/ts" / f"{nombre}.ts").read_text(encoding="utf-8"), nombre
    assert f"'{METRICAS}'" in py and f"'{SOLICITUD}'" not in py and f"'{EXPEDIENTE}'" not in py
