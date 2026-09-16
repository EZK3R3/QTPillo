"""E7 — problem+json en toda respuesta de error (sin trazas ni valores), CORS solo para los orígenes configurados, salud."""

from __future__ import annotations

from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api import __version__
from qtpillo_api.rutas.errores import errores_desde_mensaje
from qtpillo_contratos import ProblemaV1


def test_salud(cliente: TestClient) -> None:
    respuesta = cliente.get("/v1/salud")
    assert respuesta.status_code == 200 and respuesta.json() == {"estado": "ok", "version": __version__}


def test_404_y_405_son_problem_json(cliente: TestClient) -> None:
    respuesta = cliente.get("/v1/no-existe")
    assert respuesta.status_code == 404
    assert respuesta.headers["content-type"].startswith("application/problem+json")
    problema = ProblemaV1.model_validate(respuesta.json())
    assert problema.code == "ruta_no_encontrada" and problema.type.endswith("/problemas/ruta_no_encontrada")
    assert problema.instance == "/v1/no-existe"
    respuesta = cliente.delete("/v1/salud")
    assert respuesta.status_code == 405 and respuesta.json()["code"] == "metodo_no_permitido"


def test_500_sin_traza_ni_mensaje_interno(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.expediente = RuntimeError("secreto-interno-xyz")
    respuesta = cliente.get("/v1/verificar/QTP-2026-000123")
    assert respuesta.status_code == 500
    problema = ProblemaV1.model_validate(respuesta.json())
    assert problema.code == "error_interno" and problema.detail is None
    assert "secreto-interno-xyz" not in respuesta.text and "Traceback" not in respuesta.text


def test_los_errores_validan_el_contrato_problema_v1(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuestas = [
        cliente.get(f"/v1/evidencias/{d.EVIDENCIA_ID}/url"),
        cliente.post("/v1/reportes", json={}, headers=da.bearer(da.token())),
        cliente.get("/v1/verificar/MAL"),
        cliente.get("/v1/integracion/expedientes/QTP-2026-000123/integridad"),
    ]
    for respuesta in respuestas:
        assert respuesta.status_code >= 400
        problema = ProblemaV1.model_validate(respuesta.json())
        assert problema.status == respuesta.status_code
        assert problema.type == f"https://qtpillo.quipux.com/problemas/{problema.code}"


def test_errores_desde_mensaje_parte_por_punto_y_coma_y_dos_puntos() -> None:
    mensaje = "Value error, $: no cumple 'required'; $/evidencias/0/mime: no cumple 'enum'; y 2 más"
    assert errores_desde_mensaje(mensaje) == [
        {"ruta": "$", "mensaje": "no cumple 'required'"},
        {"ruta": "$/evidencias/0/mime", "mensaje": "no cumple 'enum'"},
        {"ruta": "$", "mensaje": "y 2 más"},
    ]


def test_cors_origen_permitido_denegado_y_preflight(cliente: TestClient) -> None:
    permitido = cliente.get("/v1/salud", headers={"Origin": da.ORIGEN_PERMITIDO})
    assert permitido.headers.get("access-control-allow-origin") == da.ORIGEN_PERMITIDO
    assert "access-control-allow-credentials" not in permitido.headers
    assert permitido.headers.get("access-control-expose-headers") == "Retry-After"

    ajeno = cliente.get("/v1/salud", headers={"Origin": da.ORIGEN_AJENO})
    assert ajeno.status_code == 200 and "access-control-allow-origin" not in ajeno.headers

    preflight = cliente.options(
        "/v1/reportes",
        headers={"Origin": da.ORIGEN_PERMITIDO, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,qtpillo-recibos"},
    )
    assert preflight.status_code == 200, preflight.text
    assert preflight.headers["access-control-allow-origin"] == da.ORIGEN_PERMITIDO
    assert {"GET", "POST", "OPTIONS"} <= {m.strip() for m in preflight.headers["access-control-allow-methods"].split(",")}
    assert "qtpillo-recibos" in preflight.headers["access-control-allow-headers"].lower()
    assert preflight.headers["access-control-max-age"] == "600"

    preflight_ajeno = cliente.options("/v1/reportes", headers={"Origin": da.ORIGEN_AJENO, "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in preflight_ajeno.headers

    metodo_prohibido = cliente.options("/v1/salud", headers={"Origin": da.ORIGEN_PERMITIDO, "Access-Control-Request-Method": "DELETE"})
    assert metodo_prohibido.status_code == 400
