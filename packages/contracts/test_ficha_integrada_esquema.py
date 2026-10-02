"""ficha_integrada.v1: ficha RUNT y SIMIT del vehículo objetivo para el personal (DA-96).

Esquema cerrado, ejemplos y las dos reglas cruzadas: sin placa no hay fuentes ni secciones, y una ficha
simulada declara cada fuente en modo simulado (una real, en modo real).
"""

from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

RAIZ = Path(__file__).resolve().parent
NOMBRE = "ficha_integrada.v1"
ESQUEMA = json.loads((RAIZ / "schemas" / f"{NOMBRE}.json").read_text(encoding="utf-8"))
VALIDO = json.loads((RAIZ / "examples" / f"{NOMBRE}.valido.json").read_text(encoding="utf-8"))["value"]
INVALIDO = json.loads((RAIZ / "examples" / f"{NOMBRE}.invalido.json").read_text(encoding="utf-8"))["value"]
VALIDADOR = Draft202012Validator(ESQUEMA, format_checker=FormatChecker())


def _errores(documento: dict) -> list[str]:
    return [e.message for e in VALIDADOR.iter_errors(documento)]


def _objetos_cerrados(nodo: object) -> list[str]:
    abiertos: list[str] = []
    if isinstance(nodo, dict):
        if nodo.get("type") == "object" and nodo.get("additionalProperties") is not False:
            abiertos.append(nodo.get("title", "objeto sin título"))
        for hijo in nodo.values():
            abiertos += _objetos_cerrados(hijo)
    elif isinstance(nodo, list):
        for hijo in nodo:
            abiertos += _objetos_cerrados(hijo)
    return abiertos


def test_ficha_integrada_esquema_cerrado():
    Draft202012Validator.check_schema(ESQUEMA)
    assert _objetos_cerrados(ESQUEMA) == []


def test_ficha_integrada_ejemplos():
    assert _errores(VALIDO) == []
    assert _errores(INVALIDO) != []


def test_ficha_integrada_sin_placa_no_consulta_fuentes():
    sin_placa = {**copy.deepcopy(VALIDO), "estado": "sin_placa", "placa": None, "fuentes": [],
                 "vehiculo": None, "propietario": None, "licencia": None, "simit": None}
    assert _errores(sin_placa) == []
    for campo, valor in (("fuentes", VALIDO["fuentes"]), ("vehiculo", VALIDO["vehiculo"]),
                         ("propietario", VALIDO["propietario"]), ("simit", VALIDO["simit"]), ("placa", "INS297")):
        assert _errores({**sin_placa, campo: valor}) != [], campo


def test_ficha_integrada_consultada_exige_placa_y_fuentes():
    assert _errores({**copy.deepcopy(VALIDO), "placa": None}) != []
    assert _errores({**copy.deepcopy(VALIDO), "fuentes": []}) != []


@pytest.mark.parametrize("simulado, modo, valido", [(True, "simulado", True), (True, "real", False),
                                                     (False, "real", True), (False, "simulado", False)])
def test_ficha_integrada_modo_de_las_fuentes(simulado: bool, modo: str, valido: bool):
    documento = copy.deepcopy(VALIDO)
    documento["simulado"] = simulado
    for fuente in documento["fuentes"]:
        fuente["modo"] = modo
    assert (_errores(documento) == []) is valido


def test_ficha_integrada_rechaza_codigos_y_placas_fuera_de_formato():
    documento = copy.deepcopy(VALIDO)
    documento["simit"]["comparendos"][0]["codigo"] = "C02"
    assert _errores(documento) != []
    assert _errores({**copy.deepcopy(VALIDO), "placa": "INS-297"}) != []
