"""E11 — CORS con lista cerrada `QTPILLO_MCP_ORIGENES_PERMITIDOS`: cabeceras solo para esos orígenes, nunca `*`."""

from __future__ import annotations

import apoyo_mcp as a

PREFLIGHT = {
    "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "authorization,content-type,accept,mcp-protocol-version,mcp-session-id",
}


def test_preflight_desde_origen_permitido(servicio) -> None:
    (respuesta,) = a.http(a.app_http(servicio), [("OPTIONS", "/mcp", {"headers": {"Origin": a.ORIGEN_BACKOFFICE, **PREFLIGHT}})])
    assert respuesta.status_code == 200
    assert respuesta.headers["access-control-allow-origin"] == a.ORIGEN_BACKOFFICE
    metodos = {m.strip() for m in respuesta.headers["access-control-allow-methods"].split(",")}
    assert metodos == {"GET", "POST", "OPTIONS", "DELETE"}
    cabeceras = {c.strip().lower() for c in respuesta.headers["access-control-allow-headers"].split(",")}
    assert {"authorization", "content-type", "accept", "mcp-protocol-version", "mcp-session-id"} <= cabeceras
    assert "access-control-allow-credentials" not in respuesta.headers
    assert servicio.auditorias == []  # el preflight no es una llamada


def test_preflight_desde_origen_no_permitido(servicio) -> None:
    (respuesta,) = a.http(a.app_http(servicio), [("OPTIONS", "/mcp", {"headers": {"Origin": "https://evil.example", **PREFLIGHT}})])
    assert "access-control-allow-origin" not in respuesta.headers


def test_respuestas_exponen_mcp_session_id_solo_al_origen_permitido(servicio) -> None:
    respuestas = a.http(
        a.app_http(servicio),
        [
            ("GET", "/salud", {"headers": {"Origin": a.ORIGEN_BACKOFFICE}}),
            ("GET", "/salud", {"headers": {"Origin": "https://evil.example"}}),
            ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "Origin": a.ORIGEN_BACKOFFICE}}),
        ],
    )
    permitido, ajeno, sin_clave = respuestas
    assert permitido.headers["access-control-allow-origin"] == a.ORIGEN_BACKOFFICE
    assert permitido.headers["access-control-expose-headers"] == "Mcp-Session-Id"
    assert "access-control-allow-origin" not in ajeno.headers
    assert sin_clave.status_code == 401 and sin_clave.headers["access-control-allow-origin"] == a.ORIGEN_BACKOFFICE


def test_variable_vacia_no_monta_cors(servicio) -> None:
    (respuesta,) = a.http(a.app_http(servicio, origenes=""), [("OPTIONS", "/mcp", {"headers": {"Origin": a.ORIGEN_BACKOFFICE, **PREFLIGHT}})])
    assert "access-control-allow-origin" not in respuesta.headers
