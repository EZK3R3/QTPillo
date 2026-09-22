"""E2, E11 — HTTP streamable: `/salud` sin autenticación, 401 `api_key_invalida` auditado y `tools/call` JSON-RPC por SSE."""

from __future__ import annotations

import apoyo_mcp as a
import dobles_dominio as d
import fastmcp

from qtpillo_mcp import __version__


def test_salud_sin_autenticacion_ni_secretos(servicio) -> None:
    (respuesta,) = a.http(a.app_http(servicio), [("GET", "/salud", {})])
    assert respuesta.status_code == 200
    assert respuesta.json() == {"estado": "ok", "version": __version__, "transporte": "http", "fastmcp": fastmcp.__version__}
    assert respuesta.headers["cache-control"] == "no-store"
    assert servicio.llamadas == []


def test_sin_api_key_es_401_api_key_invalida_y_se_audita(servicio) -> None:
    cuerpo = a.llamada_jsonrpc("estadisticas", {})
    respuestas = a.http(
        a.app_http(servicio),
        [
            ("POST", "/mcp", {"json": cuerpo, "headers": a.ACEPTA_MCP}),
            ("POST", "/mcp", {"json": cuerpo, "headers": {**a.ACEPTA_MCP, "Authorization": "Bearer qtp_corta"}}),
        ],
    )
    for respuesta in respuestas:
        assert respuesta.status_code == 401
        assert respuesta.json()["code"] == "api_key_invalida"
        assert 'error="invalid_token"' in respuesta.headers["www-authenticate"]
    assert "autenticar_cliente" not in servicio.llamadas  # forma inválida: la base no se toca
    assert [(r.accion, r.resultado, r.cliente_integracion_id) for r in servicio.auditorias] == [
        ("mcp.autenticacion", "api_key_invalida", None)
    ] * 2


def test_api_key_valida_llama_la_tool_y_audita_con_transporte_http(servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    cliente = a.cliente_con("estadisticas:leer")
    (respuesta,) = a.http(
        a.app_http(servicio, cliente=cliente),
        [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {"origen": "simulado"}), "headers": {**a.ACEPTA_MCP, "Authorization": f"Bearer {d.API_KEY}"}})],
    )
    assert respuesta.status_code == 200
    assert respuesta.headers["content-type"].startswith("text/event-stream")
    mensaje = a.mensaje_sse(respuesta)
    assert mensaje["result"]["isError"] is False
    assert mensaje["result"]["structuredContent"]["origen"] == "simulado"
    (registro,) = servicio.auditorias
    assert (registro.accion, registro.resultado, registro.cliente_integracion_id) == ("mcp.estadisticas", "ok", d.CLIENTE_ID)
    assert registro.detalle["transporte"] == "http"


def test_http_scope_insuficiente_llega_como_texto_del_codigo(servicio) -> None:
    (respuesta,) = a.http(
        a.app_http(servicio, cliente=a.cliente_con("expedientes:leer")),
        [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "Authorization": f"Bearer {d.API_KEY}"}})],
    )
    resultado = a.mensaje_sse(respuesta)["result"]
    assert (resultado["isError"], resultado["content"][0]["text"]) == (True, "scope_insuficiente")
