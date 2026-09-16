"""E6 — `GET /v1/integracion/expedientes/{numero}/integridad`: api key con scope; 200/401/403/404; auditoría en todo desenlace."""

from __future__ import annotations

from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_dominio.identidad import ClienteIntegracion

NUMERO = "QTP-2026-000123"
RUTA = f"/v1/integracion/expedientes/{NUMERO}/integridad"


def auditoria(mundo):  # noqa: ANN001
    return [(r.resultado, r.cliente_integracion_id, r.actor_tipo) for r in mundo.servicio.auditorias if r.accion == "integracion.integridad_consultada"]


def test_200_con_scope_y_auditoria(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))
    mundo.servicio.expediente = d.expediente_valido(NUMERO)
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["numero_expediente"] == NUMERO
    assert auditoria(mundo) == [("ok", d.CLIENTE_ID, "integracion")]
    assert d.API_KEY not in respuesta.text


def test_401_forma_invalida_sin_tocar_la_base_pero_auditada(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = cliente.get(RUTA, headers=da.bearer("qtp_corta"))
    assert respuesta.status_code == 401 and respuesta.json()["code"] == "api_key_invalida"
    assert respuesta.headers["www-authenticate"] == "Bearer"
    assert "autenticar_cliente" not in mundo.servicio.llamadas
    assert auditoria(mundo) == [("api_key_invalida", None, "integracion")]
    assert cliente.get(RUTA).status_code == 401


def test_401_clave_desconocida(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = None
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 401 and respuesta.json()["code"] == "api_key_invalida"
    assert "autenticar_cliente" in mundo.servicio.llamadas and auditoria(mundo) == [("api_key_invalida", None, "integracion")]


def test_403_sin_scope(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"consultar_expediente"}))
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 403 and respuesta.json()["code"] == "scope_insuficiente"
    assert auditoria(mundo) == [("scope_insuficiente", d.CLIENTE_ID, "integracion")]
    assert "verificar_expediente" not in mundo.servicio.llamadas


def test_404_y_500_como_la_ruta_publica(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))
    mundo.servicio.expediente = None
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 404 and auditoria(mundo)[-1][0] == "expediente_no_encontrado"
    mundo.servicio.expediente = d.expediente_valido(NUMERO) | {"autor_id": str(d.UID)}
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 500 and respuesta.json()["code"] == "contrato_salida_invalido"
    assert str(d.UID) not in respuesta.text


def test_422_numero_invalido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))
    respuesta = cliente.get("/v1/integracion/expedientes/MAL/integridad", headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"
