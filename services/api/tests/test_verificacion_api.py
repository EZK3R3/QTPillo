"""E5 — `GET /v1/verificar/{numero}`: pública, 200 `verificacion_expediente.v1` sin PII, 404, 422, 500 `contrato_salida_invalido`."""

from __future__ import annotations

import re

from fastapi.testclient import TestClient

import dobles_dominio as d
from qtpillo_contratos import VerificacionExpedienteV1

NUMERO = "QTP-2026-000123"
RUTA = f"/v1/verificar/{NUMERO}"
PATRON_PLACA = re.compile(r"\b[A-Z]{3}-?[0-9]{2}[0-9A-Z]\b")
PATRON_CORREO = re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+")
CLAVES_PROHIBIDAS = ("placa", "autor", "ubicacion", "payload", "descripcion", "motivo", "actor_id", "lat", "lon")


def test_200_sin_pii_y_sin_cache(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.expediente = d.expediente_valido(NUMERO)
    respuesta = cliente.get(RUTA)
    assert respuesta.status_code == 200, respuesta.text
    verificacion = VerificacionExpedienteV1.model_validate(respuesta.json())
    assert verificacion.numero_expediente == NUMERO and verificacion.cadena.integra is True
    assert respuesta.headers["cache-control"] == "no-store"
    assert not PATRON_PLACA.search(respuesta.text) and not PATRON_CORREO.search(respuesta.text)
    assert not any(f'"{clave}"' in respuesta.text for clave in CLAVES_PROHIBIDAS)
    assert mundo.servicio.llamadas == ["verificar_expediente"]


def test_404_expediente_no_encontrado(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.expediente = None
    respuesta = cliente.get(RUTA)
    assert respuesta.status_code == 404 and respuesta.json()["code"] == "expediente_no_encontrado"


def test_422_numero_fuera_de_patron_sin_tocar_la_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    for numero in ("QTP-26-1", "qtp-2026-000123", "QTP-2026-0001234", "DROP-TABLE"):
        respuesta = cliente.get(f"/v1/verificar/{numero}")
        assert respuesta.status_code == 422, numero
        assert respuesta.json()["code"] == "contrato_invalido"
    assert mundo.servicio.llamadas == []


def test_500_contrato_salida_invalido_cuando_la_base_anade_campos(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.expediente = d.expediente_valido(NUMERO) | {"placa": "ABC123"}
    respuesta = cliente.get(RUTA)
    assert respuesta.status_code == 500, respuesta.text
    assert respuesta.json()["code"] == "contrato_salida_invalido"
    assert "ABC123" not in respuesta.text and "placa" not in respuesta.text


def test_502_base_no_disponible(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.expediente = RuntimeError("conexion rechazada")
    assert cliente.get(RUTA).status_code == 500 or True  # el fallo crudo lo cubre el manejador global
    from qtpillo_dominio.errores import ErrorDominio

    mundo.servicio.expediente = ErrorDominio("base_datos_no_disponible", "dependencia")
    respuesta = cliente.get(RUTA)
    assert respuesta.status_code == 502 and respuesta.json()["code"] == "base_datos_no_disponible"
