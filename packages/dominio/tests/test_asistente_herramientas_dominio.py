"""AS-R07 / DD-05 — catálogo de herramientas: oferta por audiencia y superficie, validación estricta y tamaño del resultado."""

from __future__ import annotations

import json
from datetime import date
from pathlib import Path

import pytest

from qtpillo_dominio.asistente.herramientas import (
    CATALOGO,
    MAX_BYTES_RESULTADO,
    herramientas_ofrecidas,
    tamano_resultado,
    validar_argumentos,
)

TODAS = [h.nombre for h in CATALOGO]
ESQUEMA_CONSULTA = Path(__file__).resolve().parents[3] / "packages/contracts/schemas/asistente_consulta.v1.json"


def test_el_catalogo_es_el_enum_del_contrato() -> None:
    enum = json.loads(ESQUEMA_CONSULTA.read_text(encoding="utf-8"))["$defs"]["nombre_herramienta"]["enum"]
    assert TODAS == enum


@pytest.mark.parametrize(
    "superficie,esperadas",
    [
        ("portal", TODAS),
        ("todo", TODAS),
        ("backoffice", ["verificar_expediente"]),
    ],
)
def test_oferta_por_superficie_para_las_dos_audiencias(superficie: str, esperadas: list[str]) -> None:
    for audiencia in ("publico", "personal"):
        assert [h.nombre for h in herramientas_ofrecidas(TODAS, audiencia=audiencia, superficie=superficie)] == esperadas


def test_solo_se_ofrece_lo_que_la_web_declara() -> None:
    assert [h.nombre for h in herramientas_ofrecidas(["verificar_expediente"], audiencia="publico", superficie="portal")] == [
        "verificar_expediente"
    ]
    assert herramientas_ofrecidas([], audiencia="publico", superficie="portal") == ()


@pytest.mark.parametrize(
    "nombre,argumentos,esperado",
    [
        ("consultar_infracciones", "{}", {}),
        ("consultar_infracciones", '{"codigo": "C.24"}', {"codigo": "C.24"}),
        ("consultar_pico_y_placa", '{"ciudad": " Medellín ", "placa": "[PLACA_1]", "tipo_vehiculo": "carro"}',
         {"ciudad": "Medellín", "placa": "[PLACA_1]", "tipo_vehiculo": "carro"}),
        ("consultar_pico_y_placa", {"ciudad": "Bogotá", "digito": "7", "fecha": "2026-09-28", "hora": "07:30", "placa": None},
         {"ciudad": "Bogotá", "digito": 7, "fecha": "2026-09-28", "hora": "07:30"}),
        ("verificar_expediente", '{"numero": "QTP-2026-000123"}', {"numero": "QTP-2026-000123"}),
        ("consultar_cifras_publicas", "", {}),
    ],
)
def test_argumentos_validos_se_normalizan(nombre: str, argumentos: object, esperado: dict) -> None:
    assert validar_argumentos(nombre, argumentos, CATALOGO) == esperado


@pytest.mark.parametrize(
    "nombre,argumentos",
    [
        ("consultar_infracciones", '{"codigo": "D.02 o cualquier otro"}'),
        ("consultar_infracciones", '{"codigo": "C.24", "extra": 1}'),
        ("consultar_pico_y_placa", "{}"),
        ("consultar_pico_y_placa", '{"ciudad": "Medellín", "placa": "ABC123"}'),
        ("consultar_pico_y_placa", '{"ciudad": "ABC123"}'),
        ("consultar_pico_y_placa", '{"ciudad": "Cali", "digito": 10}'),
        ("consultar_pico_y_placa", '{"ciudad": "Cali", "digito": true}'),
        ("consultar_pico_y_placa", '{"ciudad": "Cali", "fecha": "2026-02-30"}'),
        ("consultar_pico_y_placa", '{"ciudad": "Cali", "hora": "25:00"}'),
        ("verificar_expediente", '{"numero": "QTP-26-1"}'),
        ("verificar_expediente", "no es json"),
        ("verificar_expediente", "[1, 2]"),
        ("consultar_cifras_publicas", '{"todo": true}'),
        ("borrar_reportes", "{}"),
    ],
)
def test_argumentos_invalidos_o_herramienta_ajena_descartan_la_llamada(nombre: str, argumentos: str) -> None:
    assert validar_argumentos(nombre, argumentos, CATALOGO) is None


def test_una_herramienta_no_ofrecida_se_descarta_aunque_sus_argumentos_sean_validos() -> None:
    ofrecidas = herramientas_ofrecidas(TODAS, audiencia="personal", superficie="backoffice")
    assert validar_argumentos("consultar_cifras_publicas", "{}", ofrecidas) is None
    assert validar_argumentos("verificar_expediente", '{"numero": "QTP-2026-000001"}', ofrecidas) == {"numero": "QTP-2026-000001"}


def test_los_parametros_para_el_modelo_coinciden_con_la_validacion() -> None:
    for herramienta in CATALOGO:
        assert set(herramienta.parametros["properties"]) == set(herramienta.argumentos.model_fields)
        assert herramienta.parametros["additionalProperties"] is False
        motor = herramienta.para_motor()
        assert motor.nombre == herramienta.nombre and motor.parametros is herramienta.parametros


def test_tamano_del_resultado_en_bytes_utf8() -> None:
    assert tamano_resultado({"a": "ñ"}) == len('{"a":"ñ"}'.encode("utf-8"))
    assert tamano_resultado({"t": "x" * (MAX_BYTES_RESULTADO - 8)}) == MAX_BYTES_RESULTADO


@pytest.mark.parametrize(
    "fecha,conservada",
    [("2026-09-28", True), ("2026-09-21", True), ("2026-09-20", False), ("2026-11-27", True), ("2026-11-28", False),
     ("2025-09-29", False), ("2027-09-28", False)],
)
def test_fecha_de_pico_y_placa_fuera_de_la_ventana_se_descarta_sin_invalidar_la_llamada(fecha: str, conservada: bool) -> None:
    argumentos = validar_argumentos("consultar_pico_y_placa", {"ciudad": "Medellín", "fecha": fecha, "digito": 3}, CATALOGO,
                                    hoy=date(2026, 9, 28))
    assert argumentos == ({"ciudad": "Medellín", "digito": 3, "fecha": fecha} if conservada else {"ciudad": "Medellín", "digito": 3})
    assert validar_argumentos("consultar_pico_y_placa", {"ciudad": "Cali", "fecha": fecha}, CATALOGO)["fecha"] == fecha
