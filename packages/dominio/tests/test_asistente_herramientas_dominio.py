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



# ------------------------------------------------------------------------ normalización tolerante con salida estricta

from qtpillo_dominio.asistente.herramientas import POR_NOMBRE, validar_llamada  # noqa: E402

HOY = date(2026, 9, 28)
UNA = ("[PLACA_1]",)
DOS = ("[PLACA_1]", "[PLACA_2]")


@pytest.mark.parametrize(
    "argumentos,marcadores,esperado,ajustes",
    [
        ({"ciudad": "Medellín", "placa": "[PLACA_1]  "}, UNA, {"ciudad": "Medellín", "placa": "[PLACA_1]"}, ("placa.recortada",)),
        ({"ciudad": "Medellín", "placa": "tu placa"}, UNA, {"ciudad": "Medellín", "placa": "[PLACA_1]"}, ("placa.marcador",)),
        ({"ciudad": "Medellín", "placa": "[PLACA]"}, UNA, {"ciudad": "Medellín", "placa": "[PLACA_1]"}, ("placa.marcador",)),
        ({"ciudad": "Medellín", "placa": "PLACA_1"}, UNA, {"ciudad": "Medellín", "placa": "[PLACA_1]"}, ("placa.marcador",)),
        ({"ciudad": "Medellín", "placa": "tu placa"}, (), {"ciudad": "Medellín"}, ("placa.quitada",)),
        ({"ciudad": "Medellín", "placa": "placa 1"}, DOS, {"ciudad": "Medellín", "placa": "[PLACA_1]"}, ("placa.marcador",)),
        ({"ciudad": "Medellín", "placa": "tu placa"}, DOS, {"ciudad": "Medellín", "placa": "[PLACA_2]"}, ("placa.marcador",)),
        ({"ciudad": "Medellín", "placa": "[placa_2]"}, ("[PLACA_2]", "[PLACA_1]"), {"ciudad": "Medellín", "placa": "[PLACA_2]"},
         ("placa.marcador",)),
        ({"ciudad": "Medellín", "fecha": "hoy"}, UNA, {"ciudad": "Medellín"}, ("fecha.quitada",)),
        ({"ciudad": "Medellín", "fecha": "2025-09-29"}, UNA, {"ciudad": "Medellín"}, ("fecha.fuera_de_ventana",)),
        ({"ciudad": "Medellín", "fecha": "2026-10-02"}, UNA, {"ciudad": "Medellín", "fecha": "2026-10-02"}, ()),
        ({"ciudad": "Medellín", "fecha": "2026/9/29"}, UNA, {"ciudad": "Medellín", "fecha": "2026-09-29"}, ("fecha.normalizada",)),
        ({"ciudad": "Medellín", "fecha": "2026-02-30"}, UNA, {"ciudad": "Medellín"}, ("fecha.quitada",)),
        ({"ciudad": "Medellín", "hora": "7:05"}, UNA, {"ciudad": "Medellín", "hora": "07:05"}, ("hora.normalizada",)),
        ({"ciudad": "Medellín", "hora": "18:30:00"}, UNA, {"ciudad": "Medellín", "hora": "18:30"}, ("hora.normalizada",)),
        ({"ciudad": "Medellín", "hora": "25:00"}, UNA, {"ciudad": "Medellín"}, ("hora.quitada",)),
        ({"ciudad": "Medellín", "tipo_vehiculo": "particular"}, UNA, {"ciudad": "Medellín", "tipo_vehiculo": "carro"},
         ("tipo_vehiculo.sinonimo",)),
        ({"ciudad": "Medellín", "tipo_vehiculo": "Motocicleta"}, UNA, {"ciudad": "Medellín", "tipo_vehiculo": "moto"},
         ("tipo_vehiculo.sinonimo",)),
        ({"ciudad": "Medellín", "tipo_vehiculo": "Automóvil"}, UNA, {"ciudad": "Medellín", "tipo_vehiculo": "carro"},
         ("tipo_vehiculo.sinonimo",)),
        ({"ciudad": "Medellín", "tipo_vehiculo": "nave espacial"}, UNA, {"ciudad": "Medellín"}, ("tipo_vehiculo.quitado",)),
        ({"ciudad": "Medellín", "digito": "7"}, UNA, {"ciudad": "Medellín", "digito": 7}, ("digito.normalizado",)),
        ({"ciudad": "Medellín", "digito": "siete"}, UNA, {"ciudad": "Medellín"}, ("digito.quitado",)),
        ({"ciudad": "Medellín", "digito": True}, UNA, {"ciudad": "Medellín"}, ("digito.quitado",)),
        ({"ciudad": "  Santa   Marta ", "pais": "Colombia"}, UNA, {"ciudad": "Santa Marta"}, ("claves_ajenas.ignoradas",)),
    ],
)
def test_pico_y_placa_normaliza_la_entrada_y_emite_estricto(argumentos: dict, marcadores: tuple, esperado: dict,
                                                             ajustes: tuple) -> None:
    validacion = validar_llamada("consultar_pico_y_placa", json.dumps(argumentos), CATALOGO, hoy=HOY, marcadores=marcadores)
    assert validacion.argumentos == esperado and validacion.errores == ()
    assert validacion.ajustes == tuple(f"consultar_pico_y_placa:{a}" for a in ajustes)
    assert set(validacion.argumentos) <= set(POR_NOMBRE["consultar_pico_y_placa"].parametros["properties"])


