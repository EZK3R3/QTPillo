"""1.1–1.2 — guardas de configuración sin secretos, clientes REST/MCP y sesión del validador, sin red."""

from __future__ import annotations

import asyncio
import json

import httpx
import mundo_falso as m
import pytest
from qtpillo_sim_externo.cliente_mcp import ClienteMcp
from qtpillo_sim_externo.cliente_rest import ClienteRest, fabrica_http, peticion
from qtpillo_sim_externo.configuracion import ConfiguracionSimulador, ErrorConfiguracion
from qtpillo_sim_externo.receptor import ReceptorLocal, validar_receptor
from qtpillo_sim_externo.sesion_validador import ErrorSesionValidador, SesionValidador


def test_repr_de_la_configuracion_no_muestra_secretos() -> None:
    config = ConfiguracionSimulador.desde_entorno(m.ENTORNO)
    for texto in (repr(config), str(config)):
        for secreto in (m.CLAVE, m.CLAVE_RESTRINGIDA, m.CONTRASENA, m.CORREO, m.ANON):
            assert secreto not in texto
    assert "<definida>" in repr(config) and config.tiene_validador
    assert config.mcp_url == f"https://{m.HOST_MCP}" and config.expediente == m.DESIGNADO


@pytest.mark.parametrize(
    ("variable", "valor"),
    [
        ("QTPILLO_MCP_URL", "ftp://mcp.test"),
        ("QTPILLO_MCP_URL", "http://mcp.test"),
        ("QTPILLO_MCP_URL", "https://usuario:clave@mcp.test"),
        ("QTPILLO_API_URL", "https://api.test/?token=x"),
        ("SUPABASE_URL", "https://evil.example.com"),
        ("QTPILLO_SIM_EXTERNO_API_KEY_RESTRINGIDA", "qtp_corta"),
        ("QTPILLO_SIM_EXTERNO_EXPEDIENTE", "123"),
        ("QTPILLO_SIM_EXTERNO_TIMEOUT", "500"),
        ("QTPILLO_SUPABASE_REFS_PERMITIDOS", "corto"),
    ],
)
def test_guardas_nombran_la_variable_y_nunca_el_valor(variable, valor) -> None:
    with pytest.raises(ErrorConfiguracion) as error:
        ConfiguracionSimulador.desde_entorno({**m.ENTORNO, variable: valor})
    assert variable in str(error.value)
    assert valor not in str(error.value)


def test_loopback_admite_http() -> None:
    config = ConfiguracionSimulador.desde_entorno(
        {"QTPILLO_MCP_URL": "http://127.0.0.1:8100/", "SUPABASE_URL": "http://localhost:54321"}
    )
    assert config.mcp_url == "http://127.0.0.1:8100" and config.supabase_url == "http://localhost:54321"


def test_exigir_por_transporte() -> None:
    config = ConfiguracionSimulador.desde_entorno({"QTPILLO_SIM_EXTERNO_API_KEY": m.CLAVE, "QTPILLO_API_URL": "https://a.test"})
    config.exigir(["rest"])
    with pytest.raises(ErrorConfiguracion, match="QTPILLO_MCP_URL"):
        config.exigir(["mcp"])


def test_peticiones_rest_del_contrato() -> None:
    assert peticion("listar_reportes", {"estado": ["en_revision", "devuelto"], "ciudad": "Medellín", "limite": 5}) == (
        "GET", "/v1/integracion/reportes", {"estado": ["en_revision", "devuelto"], "ciudad": "Medellín", "limite": 5}, None)
    assert peticion("rechazar", {"numero_expediente": "QTP-2026-000001", "motivo": "m" * 10, "categoria_motivo": "otro",
                                 "validador_ref": "op-1"}) == (
        "POST", "/v1/integracion/expedientes/QTP-2026-000001/decisiones", {},
        {"accion": "rechazar", "motivo": "m" * 10, "categoria_motivo": "otro"})
    assert peticion("estadisticas", {"origen": "real"})[1:3] == ("/v1/integracion/estadisticas", {"origen": "real"})
    with pytest.raises(ValueError):
        peticion("borrar", {})


def _capturar(estado: int = 200, cuerpo: dict | None = None):
    vistas: list[httpx.Request] = []

    def manejar(peticion: httpx.Request) -> httpx.Response:
        vistas.append(peticion)
        return httpx.Response(estado, json=cuerpo if cuerpo is not None else {"ok": True})

    return vistas, httpx.MockTransport(manejar)


def test_rest_envia_el_validador_solo_en_decisiones_y_traduce_problema() -> None:
    vistas, transporte = _capturar(403, {"type": "https://qtpillo.quipux.com/problemas/validador_invalido",
                                         "title": "x", "status": 403, "code": "validador_invalido"})
    cliente = ClienteRest("https://api.test/", fabrica_http(5, transporte))
    (decision,) = asyncio.run(cliente.llamar(m.CLAVE, "aprobar", {"numero_expediente": m.DESIGNADO, "motivo": "m" * 12,
                                                                    "codigo_confirmado": "C.02", "validador_ref": "op-7"},
                                             validador_jwt=m.JWT_VALIDADOR))
    asyncio.run(cliente.llamar(m.CLAVE, "consultar_expediente", {"numero_expediente": m.DESIGNADO}, validador_jwt=m.JWT_VALIDADOR))
    assert (decision.codigo, decision.http_estado) == ("validador_invalido", 403)
    primera, segunda = vistas
    assert primera.headers["qtpillo-validador"] == f"Bearer {m.JWT_VALIDADOR}"
    assert primera.headers["qtpillo-validador-ref"] == "op-7"
    assert primera.headers["authorization"] == f"Bearer {m.CLAVE}"
    assert "validador_ref" not in json.loads(primera.content) and "validador_jwt" not in json.loads(primera.content)
    assert "qtpillo-validador" not in segunda.headers


