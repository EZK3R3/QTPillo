"""casos_parecidos.v1: salida de public.casos_parecidos (lote 142) para el expediente y para el evaluador NeuroCNT.
Cerrado, sin datos personales, compatible con pg_jsonschema (draft-7); la supresión no deja cifras, cada nivel recorta la
firma y cada resultado publicado tiene al menos k casos."""
import copy
import importlib
import json
import sys
from pathlib import Path

import pytest
from jsonschema import Draft7Validator, Draft202012Validator, FormatChecker

from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema

RAIZ = Path(__file__).parent
NOMBRE = "casos_parecidos.v1"
PROHIBIDOS = {"id", "reporte_id", "evidencia_id", "placa", "numero_expediente", "fecha", "recibido_en", "creado_en",
              "lat", "lon", "ubicacion", "coordenadas", "texto", "motivo", "relato", "descripcion", "comentario",
              "autor", "validador", "nombre", "correo"}


def documento():
    return json.loads((SCHEMAS / f"{NOMBRE}.json").read_text(encoding="utf-8"))


def ejemplo(tipo="valido"):
    return json.loads((RAIZ / "examples" / f"{NOMBRE}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def validadores():
    doc = documento()
    return [Draft202012Validator(doc, format_checker=FormatChecker()), Draft7Validator(expand(doc, doc))]


def acepta(valor):
    return all(v.is_valid(valor) for v in validadores())


def rechaza(valor):
    return all(not v.is_valid(valor) for v in validadores())


def propiedades(nodo):
    if isinstance(nodo, dict):
        propias = list(nodo["properties"]) if isinstance(nodo.get("properties"), dict) else []
        return propias + [p for valor in nodo.values() for p in propiedades(valor)]
    if isinstance(nodo, list):
        return [p for valor in nodo for p in propiedades(valor)]
    return []


def suprimida(motivo="casos_insuficientes"):
    return {**ejemplo(), "suprimido": True, "motivo_supresion": motivo, "nivel": None, "firma": None, "casos": None,
            "resultados": [], "otros": 0}


def test_casos_parecidos_esquema_cerrado_y_compatible_con_pg_jsonschema():
    doc = documento()
    Draft202012Validator.check_schema(doc)
    assert doc["title"] == NOMBRE and doc["$id"].endswith(f"/{NOMBRE}.json")
    assert doc["properties"]["version"] == {"type": "integer", "const": 1}
    assert not incompatibilidades_pg_jsonschema(expand(doc, doc))
    assert not set(propiedades(doc)) & PROHIBIDOS


def test_casos_parecidos_ejemplos_y_coherencia_del_valido():
    for validador in validadores():
        validador.validate(ejemplo())
        assert len(list(validador.iter_errors(ejemplo("invalido")))) >= 2
    datos = ejemplo()
    assert datos["casos"] == sum(r["n"] for r in datos["resultados"]) + datos["otros"]
    assert all(r["n"] >= datos["k"] for r in datos["resultados"]) and datos["casos"] >= datos["k"]
    assert [r["n"] for r in datos["resultados"]] == sorted((r["n"] for r in datos["resultados"]), reverse=True)


@pytest.mark.parametrize("motivo", ["sin_propuesta", "casos_insuficientes"])
def test_casos_parecidos_suprimida_sin_cifras(motivo):
    assert acepta(suprimida(motivo))


@pytest.mark.parametrize("cambios", [
    {"motivo_supresion": None},
    {"nivel": 1},
    {"casos": 5},
    {"otros": 1},
    {"firma": ejemplo()["firma"]},
    {"resultados": ejemplo()["resultados"]},
])
def test_casos_parecidos_suprimida_rechaza_cualquier_cifra(cambios):
    assert rechaza({**suprimida(), **cambios}), cambios


@pytest.mark.parametrize("cambios", [
    {"motivo_supresion": "casos_insuficientes"},
    {"nivel": None},
    {"firma": None},
    {"casos": None},
    {"casos": 4},
    {"k": 4},
    {"nivel": 4},
])
def test_casos_parecidos_publicada_exige_nivel_firma_y_casos(cambios):
    assert rechaza({**ejemplo(), **cambios}), cambios


def test_casos_parecidos_cada_nivel_recorta_la_firma():
    nivel2 = {**ejemplo(), "nivel": 2, "firma": {**ejemplo()["firma"], "fuente": None, "hechos": []}}
    nivel3 = {**ejemplo(), "nivel": 3, "firma": {"codigo": "C.24", "literal": None, "fuente": None,
                                                 "tipo_vehiculo": None, "hechos": []}}
    assert acepta(nivel2) and acepta(nivel3)
    assert rechaza({**ejemplo(), "nivel": 2})
    assert rechaza({**nivel3, "firma": {**nivel3["firma"], "tipo_vehiculo": "moto"}})
    assert rechaza({**nivel3, "firma": {**nivel3["firma"], "literal": "e"}})


@pytest.mark.parametrize("resultado", [
    {"accion": "aprobar", "codigo": None, "literal": None, "categoria_motivo": None, "n": 5},
    {"accion": "aprobar", "codigo": "C.02", "literal": None, "categoria_motivo": "otro", "n": 5},
    {"accion": "rechazar", "codigo": "C.02", "literal": None, "categoria_motivo": "otro", "n": 5},
    {"accion": "rechazar", "codigo": None, "literal": None, "categoria_motivo": None, "n": 5},
    {"accion": "devolver", "codigo": None, "literal": None, "categoria_motivo": "otro", "n": 5},
    {"accion": "aprobar", "codigo": "C.02", "literal": None, "categoria_motivo": None, "n": 4},
    {"accion": "aprobar", "codigo": "D.02", "literal": None, "categoria_motivo": None, "n": 5, "x": 1},
])
def test_casos_parecidos_resultado_coherente_con_la_accion(resultado):
    assert rechaza({**ejemplo(), "resultados": [resultado]}), resultado


@pytest.mark.parametrize("hecho", [
    {"clave": "Conductor.Casco", "valor": "ausente"},
    {"clave": "conductor.casco", "valor": "Ausente con casco roto"},
    {"clave": "conductor.casco", "valor": None},
    {"clave": "conductor.casco", "valor": "ausente", "confianza": 0.9},
])
def test_casos_parecidos_hechos_solo_de_catalogo(hecho):
    firma = copy.deepcopy(ejemplo()["firma"])
    firma["hechos"] = [hecho]
    assert rechaza({**ejemplo(), "firma": firma}), hecho


def test_casos_parecidos_modelo_pydantic_y_tipo_ts_publicados():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    from pydantic import ValidationError
    modelo = importlib.import_module("qtpillo_contratos.casos_parecidos_v1").CasosParecidosV1
    modelo.model_validate(ejemplo())
    modelo.model_validate(suprimida())
    with pytest.raises(ValidationError):
        modelo.model_validate({**suprimida(), "casos": 9})
    ts = (RAIZ / "scripts/generar_ts.mjs").read_text(encoding="utf-8")
    assert f'"{NOMBRE}"' in ts and "[k: string]" not in (RAIZ / "generated/ts" / f"{NOMBRE}.ts").read_text(encoding="utf-8")
