"""AS-R09 — ocultación de datos personales del asistente con la tabla compartida con la web (`fixtures/privacidad_casos.json`)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from qtpillo_dominio.asistente.privacidad import ocultar_datos_personales, ocultar_en_valor

CASOS = json.loads((Path(__file__).parent / "fixtures" / "privacidad_casos.json").read_text(encoding="utf-8"))["casos"]


@pytest.mark.parametrize("caso", CASOS, ids=lambda c: c["entrada"][:40])
def test_tabla_compartida_con_la_web(caso: dict) -> None:
    salida, conteos = ocultar_datos_personales(caso["entrada"])
    assert salida == caso["salida"]
    assert {tipo: n for tipo, n in conteos.items() if n} == caso["conteos"]


def test_es_idempotente_sobre_su_propia_salida() -> None:
    for caso in CASOS:
        assert ocultar_datos_personales(caso["salida"])[0] == caso["salida"]


def test_oculta_textos_y_claves_de_un_resultado_de_herramienta_sin_tocar_numeros() -> None:
    conteos: dict[str, int] = {}
    resultado = ocultar_en_valor(
        {"ciudad": "Medellín", "nota": "placa ABC123", "digitos": [6, 9], "valor": 1423500, "ok": True,
         "detalle": [{"contacto": "x@example.com"}], "ABC123": "clave con placa"},
        conteos,
    )
    assert resultado == {"ciudad": "Medellín", "nota": "placa [PLACA]", "digitos": [6, 9], "valor": 1423500, "ok": True,
                         "detalle": [{"contacto": "[correo]"}], "[PLACA]": "clave con placa"}
    assert conteos == {"placa": 2, "correo": 1, "telefono": 0, "documento": 0}


def test_no_deja_caracteres_de_control_de_la_reserva() -> None:
    salida, _ = ocultar_datos_personales("a\u0000b QTP-2026-000001 [PLACA_2]")
    assert "\u0000" not in salida and salida == "ab QTP-2026-000001 [PLACA_2]"
