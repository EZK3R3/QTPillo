"""Contratos del dataset de entrenamiento y de la exclusión de las fotos (DA-92, DA-94; RD-03, RD-06): el caso por
nivel, el manifiesto de la corrida, la preferencia del autor y el campo opcional de ingesta_reporte.v1. Ningún nivel
admite el original, coordenadas, relato, comentarios, motivos, rutas ni ids reales; el reducido tampoco fotos ni placa."""
import copy
import importlib
import json
import sys
from pathlib import Path

import pytest
from jsonschema import Draft7Validator, Draft202012Validator, FormatChecker

from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema

RAIZ = Path(__file__).parent
CASO, MANIFIESTO, PREFERENCIA, INGESTA = ("caso_entrenamiento.v1", "manifiesto_entrenamiento.v1",
                                          "preferencia_entrenamiento.v1", "ingesta_reporte.v1")
NUEVOS = (CASO, MANIFIESTO, PREFERENCIA)
# Nombres de propiedad que ningún nivel del caso admite (identificadores reales, ubicación precisa, texto libre del
# ciudadano o del personal, ubicaciones de Storage y datos de contacto).
PROHIBIDOS = {"id", "reporte_id", "evidencia_id", "autor_id", "usuario_id", "validador_id", "decision_id",
              "analisis_id", "vehiculo_id", "clasificacion_id", "retroalimentacion_id", "numero_expediente",
              "latitud", "longitud", "lat", "lon", "coordenadas", "ubicacion", "direccion", "direccion_aproximada",
              "relato", "descripcion", "descripcion_ciudadano", "comentario", "comentarios", "motivo",
              "ruta_storage", "bucket", "url", "original", "hash_cliente", "correo", "email", "telefono",
              "documento", "ip", "hora_local", "capturado_en", "recibido_en", "fingerprint_dispositivo"}
SEUDONIMO = "3f9a2c1e8b7d6a5f4e3d2c1b0a9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f"


def cargar(nombre):
    return json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))


def expandido(nombre):
    documento = cargar(nombre)
    return expand(documento, documento)


