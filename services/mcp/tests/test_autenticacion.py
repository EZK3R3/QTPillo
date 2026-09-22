"""E2, E3 — api key → `autenticar_cliente_integracion()`: forma inválida no toca la base, desconocida → `None`."""

from __future__ import annotations

import apoyo_mcp as a
import dobles_dominio as d
import pytest
from fastmcp.server.auth import AccessToken
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp.autenticacion import VerificadorApiKey, cliente_de_peticion, cliente_desde_token


@pytest.mark.parametrize(
    "token", ["", "qtp_abc", "Bearer " + d.API_KEY, d.API_KEY.upper(), d.API_KEY + "0", "qtp-" + "0f" * 32, "eyJ.a.b"]
)
def test_forma_invalida_no_toca_la_base(servicio, token) -> None:
    assert a.ejecutar(VerificadorApiKey(servicio).verify_token(token)) is None
    assert servicio.llamadas == []


def test_clave_desconocida_es_none(servicio) -> None:
    servicio.cliente = None
    assert a.ejecutar(VerificadorApiKey(servicio).verify_token(d.API_KEY)) is None
    assert servicio.llamadas == ["autenticar_cliente"]


def test_clave_valida_expone_id_y_scopes_ordenados(servicio) -> None:
    servicio.cliente = a.cliente_con("integridad:verificar", "expedientes:leer")
    token = a.ejecutar(VerificadorApiKey(servicio).verify_token(d.API_KEY))
    assert isinstance(token, AccessToken)
    assert (token.client_id, token.scopes, token.claims) == (
        str(d.CLIENTE_ID), ["expedientes:leer", "integridad:verificar"], {"nombre": "innti-demo"}
    )


def test_base_no_disponible_es_none(servicio) -> None:
    class Caida(d.RepositorioServicioFalso):
        def autenticar_cliente(self, api_key):  # noqa: ANN001, ANN201
            raise ErrorDominio("base_datos_no_disponible", "dependencia")

    assert a.ejecutar(VerificadorApiKey(Caida()).verify_token(d.API_KEY)) is None


def test_cliente_desde_token() -> None:
    assert cliente_desde_token(None) is None
    malo = AccessToken(token="t", client_id="no-uuid", scopes=[])
    assert cliente_desde_token(malo) is None
    bueno = AccessToken(token="t", client_id=str(d.CLIENTE_ID), scopes=["expedientes:leer"], claims={"nombre": "x"})
    cliente = cliente_desde_token(bueno)
    assert (cliente.id, cliente.nombre, cliente.scopes) == (d.CLIENTE_ID, "x", frozenset({"expedientes:leer"}))


def test_sin_peticion_http_usa_el_cliente_fijo() -> None:
    fijo = a.cliente_con("estadisticas:leer")
    assert cliente_de_peticion(fijo) is fijo
    assert cliente_de_peticion(None) is None
