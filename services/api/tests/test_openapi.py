"""E7 — OpenAPI 3.1: siete rutas, seguridad declarada, errores `application/problem+json` con `ProblemaV1`, igual al archivo exportado."""

from __future__ import annotations

import sys
from pathlib import Path

import yaml

from qtpillo_api.composicion import crear_app_para_documentacion

RAIZ = Path(__file__).resolve().parents[3]
ARCHIVO = RAIZ / "packages/contracts/openapi/qtpillo-api.yaml"
RUTAS_ESPERADAS = {
    "/v1/salud": {"get": None},
    "/v1/reportes/{reporte_id}/originales": {"post": "bearer_jwt"},
    "/v1/reportes": {"post": "bearer_jwt"},
    "/v1/evidencias/{evidencia_id}/url": {"get": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/decisiones": {"post": "bearer_jwt"},
    "/v1/verificar/{numero_expediente}": {"get": None},
    "/v1/integracion/expedientes/{numero_expediente}/integridad": {"get": "api_key"},
}


def espec() -> dict:
    return crear_app_para_documentacion().openapi()


def test_version_rutas_y_seguridad_por_operacion() -> None:
    documento = espec()
    assert documento["openapi"] == "3.1.0"
    assert set(documento["paths"]) == set(RUTAS_ESPERADAS)
    for ruta, metodos in RUTAS_ESPERADAS.items():
        for metodo, esquema in metodos.items():
            operacion = documento["paths"][ruta][metodo]
            assert "operationId" in operacion
            if esquema is None:
                assert operacion["security"] == [], "las rutas publicas declaran security vacia"
            else:
                assert operacion["security"] == [{esquema: []}]
    assert set(documento["components"]["securitySchemes"]) == {"bearer_jwt", "api_key"}
    assert documento["servers"][0]["url"] == "http://localhost:8000"


def test_errores_como_problem_json_y_sin_esquemas_de_fastapi() -> None:
    documento = espec()
    componentes = documento["components"]["schemas"]
    assert "ProblemaV1" in componentes and "HTTPValidationError" not in componentes and "ValidationError" not in componentes
    for ruta, metodos in documento["paths"].items():
        for operacion in metodos.values():
            for estado, respuesta in operacion["responses"].items():
                if int(estado) < 400:
                    assert "application/problem+json" not in respuesta.get("content", {})
                    continue
                contenido = respuesta["content"]
                assert list(contenido) == ["application/problem+json"], (ruta, estado)
                assert contenido["application/problem+json"]["schema"] == {"$ref": "#/components/schemas/ProblemaV1"}


def test_las_respuestas_de_exito_usan_los_contratos_generados() -> None:
    documento = espec()
    exitos = {
        ("/v1/reportes/{reporte_id}/originales", "post", "201"): "ReciboOriginalV1",
        ("/v1/reportes/{reporte_id}/originales", "post", "200"): "ReciboOriginalV1",
        ("/v1/reportes", "post", "201"): "ReporteCreadoV1",
        ("/v1/evidencias/{evidencia_id}/url", "get", "200"): "UrlEvidenciaV1",
        ("/v1/reportes/{reporte_id}/decisiones", "post", "201"): "DecisionRegistradaV1",
        ("/v1/verificar/{numero_expediente}", "get", "200"): "VerificacionExpedienteV1",
        ("/v1/integracion/expedientes/{numero_expediente}/integridad", "get", "200"): "VerificacionExpedienteV1",
    }
    for (ruta, metodo, estado), modelo in exitos.items():
        esquema = documento["paths"][ruta][metodo]["responses"][estado]["content"]["application/json"]["schema"]
        assert esquema == {"$ref": f"#/components/schemas/{modelo}"}, (ruta, estado)
    cuerpos = {
        ("/v1/reportes", "post"): "IngestaReporteV1",
        ("/v1/reportes/{reporte_id}/decisiones", "post"): "DecisionSolicitudV1",
    }
    for (ruta, metodo), modelo in cuerpos.items():
        esquema = documento["paths"][ruta][metodo]["requestBody"]["content"]["application/json"]["schema"]
        assert esquema == {"$ref": f"#/components/schemas/{modelo}"}
    assert "429" in documento["paths"]["/v1/reportes"]["post"]["responses"]
    assert "Qtpillo-Recibos" in [p["name"] for p in documento["paths"]["/v1/reportes"]["post"]["parameters"]]


def test_el_archivo_exportado_coincide_con_la_aplicacion() -> None:
    sys.path.insert(0, str(RAIZ / "packages/contracts/scripts"))
    import exportar_openapi

    texto = exportar_openapi.serializar(espec())
    assert ARCHIVO.is_file(), "ejecutar packages/contracts/scripts/exportar_openapi.py --write"
    assert ARCHIVO.read_text(encoding="utf-8") == texto
    assert yaml.safe_load(texto)["openapi"] == "3.1.0"
    assert texto == exportar_openapi.serializar(espec()), "la exportacion debe ser determinista"