@pytest.mark.parametrize(
    "argumentos,error",
    [
        ({"placa": "[PLACA_1]"}, "ciudad.missing"),
        ({"ciudad": "  "}, "ciudad.string_too_short"),
        ({"ciudad": "ABC123"}, "ciudad.string_pattern_mismatch"),
        ({"ciudad": 123}, "ciudad.string_type"),
    ],
)
def test_una_ciudad_invalida_invalida_la_llamada_y_el_error_no_lleva_valores(argumentos: dict, error: str) -> None:
    validacion = validar_llamada("consultar_pico_y_placa", argumentos, CATALOGO, hoy=HOY, marcadores=UNA)
    assert validacion.argumentos is None and f"consultar_pico_y_placa:{error}" in validacion.errores
    assert "ABC123" not in str(validacion) and "123" not in "".join(validacion.errores)


@pytest.mark.parametrize(
    "nombre,argumentos,esperado",
    [
        ("consultar_infracciones", {"codigo": "c14"}, {"codigo": "C.14"}),
        ("consultar_infracciones", {"codigo": "C 14"}, {"codigo": "C.14"}),
        ("consultar_infracciones", {"codigo": "c-2"}, {"codigo": "C.02"}),
        ("consultar_infracciones", {"codigo": "C.24 literal e"}, {"codigo": "C.24"}),
        ("consultar_infracciones", {"codigo": "casco", "extra": 1}, {}),
        ("verificar_expediente", {"numero": "qtp-2026-000123"}, {"numero": "QTP-2026-000123"}),
        ("verificar_expediente", {"numero": " QTP 2026 000123 "}, {"numero": "QTP-2026-000123"}),
        ("consultar_cifras_publicas", {"todo": True}, {}),
    ],
)
def test_codigo_y_expediente_se_normalizan(nombre: str, argumentos: dict, esperado: dict) -> None:
    validacion = validar_llamada(nombre, argumentos, CATALOGO, hoy=HOY)
    assert validacion.argumentos == esperado and validacion.errores == ()


def test_expediente_ilegible_y_herramienta_no_ofrecida_son_invalidas_sin_valores() -> None:
    ilegible = validar_llamada("verificar_expediente", {"numero": "mi expediente 123"}, CATALOGO)
    assert ilegible.argumentos is None and ilegible.errores == ("verificar_expediente:numero.string_pattern_mismatch",)
    ajena = validar_llamada("borrar_todo", {}, CATALOGO)
    assert ajena.errores == ("desconocida:herramienta.no_ofrecida",)
    no_ofrecida = validar_llamada("consultar_cifras_publicas", {}, [])
    assert no_ofrecida.errores == ("consultar_cifras_publicas:herramienta.no_ofrecida",)
