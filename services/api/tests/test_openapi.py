"""E7 y E11 — OpenAPI 3.1: catorce rutas, seguridad por operación, errores `problem+json`, dos YAML iguales a lo exportado."""

from __future__ import annotations

import sys
from pathlib import Path

import yaml

from qtpillo_api.composicion import crear_app_para_documentacion

RAIZ = Path(__file__).resolve().parents[3]
ARCHIVO = RAIZ / "packages/contracts/openapi/qtpillo-api.yaml"
ARCHIVO_INTEGRACION = RAIZ / "packages/contracts/openapi/qtpillo-integracion.yaml"
RUTAS_ESPERADAS = {
    "/v1/salud": {"get": None},
    "/v1/reportes/{reporte_id}/originales": {"post": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/clip": {"post": "bearer_jwt"},
    "/v1/reportes": {"post": "bearer_jwt"},
    "/v1/evidencias/{evidencia_id}/url": {"get": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/secuencia": {"get": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/video-temporal": {"post": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/video-temporal/estado": {"get": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/video-temporal/url": {"get": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/decisiones": {"post": "bearer_jwt"},
    "/v1/reportes/{reporte_id}/ficha-integrada": {"get": "bearer_jwt"},
    "/v1/verificar/{numero_expediente}": {"get": None},
    "/v1/integracion/expedientes/{numero_expediente}/integridad": {"get": "api_key"},
    "/v1/integracion/expedientes/{numero_expediente}": {"get": "api_key"},
    "/v1/integracion/reportes": {"get": "api_key"},
    "/v1/integracion/expedientes/{numero_expediente}/decisiones": {"post": "api_key"},
    "/v1/integracion/estadisticas": {"get": "api_key"},
    "/v1/integracion/saliente/mock": {"post": "api_key"},
    "/v1/integracion/avisos": {"get": "api_key"},
    "/v1/integracion/avisos/conteos": {"get": "api_key"},
    "/v1/integracion/avisos/estadisticas": {"get": "api_key"},
    "/v1/integracion/avisos/enviar": {"post": "api_key"},
    "/v1/integracion/avisos/{aviso_id}/historial": {"get": "api_key"},
    "/v1/integracion/avisos/{aviso_id}/enviar": {"post": "api_key"},
    "/v1/integracion/avisos/{aviso_id}/reintentar": {"post": "api_key"},
    "/v1/asistente/respuestas": {"post": "opcional"},
    "/v1/voz": {"get": None},
    "/v1/voz/audio": {"post": "opcional"},
}
RUTAS_INTEGRACION = {r for r in RUTAS_ESPERADAS if r.startswith("/v1/integracion/")} | {"/v1/salud"}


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
            elif esquema == "opcional":
                assert operacion["security"] == [{}, {"bearer_jwt": []}], "JWT opcional: sin credencial o con bearer_jwt"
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
        ("/v1/reportes/{reporte_id}/clip", "post", "201"): "ReciboClipOriginalV1",
        ("/v1/reportes/{reporte_id}/clip", "post", "200"): "ReciboClipOriginalV1",
        ("/v1/reportes", "post", "201"): "ReporteCreadoV1",
        ("/v1/evidencias/{evidencia_id}/url", "get", "200"): "UrlEvidenciaV1",
        ("/v1/reportes/{reporte_id}/decisiones", "post", "201"): "DecisionRegistradaV1",
        ("/v1/reportes/{reporte_id}/ficha-integrada", "get", "200"): "FichaIntegradaV1",
        ("/v1/verificar/{numero_expediente}", "get", "200"): "VerificacionExpedienteV1",
        ("/v1/integracion/expedientes/{numero_expediente}/integridad", "get", "200"): "VerificacionExpedienteV1",
        ("/v1/integracion/expedientes/{numero_expediente}", "get", "200"): "ExpedienteIntegracionV1",
        ("/v1/integracion/reportes", "get", "200"): "ListadoReportesV1",
        ("/v1/integracion/expedientes/{numero_expediente}/decisiones", "post", "201"): "DecisionIntegracionV1",
        ("/v1/integracion/expedientes/{numero_expediente}/decisiones", "post", "200"): "DecisionIntegracionV1",
        ("/v1/integracion/estadisticas", "get", "200"): "EstadisticasIntegracionV1",
    }
    for (ruta, metodo, estado), modelo in exitos.items():
        esquema = documento["paths"][ruta][metodo]["responses"][estado]["content"]["application/json"]["schema"]
        assert esquema == {"$ref": f"#/components/schemas/{modelo}"}, (ruta, estado)
    cuerpos = {
        ("/v1/reportes/{reporte_id}/decisiones", "post"): "DecisionSolicitudV1",
        ("/v1/integracion/expedientes/{numero_expediente}/decisiones", "post"): "DecisionSolicitudV1",
    }
    for (ruta, metodo), modelo in cuerpos.items():
        esquema = documento["paths"][ruta][metodo]["requestBody"]["content"]["application/json"]["schema"]
        assert esquema == {"$ref": f"#/components/schemas/{modelo}"}
    ingesta = documento["paths"]["/v1/reportes"]["post"]["requestBody"]["content"]["application/json"]["schema"]
    assert ingesta["anyOf"] == [
        {"$ref": "#/components/schemas/IngestaReporteV1"},
        {"$ref": "#/components/schemas/IngestaClipV1"},
    ], "la ingesta acepta el cuerpo de foto o el de clip"
    assert "429" in documento["paths"]["/v1/reportes"]["post"]["responses"]
    asistente = documento["paths"]["/v1/asistente/respuestas"]["post"]
    assert asistente["requestBody"]["content"]["application/json"]["schema"] == {"$ref": "#/components/schemas/AsistenteConsultaV1"}
    assert asistente["responses"]["200"]["content"] == {"text/event-stream": {"schema": {"$ref": "#/components/schemas/AsistenteEventoV1"}}}
    assert set(asistente["responses"]) == {"200", "413", "422", "429", "503"}
    assert "AsistenteEventoV1" in documento["components"]["schemas"] and asistente["tags"] == ["asistente"]
    assert "Qtpillo-Recibos" in [p["name"] for p in documento["paths"]["/v1/reportes"]["post"]["parameters"]]


def test_el_archivo_exportado_coincide_con_la_aplicacion() -> None:
    sys.path.insert(0, str(RAIZ / "packages/contracts/scripts"))
    import exportar_openapi

    texto = exportar_openapi.serializar(espec())
    assert ARCHIVO.is_file(), "ejecutar packages/contracts/scripts/exportar_openapi.py --write"
    assert ARCHIVO.read_text(encoding="utf-8") == texto
    assert yaml.safe_load(texto)["openapi"] == "3.1.0"
    assert texto == exportar_openapi.serializar(espec()), "la exportacion debe ser determinista"


def test_integracion_declara_cabeceras_del_validador_y_solo_codigos_del_catalogo() -> None:
    documento = espec()
    decision = documento["paths"]["/v1/integracion/expedientes/{numero_expediente}/decisiones"]["post"]
    cabeceras = {p["name"]: p for p in decision["parameters"] if p["in"] == "header"}
    assert set(cabeceras) == {"Qtpillo-Validador", "Qtpillo-Validador-Ref"}
    assert not any(p.get("required") for p in cabeceras.values())
    assert cabeceras["Qtpillo-Validador-Ref"]["schema"]["anyOf"][0]["maxLength"] == 80
    listado = documento["paths"]["/v1/integracion/reportes"]["get"]
    assert [p["name"] for p in listado["parameters"]] == [
        "estado", "ciudad", "desde", "hasta", "codigo_infraccion", "limite", "cursor"
    ]
    origen = documento["paths"]["/v1/integracion/estadisticas"]["get"]["parameters"][0]
    assert origen["schema"]["enum"] == ["real", "simulado"] and origen["schema"]["default"] == "real"
    ajenos = ("token_invalido", "ruta_ajena", "acceso_denegado", "reporte_no_encontrado", "expediente_no_encontrado")
    for ruta in ("/v1/integracion/expedientes/{numero_expediente}", "/v1/integracion/reportes", "/v1/integracion/estadisticas"):
        for respuesta in documento["paths"][ruta]["get"]["responses"].values():
            assert not any(code in respuesta["description"] for code in ajenos), ruta


def test_el_yaml_de_integracion_es_el_subconjunto_exportado() -> None:
    sys.path.insert(0, str(RAIZ / "packages/contracts/scripts"))
    import exportar_openapi

    texto = exportar_openapi.serializar_integracion(espec())
    assert ARCHIVO_INTEGRACION.is_file(), "ejecutar packages/contracts/scripts/exportar_openapi.py --integracion --write"
    assert ARCHIVO_INTEGRACION.read_text(encoding="utf-8") == texto
    documento = yaml.safe_load(texto)
    assert documento["openapi"] == "3.1.0"
    assert set(documento["paths"]) == RUTAS_INTEGRACION
    assert set(documento["components"]["securitySchemes"]) == {"api_key"}
    esquemas = documento["components"]["schemas"]
    for modelo in ("ExpedienteIntegracionV1", "ListadoReportesV1", "DecisionIntegracionV1", "EstadisticasIntegracionV1",
                   "VerificacionExpedienteV1", "DecisionSolicitudV1", "ProblemaV1"):
        assert modelo in esquemas, modelo
    for ajeno in ("IngestaReporteV1", "ReciboOriginalV1", "UrlEvidenciaV1", "DecisionRegistradaV1", "ReporteCreadoV1",
                  "AsistenteConsultaV1", "AsistenteEventoV1"):
        assert ajeno not in esquemas, ajeno
    referencias = set(exportar_openapi._referencias(documento))
    assert referencias <= set(esquemas), "toda referencia del subconjunto resuelve dentro del archivo"
    assert documento["info"]["title"] == exportar_openapi.TITULO_INTEGRACION


def test_los_ejemplos_del_mock_cumplen_los_contratos() -> None:
    sys.path.insert(0, str(RAIZ / "packages/contracts/scripts"))
    import exportar_openapi
    import qtpillo_contratos

    documento = yaml.safe_load(ARCHIVO_INTEGRACION.read_text(encoding="utf-8"))
    vistos = 0
    for ruta, operaciones in documento["paths"].items():
        for operacion in operaciones.values():
            for estado, respuesta in operacion["responses"].items():
                contenido = respuesta.get("content", {}).get("application/json")
                if not estado.startswith("2") or contenido is None or ruta == "/v1/salud":
                    continue
                modelo = contenido["schema"]["$ref"].rsplit("/", 1)[-1]
                assert modelo in exportar_openapi.EJEMPLO_POR_MODELO, (ruta, estado)
                getattr(qtpillo_contratos, modelo).model_validate(contenido["example"])
                vistos += 1
    assert vistos == 6
    decision = documento["paths"]["/v1/integracion/expedientes/{numero_expediente}/decisiones"]["post"]["responses"]
    assert decision["201"]["content"]["application/json"]["example"]["repetida"] is False
    assert decision["200"]["content"]["application/json"]["example"]["repetida"] is True