def test_rest_sin_red_ni_json() -> None:
    def caer(peticion: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("sin red", request=peticion)

    cliente = ClienteRest("https://api.test", fabrica_http(5, httpx.MockTransport(caer)))
    assert asyncio.run(cliente.llamar(m.CLAVE, "estadisticas", {}))[0].codigo == "transporte_no_disponible"
    texto = ClienteRest("https://api.test", fabrica_http(5, httpx.MockTransport(lambda p: httpx.Response(502, text="x"))))
    assert asyncio.run(texto.llamar(m.CLAVE, "estadisticas", {}))[0].codigo == "http_502"


def test_mcp_pone_validador_jwt_solo_en_aprobar_y_rechazar(mundo) -> None:
    """El servidor real ve `validador_jwt` en `aprobar`; en `consultar_expediente` no llega (contrato 5↔6)."""
    cliente = ClienteMcp(f"https://{m.HOST_MCP}", fabrica_http(10, mundo.enrutador))

    async def correr():
        async with mundo.contexto():
            lectura = await cliente.llamar(m.CLAVE, "consultar_expediente", {"numero_expediente": m.DESIGNADO},
                                           validador_jwt=m.JWT_VALIDADOR)
            decision = await cliente.llamar(m.CLAVE, "aprobar", {"numero_expediente": m.DESIGNADO, "motivo": "m" * 12,
                                                                 "codigo_confirmado": "C.02"}, validador_jwt=m.JWT_VALIDADOR)
            return lectura, decision

    (lectura,), (decision,) = asyncio.run(correr())
    assert lectura.codigo is None and lectura.datos["vehiculo"]["placa"] == "ABC***"
    assert decision.codigo is None and decision.datos["repetida"] is False
    assert mundo.verificador.tokens == [m.JWT_VALIDADOR]
    cuerpos = [json.loads(p.content) for p in mundo.enrutador.peticiones if p.content and b"tools/call" in p.content]
    argumentos = [c["params"]["arguments"] for c in cuerpos]
    assert "validador_jwt" not in argumentos[0] and argumentos[1]["validador_jwt"] == m.JWT_VALIDADOR


def test_mcp_sin_servidor_es_transporte_no_disponible() -> None:
    cliente = ClienteMcp("https://nadie.test", fabrica_http(5, m.Enrutador({})))
    (respuesta,) = asyncio.run(cliente.llamar(m.CLAVE, "estadisticas", {}))
    assert respuesta.codigo == "transporte_no_disponible"


def test_mcp_401_es_api_key_invalida(mundo) -> None:
    cliente = ClienteMcp(f"https://{m.HOST_MCP}", fabrica_http(10, mundo.enrutador))

    async def correr():
        async with mundo.contexto():
            return await cliente.llamar("qtp_" + "00" * 32, "estadisticas", {}, repetir=2)

    respuestas = asyncio.run(correr())
    assert [(r.codigo, r.http_estado) for r in respuestas] == [("api_key_invalida", 401)] * 2
    assert mundo.base.acciones() == [("mcp.autenticacion", "api_key_invalida")]


def test_sesion_validador_password_grant_una_vez_y_sin_secretos() -> None:
    llamadas: list[httpx.Request] = []

    def gotrue(peticion: httpx.Request) -> httpx.Response:
        llamadas.append(peticion)
        return m.manejador_gotrue(peticion)

    sesion = SesionValidador(f"https://{m.HOST_SUPABASE}", m.ANON, m.CORREO, m.CONTRASENA,
                             fabrica_http(5, httpx.MockTransport(gotrue)))

    async def dos_veces():
        return await sesion.token(), await sesion.token()

    assert asyncio.run(dos_veces()) == (m.JWT_VALIDADOR, m.JWT_VALIDADOR)
    assert len(llamadas) == 1 and llamadas[0].url.params["grant_type"] == "password"
    for texto in (repr(sesion), str(sesion)):
        assert m.JWT_VALIDADOR not in texto and m.CONTRASENA not in texto and m.CORREO not in texto
    mala = SesionValidador(f"https://{m.HOST_SUPABASE}", m.ANON, m.CORREO, "otra", fabrica_http(5, httpx.MockTransport(gotrue)))
    with pytest.raises(ErrorSesionValidador) as error:
        asyncio.run(mala.token())
    assert "otra" not in str(error.value) and m.CORREO not in str(error.value)


def test_receptor_local_bandeja_y_limites() -> None:
    with ReceptorLocal() as receptor, httpx.Client(base_url=receptor.url) as http:
        assert http.post("/recibir", json={"paso": "a"}).status_code == 202
        assert http.post("/recibir", json=[1, 2]).status_code == 400
        assert http.post("/recibir", content=b"no-json", headers={"Content-Type": "application/json"}).status_code == 400
        assert http.post("/recibir", content=b"x" * (64 * 1024 + 1)).status_code == 413
        assert http.post("/otra", json={}).status_code == 404
        assert http.get("/recibido").json() == [{"paso": "a"}]
        assert http.get("/otra").status_code == 404
    assert receptor.url.startswith("http://127.0.0.1:")


@pytest.mark.parametrize("url", ["https://127.0.0.1:8765", "http://10.0.0.5:8765", "http://receptor.test"])
def test_receptor_solo_loopback_http(url) -> None:
    with pytest.raises(ErrorConfiguracion, match="--receptor"):
        validar_receptor(url)
