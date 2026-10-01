"""Contratos del evaluador NeuroCNT con casos de referencia (lote 135): la solicitud v3, el interruptor
neurocnt_casos_referencia.v1 y la concordancia por versión del prompt. La v3 es la v2 más el apartado opcional
casos_referencia (dato no confiable, sin ids) y coexiste con v1 y v2; todo es compatible con pg_jsonschema."""
import copy
import importlib
import json
import sys
from pathlib import Path

import pytest
from jsonschema import Draft7Validator, Draft202012Validator, FormatChecker

from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema

RAIZ = Path(__file__).parent
V2, V3 = "neurocnt_solicitud_evaluacion_normativa.v2", "neurocnt_solicitud_evaluacion_normativa.v3"
INTERRUPTOR, CONCORDANCIA = "neurocnt_casos_referencia.v1", "metricas_concordancia_evaluador.v1"
NOMBRES = (V3, INTERRUPTOR, CONCORDANCIA)
PROHIBIDOS = {"id", "reporte_id", "evidencia_id", "placa", "numero_expediente", "lat", "lon", "ubicacion",
              "coordenadas", "autor", "validador", "correo", "nombre", "comentario", "motivo"}


def cargar(nombre):
    return json.loads((SCHEMAS / f"{nombre}.json").read_text(encoding="utf-8"))


def expandido(nombre):
    documento = cargar(nombre)
    return expand(documento, documento)


def ejemplo(nombre, tipo="valido"):
    return json.loads((RAIZ / "examples" / f"{nombre}.{tipo}.json").read_text(encoding="utf-8"))["value"]


def validadores(nombre):
    return [Draft202012Validator(expandido(nombre), format_checker=FormatChecker()), Draft7Validator(expandido(nombre))]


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


@pytest.mark.parametrize("nombre", NOMBRES)
def test_neurocnt_v3_esquemas_validos_y_compatibles_con_pg_jsonschema(nombre):
    documento = cargar(nombre)
    Draft202012Validator.check_schema(documento)
    Draft7Validator.check_schema(expandido(nombre))
    assert documento["title"] == nombre and documento["$id"].endswith(f"/{nombre}.json")
    assert documento["additionalProperties"] is False
    assert not incompatibilidades_pg_jsonschema(expandido(nombre))
    for validador in validadores(nombre):
        validador.validate(ejemplo(nombre))
        assert len(list(validador.iter_errors(ejemplo(nombre, "invalido")))) >= 2


def test_neurocnt_v3_es_la_v2_mas_casos_referencia():
    v2, v3 = cargar(V2), cargar(V3)
    assert v3["properties"]["schema_version"] == {"const": V3}
    assert v3["required"] == v2["required"]
    assert set(v3["properties"]) - set(v2["properties"]) == {"casos_referencia"}
    for clave in v2["properties"]:
        if clave != "schema_version":
            assert v3["properties"][clave] == v2["properties"][clave], clave
    sin_casos = {k: v for k, v in ejemplo(V3).items() if k != "casos_referencia"}
    assert acepta(V3, sin_casos)
    assert rechaza(V2, ejemplo(V3)) and rechaza(V2, sin_casos)


def test_neurocnt_v3_casos_referencia_reutiliza_firma_y_resultado_de_casos_parecidos():
    casos = cargar(V3)["properties"]["casos_referencia"]
    assert casos["properties"]["firma"] == {"$ref": "casos_parecidos.v1.json#/$defs/firma"}
    assert casos["properties"]["resultados"]["items"] == {"$ref": "casos_parecidos.v1.json#/$defs/resultado"}
    assert casos["properties"]["procedencia"] == {"const": "equipo_validacion"}
    assert casos["properties"]["estatus"] == {"const": "referencia_no_evidencia"}
    assert casos["properties"]["resultados"]["maxItems"] == cargar(INTERRUPTOR)["properties"]["max_casos"]["maximum"]
    assert not set(propiedades(expandido(V3)["properties"]["casos_referencia"])) & PROHIBIDOS


def test_neurocnt_v3_ejemplo_coherente_con_casos_parecidos():
    casos = ejemplo(V3)["casos_referencia"]
    origen = ejemplo("casos_parecidos.v1")
    assert casos["casos"] == sum(r["n"] for r in casos["resultados"]) + casos["otros"]
    assert {k: casos[k] for k in ("nivel", "k", "casos", "firma")} == {k: origen[k] for k in ("nivel", "k", "casos", "firma")}