def ejemplo(nombre, tipo="valido"):
    return json.loads((RAIZ / "examples" / f"{nombre}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def validadores(nombre):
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


def reducido(**cambios):
    caso = {k: v for k, v in copy.deepcopy(ejemplo(CASO)).items() if k not in ("fotos", "placa")}
    caso["nivel"] = "reducido"
    caso["aviso_version"] = "2026-09-v3"
    caso["retroalimentacion"] = [r for r in caso["retroalimentacion"] if r["campo"] != "placa"]
    for vehiculo in caso["vehiculos"]:
        vehiculo["marca"] = None
    return {**caso, **cambios}


# --- forma general -------------------------------------------------------------------------------

@pytest.mark.parametrize("nombre", (*NUEVOS, INGESTA))
def test_entrenamiento_esquemas_validos_y_compatibles_con_pg_jsonschema(nombre):
    documento = cargar(nombre)
    Draft202012Validator.check_schema(documento)
    Draft7Validator.check_schema(expandido(nombre))
    assert documento["title"] == nombre and documento["$id"].endswith(f"/{nombre}.json")
    assert documento["additionalProperties"] is False
    assert not incompatibilidades_pg_jsonschema(expandido(nombre))
    for validador in validadores(nombre):
        validador.validate(ejemplo(nombre))
        assert len(list(validador.iter_errors(ejemplo(nombre, "invalido")))) >= 2


def test_entrenamiento_versiones_constantes():
    assert cargar(CASO)["properties"]["schema_version"] == {"const": CASO}
    assert cargar(MANIFIESTO)["properties"]["schema_version"] == {"const": MANIFIESTO}
    assert cargar(MANIFIESTO)["properties"]["contrato_caso"] == {"const": CASO}
    assert cargar(PREFERENCIA)["properties"]["version"] == {"type": "integer", "const": 1}


@pytest.mark.parametrize("nombre", NUEVOS)
def test_entrenamiento_sin_propiedades_prohibidas(nombre):
    assert not set(propiedades(cargar(nombre))) & (PROHIBIDOS - ({"reporte_id"} if nombre == PREFERENCIA else set()))


# --- caso por nivel --------------------------------------------------------------------------------

def test_caso_reducido_valido_sin_fotos_ni_placa():
    assert acepta(CASO, reducido())
    assert acepta(CASO, reducido(retroalimentacion=[{"campo": "placa", "fuente": "ocr", "clave": None,
                                                     "veredicto": "incorrecto", "valor_corregido": {"ilegible": True}}]))
    assert acepta(CASO, reducido(decision=None, retroalimentacion=[]))


@pytest.mark.parametrize("cambios", [
    {"fotos": ejemplo(CASO)["fotos"]},
    {"fotos": []},
    {"placa": ejemplo(CASO)["placa"]},
    {"placa": {"ocr": None, "ocr_confianza": None, "ocr_legible": None, "corregida": None}},
    {"retroalimentacion": [{"campo": "placa", "fuente": "ocr", "clave": None, "veredicto": "incorrecto",
                            "valor_corregido": {"placa": "ABC12D"}}]},
])
def test_caso_reducido_rechaza_fotos_placa_y_placa_corregida(cambios):
    assert rechaza(CASO, reducido(**cambios)), cambios


def test_caso_reducido_sin_marca_ni_marca_corregida():
    caso = reducido()
    caso["vehiculos"][1]["marca"] = "Renault"
    assert rechaza(CASO, caso)
    caso = reducido(retroalimentacion=[{"campo": "marca", "fuente": "vlm", "clave": None, "veredicto": "incorrecto",
                                        "valor_corregido": {"marca": "Renault"}}])
    assert rechaza(CASO, caso)
    assert acepta(CASO, reducido(retroalimentacion=[{"campo": "marca", "fuente": "vlm", "clave": None,
                                                     "veredicto": "incorrecto", "valor_corregido": None}]))


@pytest.mark.parametrize("valor", ["true", 1, None, 0, "false"])
def test_ingesta_excluir_fotos_estricto_en_el_modelo(valor):
    sys.path.insert(0, str(RAIZ / "generated/py"))
    from pydantic import ValidationError
    modelo = importlib.import_module("qtpillo_contratos.ingesta_reporte_v1").IngestaReporteV1
    with pytest.raises(ValidationError):
        modelo.model_validate({**ejemplo(INGESTA), "excluir_fotos_entrenamiento": valor})
    with pytest.raises(ValidationError):
        modelo.model_validate_json(json.dumps({**ejemplo(INGESTA), "excluir_fotos_entrenamiento": valor}))


@pytest.mark.parametrize("ausente", ["fotos", "placa"])
def test_caso_completo_exige_fotos_y_placa(ausente):
    caso = copy.deepcopy(ejemplo(CASO))
    del caso[ausente]
    assert rechaza(CASO, caso)


@pytest.mark.parametrize("ruta,valor", [
    (("territorio", "lat"), 6.2442),
    (("territorio", "direccion"), "Calle 50 # 40-20"),
    (("reporte", "descripcion"), "Relato del ciudadano"),
    (("decision", "motivo"), "Motivo del validador"),
    (("salidas", "clasificaciones", 0, "clasificacion_id"), "1c7a9f2b-4d3e-4f6a-9b0c-2d3e4f5a6b7c"),
    (("vehiculos", 0, "vehiculo_id"), "0b6f8e1a-3c2d-4e5f-8a9b-1c2d3e4f5a6b"),
    (("fotos", 0, "ruta_storage"), "evidencias-derivadas/x.jpg"),
    (("retroalimentacion", 0, "comentario"), "Comentario del equipo"),
    (("contexto", "hora_local"), "07:31"),
    (("seudonimo",), "5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"),
    (("fotos", 0, "clave"), "imagenes/v1/" + "a" * 64 + ".jpg"),
    (("fotos", 0, "clave"), "evidencias-originales/" + SEUDONIMO + "/1.jpg"),
    (("vehiculos", 0, "bbox"), [0.1, 0.2, 0.3]),
    (("placa", "ocr"), "abc-120"),
    (("aviso_version",), "v4"),
    (("salidas", "score", "score"), 101),
])
def test_caso_completo_rechaza_datos_personales_y_formas_ajenas(ruta, valor):
    caso = copy.deepcopy(ejemplo(CASO))
    destino = caso
    for paso in ruta[:-1]:
        destino = destino[paso]
    destino[ruta[-1]] = valor
    assert rechaza(CASO, caso), ruta


@pytest.mark.parametrize("ruta", [("vehiculos", 0), (), ("salidas",), ("reporte",), ("placa",)])
@pytest.mark.parametrize("clave", ["runt_snapshot", "comparacion_vehiculo", "color_registral", "marca_registral"])
def test_caso_sin_datos_registrales(ruta, clave):
    """color y marca son los observados por el VLM; nada de la ficha del RUNT ni de la comparación cabe en el caso."""
    caso = copy.deepcopy(ejemplo(CASO))
    destino = caso
    for paso in ruta:
        destino = destino[paso]
    destino[clave] = {"clase": "AUTOMOVIL"}
    assert rechaza(CASO, caso), (ruta, clave)


def test_caso_valor_corregido_del_vehiculo_por_posicion_nunca_por_id():
    caso = copy.deepcopy(ejemplo(CASO))
    caso["retroalimentacion"] = [{"campo": "vehiculo_objetivo", "fuente": "analisis", "clave": None,
                                  "veredicto": "incorrecto", "valor_corregido": {"vehiculo_posicion": 2}}]
    assert acepta(CASO, caso)
    caso["retroalimentacion"][0]["valor_corregido"] = {"vehiculo_id": "0b6f8e1a-3c2d-4e5f-8a9b-1c2d3e4f5a6b"}
    assert rechaza(CASO, caso)


def test_caso_ejemplo_coherente():
    caso = ejemplo(CASO)
    assert {f["orden"] for f in caso["fotos"]} >= {v["evidencia_orden"] for v in caso["vehiculos"]}
    assert all(f["clave"] == f"fotos/v1/{caso['seudonimo']}/{f['orden']}.jpg" for f in caso["fotos"])
    assert sum(v["es_objetivo"] for v in caso["vehiculos"]) <= 1
    assert sorted(v["posicion"] for v in caso["vehiculos"]) == list(range(1, len(caso["vehiculos"]) + 1))


# --- manifiesto ------------------------------------------------------------------------------------

@pytest.mark.parametrize("item", [
    {"clave": f"casos/v1/{SEUDONIMO}.json", "sha256": SEUDONIMO, "nivel": "reducido", "fotos": 1},
    {"clave": f"casos/v1/{SEUDONIMO}.json", "sha256": SEUDONIMO, "nivel": "completo", "fotos": 0},
    {"clave": f"casos/{SEUDONIMO}.json", "sha256": SEUDONIMO, "nivel": "completo", "fotos": 1},
])
def test_manifiesto_rechaza_fotos_incoherentes_y_claves_ajenas(item):
    manifiesto = {**ejemplo(MANIFIESTO), "casos": [item]}
    assert rechaza(MANIFIESTO, manifiesto)


def test_manifiesto_ejemplo_ordenado_y_coherente_con_sus_totales():
    manifiesto = ejemplo(MANIFIESTO)
    claves = [c["clave"] for c in manifiesto["casos"]]
    assert claves == sorted(claves) and len(set(claves)) == len(claves)
    assert manifiesto["totales"]["fotos_subidas"] == sum(c["fotos"] for c in manifiesto["casos"])


# --- preferencia del autor ------------------------------------------------------------------------------

@pytest.mark.parametrize("valor,valido", [
    ({"fotos_excluidas": False, "excluidas_en": None, "via": None, "fotos_en_entrenamiento": True,
      "retiro_fotos": "no_aplica"}, True),
    ({"fotos_excluidas": False, "excluidas_en": None, "via": None, "fotos_en_entrenamiento": False,
      "retiro_fotos": "no_aplica"}, True),
    ({"fotos_excluidas": True, "excluidas_en": "2026-10-02T15:20:00Z", "via": "captura",
      "fotos_en_entrenamiento": False, "retiro_fotos": "no_aplica"}, True),
    ({"fotos_excluidas": True, "excluidas_en": "2026-10-02T15:20:00Z", "via": "mis_reportes",
      "fotos_en_entrenamiento": False, "retiro_fotos": "completado"}, True),
    ({"fotos_excluidas": True, "excluidas_en": None, "via": "captura", "fotos_en_entrenamiento": False,
      "retiro_fotos": "no_aplica"}, False),
    ({"fotos_excluidas": True, "excluidas_en": "2026-10-02T15:20:00Z", "via": "captura",
      "fotos_en_entrenamiento": True, "retiro_fotos": "no_aplica"}, False),
    ({"fotos_excluidas": False, "excluidas_en": None, "via": "captura", "fotos_en_entrenamiento": True,
      "retiro_fotos": "no_aplica"}, False),
    ({"fotos_excluidas": False, "excluidas_en": None, "via": None, "fotos_en_entrenamiento": True,
      "retiro_fotos": "pendiente"}, False),
])
def test_preferencia_coherente_con_la_exclusion(valor, valido):
    datos = {**ejemplo(PREFERENCIA), **valor}
    assert (acepta if valido else rechaza)(PREFERENCIA, datos), valor


# --- ingesta: campo opcional y compatible ----------------------------------------------------------

def test_ingesta_excluir_fotos_es_opcional_booleano_y_compatible():
    documento = cargar(INGESTA)
    assert documento["properties"]["excluir_fotos_entrenamiento"]["type"] == "boolean"
    assert "excluir_fotos_entrenamiento" not in documento["required"]
    base = ejemplo(INGESTA)
    assert "excluir_fotos_entrenamiento" not in base and acepta(INGESTA, base)
    for valor in (True, False):
        assert acepta(INGESTA, {**base, "excluir_fotos_entrenamiento": valor})
    for valor in ("true", 1, None):
        assert rechaza(INGESTA, {**base, "excluir_fotos_entrenamiento": valor}), valor


def test_ingesta_modelo_pydantic_y_tipo_ts_llevan_la_exclusion():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    from pydantic import ValidationError
    modelo = importlib.import_module("qtpillo_contratos.ingesta_reporte_v1").IngestaReporteV1
    assert modelo.model_validate(ejemplo(INGESTA)).excluir_fotos_entrenamiento is None
    assert modelo.model_validate({**ejemplo(INGESTA), "excluir_fotos_entrenamiento": True}).excluir_fotos_entrenamiento
    with pytest.raises(ValidationError):
        modelo.model_validate({**ejemplo(INGESTA), "excluir_fotos_entrenamiento": "si"})
    ts = (RAIZ / "generated/ts/ingesta_reporte.v1.ts").read_text(encoding="utf-8")
    assert "excluir_fotos_entrenamiento?: boolean;" in ts


def test_entrenamiento_contratos_publicados():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    import qtpillo_contratos
    from pydantic import ValidationError
    qtpillo_contratos.CasoEntrenamientoV1.model_validate(ejemplo(CASO))
    qtpillo_contratos.CasoEntrenamientoV1.model_validate(reducido())
    qtpillo_contratos.ManifiestoEntrenamientoV1.model_validate(ejemplo(MANIFIESTO))
    with pytest.raises(ValidationError):
        qtpillo_contratos.CasoEntrenamientoV1.model_validate(reducido(fotos=ejemplo(CASO)["fotos"]))
    ts = (RAIZ / "scripts/generar_ts.mjs").read_text(encoding="utf-8")
    py = (RAIZ / "scripts/generar_py.py").read_text(encoding="utf-8")
    assert f"'{CASO}'" in py and f"'{MANIFIESTO}'" in py and f'"{PREFERENCIA}"' in ts
    assert "[k: string]" not in (RAIZ / "generated/ts" / f"{PREFERENCIA}.ts").read_text(encoding="utf-8")