@pytest.mark.parametrize("cambios", [
    {"procedencia": "ciudadano_reportante"},
    {"estatus": "evidencia"},
    {"resultados": []},
    {"k": 4},
    {"casos": 4},
    {"nivel": 0},
    {"reporte_id": "5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"},
    {"firma": None},
])
def test_neurocnt_v3_casos_referencia_rechaza_formas_ajenas(cambios):
    datos = copy.deepcopy(ejemplo(V3))
    datos["casos_referencia"].update(cambios)
    assert rechaza(V3, datos), cambios


def test_neurocnt_v3_casos_referencia_rechaza_ids_en_un_resultado_y_mas_de_diez():
    datos = copy.deepcopy(ejemplo(V3))
    datos["casos_referencia"]["resultados"][0]["reporte_id"] = "5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b"
    assert rechaza(V3, datos)
    datos = copy.deepcopy(ejemplo(V3))
    datos["casos_referencia"]["resultados"] = datos["casos_referencia"]["resultados"][:1] * 11
    assert rechaza(V3, datos)


def test_neurocnt_v3_lo_valida_el_clasificador():
    sys.path.insert(0, str(RAIZ.parents[1] / "packages/clasificador/src"))
    contratos = importlib.import_module("qtpillo_clasificador.contratos")
    contratos.validar_solicitud_evaluacion(ejemplo(V3))


@pytest.mark.parametrize("valor", [
    {"schema_version": INTERRUPTOR, "habilitado": False, "max_casos": 1},
    {"schema_version": INTERRUPTOR, "habilitado": True, "max_casos": 10},
])
def test_neurocnt_interruptor_acepta_sus_extremos(valor):
    assert acepta(INTERRUPTOR, valor)


@pytest.mark.parametrize("valor", [
    {"habilitado": True, "max_casos": 3},
    {"schema_version": INTERRUPTOR, "habilitado": True, "max_casos": 11},
    {"schema_version": INTERRUPTOR, "habilitado": True},
    {"schema_version": INTERRUPTOR, "habilitado": True, "max_casos": 3, "k": 5},
    {"version": 1, "habilitado": True, "max_casos": 3},
])
def test_neurocnt_interruptor_rechaza_formas_ajenas(valor):
    assert rechaza(INTERRUPTOR, valor)


def test_concordancia_sin_datos_personales_y_ejemplo_coherente():
    assert not set(propiedades(cargar(CONCORDANCIA))) & (PROHIBIDOS | {"codigo", "codigos"})
    datos = ejemplo(CONCORDANCIA)
    assert sum(f["n"] for f in datos["por_prompt"]) == datos["universo"]["con_evaluacion"] <= datos["universo"]["aprobados"]
    for fila in datos["por_prompt"]:
        assert fila["coincide"] <= fila["en_candidatas"] <= fila["n"] - fila["sin_candidatas"]
    assert len({f["prompt_version"] for f in datos["por_prompt"]}) == len(datos["por_prompt"])


def test_neurocnt_interruptor_y_concordancia_publicados():
    sys.path.insert(0, str(RAIZ / "generated/py"))
    from pydantic import ValidationError
    interruptor = importlib.import_module("qtpillo_contratos.neurocnt_casos_referencia_v1").NeurocntCasosReferenciaV1
    concordancia = importlib.import_module(
        "qtpillo_contratos.metricas_concordancia_evaluador_v1").MetricasConcordanciaEvaluadorV1
    interruptor.model_validate(ejemplo(INTERRUPTOR))
    concordancia.model_validate(ejemplo(CONCORDANCIA))
    with pytest.raises(ValidationError):
        interruptor.model_validate({**ejemplo(INTERRUPTOR), "max_casos": 0})
    ts = (RAIZ / "scripts/generar_ts.mjs").read_text(encoding="utf-8")
    py = (RAIZ / "scripts/generar_py.py").read_text(encoding="utf-8")
    for nombre in (INTERRUPTOR, CONCORDANCIA):
        assert f'"{nombre}"' in ts and f"'{nombre}'" in py, nombre
    # La solicitud v3 referencia otros archivos: se valida con el registro del clasificador, no con Pydantic.
    assert f"'{V3}'" not in py
