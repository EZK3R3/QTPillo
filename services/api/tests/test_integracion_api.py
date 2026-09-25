"""Espejo REST `/v1/integracion/*` (E3, E6, E7, E11): scopes, `Qtpillo-Validador`, catálogo, `no-store` y auditoría."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion
from qtpillo_dominio.modelos import DecisionIntegracionBase, EventoCustodia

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


def test_404_y_502_con_el_catalogo(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))
    mundo.servicio.expediente = None
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    # La fila de auditoría guarda el code del catálogo, el mismo que sale en la respuesta (nunca el crudo del puerto).
    assert respuesta.status_code == 404 and auditoria(mundo)[-1][0] == "expediente_inexistente"
    assert respuesta.json()["code"] == "expediente_inexistente"
    # La salida de la base que no cumple el contrato es `error_interno` (502), no `contrato_salida_invalido`.
    mundo.servicio.expediente = d.expediente_valido(NUMERO) | {"autor_id": str(d.UID)}
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 502 and respuesta.json()["code"] == "error_interno"
    assert str(d.UID) not in respuesta.text


# Códigos del puerto fuera del catálogo cerrado → code del catálogo y estado HTTP de su tipo (paridad con la tool MCP).
FUERA_DEL_CATALOGO_INTEGRIDAD = {
    "reporte_no_encontrado": (ErrorDominio("reporte_no_encontrado", "no_encontrado"), 404, "expediente_inexistente"),
    "decision_solicitud_invalida": (ErrorDominio("decision_solicitud_invalida", "invalido"), 422, "contrato_invalido"),
    "score_desactualizado": (ErrorDominio("score_desactualizado", "conflicto"), 502, "error_interno"),
    "decision_duplicada": (ErrorDominio("decision_duplicada", "conflicto"), 502, "error_interno"),
    "acceso_denegado": (ErrorDominio("acceso_denegado", "prohibido"), 502, "error_interno"),
    "base_datos_no_disponible": (ErrorDominio("base_datos_no_disponible", "dependencia"), 502, "error_interno"),
    "contrato_salida_invalido": (ErrorDominio("respuesta_invalida", "dependencia"), 502, "error_interno"),
}


@pytest.mark.parametrize("caso", list(FUERA_DEL_CATALOGO_INTEGRIDAD), ids=list(FUERA_DEL_CATALOGO_INTEGRIDAD))
def test_integridad_traduce_los_codigos_fuera_del_catalogo(cliente: TestClient, mundo, caso: str) -> None:  # noqa: ANN001
    error, estado, code = FUERA_DEL_CATALOGO_INTEGRIDAD[caso]
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))
    mundo.servicio.expediente = error
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    cuerpo = respuesta.json()
    assert respuesta.status_code == estado and cuerpo["code"] == code and cuerpo["code"] in CATALOGO
    assert cuerpo["status"] == estado and cuerpo["type"].endswith(code)
    assert respuesta.headers["content-type"] == "application/problem+json"
    assert respuesta.headers["cache-control"] == "no-store"
    assert error.code not in respuesta.text or error.code == code
    assert auditoria(mundo)[-1][0] == code  # la fila de auditoría usa el catálogo, igual que la respuesta


def test_422_numero_invalido(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))
    respuesta = cliente.get("/v1/integracion/expedientes/MAL/integridad", headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "contrato_invalido"


def test_404_de_integridad_con_el_codigo_del_catalogo_y_sin_cache(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset({"integridad:verificar"}))
    mundo.servicio.expediente = None
    respuesta = cliente.get(RUTA, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 404 and respuesta.json()["code"] == "expediente_inexistente"
    assert respuesta.headers["cache-control"] == "no-store"
    assert respuesta.headers["content-type"] == "application/problem+json"


# ============================================================================= espejo REST de las tools (E3, E7, E11)

BASE = "/v1/integracion"
RUTA_EXPEDIENTE = f"{BASE}/expedientes/{NUMERO}"
RUTA_REPORTES = f"{BASE}/reportes"
RUTA_DECISIONES = f"{BASE}/expedientes/{NUMERO}/decisiones"
RUTA_ESTADISTICAS = f"{BASE}/estadisticas"
CATALOGO = {
    "api_key_invalida",
    "scope_insuficiente",
    "expediente_inexistente",
    "decision_estado_invalido",
    "limite_llamadas",
    "validador_invalido",
    "contrato_invalido",
    "decision_autoevaluacion",
    "error_interno",
}
APROBAR = {"accion": "aprobar", "motivo": "Evidencia clara y suficiente", "codigo_confirmado": "C.02"}
RECHAZAR = {"accion": "rechazar", "motivo": "La foto no muestra la infraccion", "categoria_motivo": "no_es_infraccion"}
PROHIBIDAS = ("vi al vecino", "ABC123", "6.2442", "-75.5812", "motivo privado", str(d.UID), str(d.OTRO_UID))


def con_scopes(mundo, *scopes: str) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="innti", scopes=frozenset(scopes))


def filas_de(mundo, accion: str):  # noqa: ANN001, ANN201
    return [r for r in mundo.servicio.auditorias if r.accion == accion]


def problema(respuesta, estado: int, code: str) -> dict:  # noqa: ANN001
    assert respuesta.status_code == estado, respuesta.text
    assert respuesta.headers["content-type"] == "application/problem+json"
    assert respuesta.headers["cache-control"] == "no-store"
    cuerpo = respuesta.json()
    assert cuerpo["code"] == code and code in CATALOGO
    assert "Traceback" not in respuesta.text and "psycopg" not in respuesta.text
    return cuerpo


def fila_expediente(**cambios) -> dict:
    fila = {
        "reporte_id": str(d.REPORTE_ID),
        "numero_expediente": NUMERO,
        "estado": "aprobado",
        "ciudad": "Medellín",
        "recibido_en": "2026-09-15T10:00:31.123456+00:00",
        "capturado_en": "2026-09-15T04:59:59-05:00",
        "latitud": 6.2442,
        "longitud": -75.5812,
        "autor_id": str(d.UID),
        "descripcion_ciudadano": "vi al vecino",
        "analisis": {"version": 1, "estado": "completado", "origen_dato": "real"},
        "clasificacion": {"fuente": "humano", "codigo": "C.02", "literal": None, "confianza": 1},
        "score": {
            "score": 72.5,
            "decision_umbral": "revisar",
            "umbral_bajo": 40,
            "umbral_alto": 80,
            "revision_sugerida": False,
            "calculado_en": "2026-09-15T10:02:10+00:00",
        },
        "vehiculo": {"tipo": "carro", "placa": "ABC123", "placa_legible": True},
        "decision": {
            "accion": "aprobar",
            "codigo_confirmado": "C.02",
            "categoria_motivo": None,
            "via": "backoffice",
            "creado_en": "2026-09-15T11:00:59+00:00",
            "motivo": "motivo privado del validador",
            "validador_id": str(d.OTRO_UID),
        },
        "evidencias": [
            {"id": str(d.EVIDENCIA_ID), "tipo": "original", "orden": 1, "sha256": "aa" * 32, "purgada": False}
        ],
        "cadena": {"integra": True, "eventos": 9, "hash_cabeza": d.HASH_EVENTO},
    }
    fila.update(cambios)
    return fila


# ----------------------------------------------------------------------------- GET /expedientes/{numero} (E1–E3)


def test_e11_expediente_minimizado_sin_cache_y_auditado(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "expedientes:leer")
    mundo.servicio.expediente_int = fila_expediente()
    respuesta = cliente.get(RUTA_EXPEDIENTE, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.headers["cache-control"] == "no-store"
    cuerpo = respuesta.json()
    assert cuerpo["vehiculo"]["placa"] == "ABC***" and cuerpo["ubicacion"] is None
    assert cuerpo["recibido_en"] == "2026-09-15T10:00Z"
    assert not any(valor in respuesta.text for valor in PROHIBIDAS)
    assert d.API_KEY not in respuesta.text
    [fila] = filas_de(mundo, "integracion.expediente_consultado")
    assert (fila.resultado, fila.cliente_integracion_id, fila.actor_id) == ("ok", d.CLIENTE_ID, None)


def test_e11_datos_personales_solo_con_su_scope(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "expedientes:leer", "datos_personales:leer")
    mundo.servicio.expediente_int = fila_expediente()
    cuerpo = cliente.get(RUTA_EXPEDIENTE, headers=da.bearer(d.API_KEY)).json()
    assert cuerpo["vehiculo"]["placa"] == "ABC123"
    assert cuerpo["ubicacion"] == {"lat": 6.2442, "lon": -75.5812}


def test_e3_sin_scope_es_403_auditado_sin_base(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "integridad:verificar")
    problema(cliente.get(RUTA_EXPEDIENTE, headers=da.bearer(d.API_KEY)), 403, "scope_insuficiente")
    assert "expediente_integracion" not in mundo.servicio.llamadas
    assert [f.resultado for f in filas_de(mundo, "integracion.expediente_consultado")] == ["scope_insuficiente"]


def test_e3_numero_fuera_de_patron_es_422_auditado_con_el_cliente(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "expedientes:leer")
    problema(cliente.get(f"{BASE}/expedientes/QTP-26-1", headers=da.bearer(d.API_KEY)), 422, "contrato_invalido")
    assert "expediente_integracion" not in mundo.servicio.llamadas
    [fila] = filas_de(mundo, "integracion.expediente_consultado")
    assert (fila.resultado, fila.cliente_integracion_id) == ("contrato_invalido", d.CLIENTE_ID)


def test_e3_expediente_inexistente_es_404(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "expedientes:leer")
    mundo.servicio.expediente_int = None
    cuerpo = problema(cliente.get(RUTA_EXPEDIENTE, headers=da.bearer(d.API_KEY)), 404, "expediente_inexistente")
    assert cuerpo["instance"] == RUTA_EXPEDIENTE
    assert [f.resultado for f in filas_de(mundo, "integracion.expediente_consultado")] == ["expediente_inexistente"]


def test_e3_api_key_invalida_es_401_auditada_con_la_accion_de_la_ruta(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = cliente.get(RUTA_EXPEDIENTE, headers=da.bearer("qtp_corta"))
    problema(respuesta, 401, "api_key_invalida")
    assert respuesta.headers["www-authenticate"] == "Bearer"
    assert [(f.resultado, f.cliente_integracion_id) for f in filas_de(mundo, "integracion.expediente_consultado")] == [
        ("api_key_invalida", None)
    ]
    problema(cliente.get(RUTA_EXPEDIENTE), 401, "api_key_invalida")


def test_e3_fallo_de_la_base_es_error_interno_sin_trazas(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "expedientes:leer")
    mundo.servicio.expediente_int = RuntimeError("psycopg OperationalError: host 10.0.0.1")
    respuesta = cliente.get(RUTA_EXPEDIENTE, headers=da.bearer(d.API_KEY))
    problema(respuesta, 502, "error_interno")
    assert "10.0.0.1" not in respuesta.text


# ----------------------------------------------------------------------------- GET /reportes (E4)


def fila_listado(n: int) -> dict:
    return {
        "id": f"00000000-0000-4000-8000-{n:012d}",
        "numero_expediente": f"QTP-2026-{n:06d}",
        "estado": "en_revision",
        "ciudad": "Medellín",
        "recibido_en": datetime(2026, 9, 15, 10, 0, n, 123456, tzinfo=UTC),
        "codigo_infraccion": "C.14",
        "score": 55.0,
        "decision_umbral": "revisar",
        "placa": "ABC123",
    }


def test_e11_listado_con_filtros_y_cursor(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "expedientes:leer")
    mundo.servicio.filas_listado = [fila_listado(n) for n in (3, 2, 1)]
    parametros = {
        "estado": ["en_revision", "aprobado"],
        "ciudad": "Medellín",
        "desde": "2026-09-01T00:00:00Z",
        "hasta": "2026-09-30T00:00:00-05:00",
        "codigo_infraccion": "C.14",
        "limite": "2",
    }
    respuesta = cliente.get(RUTA_REPORTES, params=parametros, headers=da.bearer(d.API_KEY))
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.headers["cache-control"] == "no-store"
    cuerpo = respuesta.json()
    assert [i["numero_expediente"] for i in cuerpo["items"]] == ["QTP-2026-000003", "QTP-2026-000002"]
    assert cuerpo["limite"] == 2 and cuerpo["siguiente_cursor"].endswith("|00000000-0000-4000-8000-000000000002")
    assert "ABC123" not in respuesta.text
    _, filtros, limite, posicion = next(c for c in mundo.servicio.consultas if c[0] == "listar_reportes")
    assert filtros.estados == ("en_revision", "aprobado") and filtros.ciudad == "Medellín"
    assert filtros.codigo_infraccion == "C.14" and filtros.desde == datetime(2026, 9, 1, tzinfo=UTC)
    assert (limite, posicion) == (3, None)

    siguiente = cliente.get(RUTA_REPORTES, params={"cursor": cuerpo["siguiente_cursor"]}, headers=da.bearer(d.API_KEY))
    assert siguiente.status_code == 200, siguiente.text
    _, _, limite, posicion = [c for c in mundo.servicio.consultas if c[0] == "listar_reportes"][-1]
    assert limite == 21 and str(posicion.id) == "00000000-0000-4000-8000-000000000002"
    assert [f.resultado for f in filas_de(mundo, "integracion.reportes_listados")] == ["ok", "ok"]


@pytest.mark.parametrize(
    "parametros",
    [
        {"limite": "0"},
        {"limite": "101"},
        {"estado": "archivado"},
        {"codigo_infraccion": "Z.99"},
        {"desde": "ayer"},
        {"desde": "2026-09-01T00:00:00"},
        {"desde": "2026-09-30T00:00:00Z", "hasta": "2026-09-01T00:00:00Z"},
        {"cursor": "no-es-un-cursor"},
    ],
)
def test_e4_entradas_invalidas_son_422_auditadas(cliente: TestClient, mundo, parametros: dict) -> None:  # noqa: ANN001
    con_scopes(mundo, "expedientes:leer")
    problema(cliente.get(RUTA_REPORTES, params=parametros, headers=da.bearer(d.API_KEY)), 422, "contrato_invalido")
    assert "listar_reportes" not in mundo.servicio.llamadas
    [fila] = filas_de(mundo, "integracion.reportes_listados")
    assert (fila.resultado, fila.cliente_integracion_id) == ("contrato_invalido", d.CLIENTE_ID)


def test_e4_listado_sin_scope(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "estadisticas:leer")
    problema(cliente.get(RUTA_REPORTES, headers=da.bearer(d.API_KEY)), 403, "scope_insuficiente")


# ----------------------------------------------------------------------------- GET /estadisticas (E5)


def datos_estadisticas() -> dict:
    return {
        "cobertura": {
            "corridas_totales": 10,
            "corridas_reales": 8,
            "corridas_simuladas": 2,
            "pct_real": 80.0,
            "contextos_simulados": 1,
        },
        "metricas": {
            "fraude": [],
            "clasificacion": [],
            "ocr": {"muestras": 0, "aciertos": 0, "exactitud": None},
            "latencias": [],
            "integridad": {"reportes": 10, "integros": 10, "pct_integros": 100.0},
            "guardrails": {
                "muestras": 0,
                "detectadas": 0,
                "tasa_deteccion": None,
                "clasificaciones_desviadas": 0,
                "tasa_desviacion": None,
                "texto_en_imagen": 0,
            },
        },
        "conteos": {"por_estado": [{"estado": "aprobado", "total": 3}], "por_codigo": [{"codigo": "C.02", "total": 3}]},
    }


def test_e11_estadisticas_reales_por_defecto_y_simuladas_sin_metricas(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "estadisticas:leer")
    mundo.servicio.datos_estadisticas = datos_estadisticas()
    real = cliente.get(RUTA_ESTADISTICAS, headers=da.bearer(d.API_KEY))
    assert real.status_code == 200, real.text
    assert real.headers["cache-control"] == "no-store"
    assert real.json()["origen"] == "real" and real.json()["metricas"]["integridad"]["pct_integros"] == 100.0
    simulado = cliente.get(RUTA_ESTADISTICAS, params={"origen": "simulado"}, headers=da.bearer(d.API_KEY))
    assert simulado.status_code == 200 and simulado.json()["metricas"] is None
    assert [c[1] for c in mundo.servicio.consultas if c[0] == "estadisticas"] == ["real", "simulado"]


def test_e5_origen_desconocido_y_sin_scope(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    con_scopes(mundo, "estadisticas:leer")
    problema(cliente.get(RUTA_ESTADISTICAS, params={"origen": "mixto"}, headers=da.bearer(d.API_KEY)), 422, "contrato_invalido")
    assert [f.resultado for f in filas_de(mundo, "integracion.estadisticas_consultadas")] == ["contrato_invalido"]
    con_scopes(mundo, "expedientes:leer")
    problema(cliente.get(RUTA_ESTADISTICAS, headers=da.bearer(d.API_KEY)), 403, "scope_insuficiente")


# ----------------------------------------------------------------------------- POST /expedientes/{numero}/decisiones (E6–E8)


def base_mcp(repetida: bool = False) -> DecisionIntegracionBase:
    return DecisionIntegracionBase(
        decision_id=d.DECISION_ID,
        creado_en=d.AHORA,
        estado_reporte="aprobado",
        evento=EventoCustodia(id=41, secuencia=7, hash=d.HASH_EVENTO),
        repetida=repetida,
    )


@pytest.fixture
def decisiones(mundo):  # noqa: ANN001, ANN201
    con_scopes(mundo, "expedientes:decidir")
    mundo.servicio.reporte_por_numero = d.REPORTE_ID
    mundo.servicio.decision_mcp = base_mcp()
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    return mundo


def cabeceras(jwt: str | None = None, *, ref: str | None = "innti-op-7") -> dict[str, str]:
    salida = da.bearer(d.API_KEY)
    if jwt is not None:
        salida["Qtpillo-Validador"] = f"Bearer {jwt}"
    if ref is not None:
        salida["Qtpillo-Validador-Ref"] = ref
    return salida


def test_e11_decision_con_dos_identidades_es_201(cliente: TestClient, decisiones) -> None:  # noqa: ANN001
    jwt = da.token()
    respuesta = cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(jwt))
    assert respuesta.status_code == 201, respuesta.text
    assert respuesta.headers["cache-control"] == "no-store"
    cuerpo = respuesta.json()
    assert cuerpo["repetida"] is False and cuerpo["numero_expediente"] == NUMERO
    assert cuerpo["custodia"] == {"evento_id": 41, "secuencia": 7, "hash": d.HASH_EVENTO}
    assert "clave_firma_id" not in cuerpo and "sello_id" not in cuerpo
    llamada = next(c for c in decisiones.servicio.consultas if c[0] == "registrar_decision_mcp")
    usuario, reporte_id, solicitud, cliente_id = llamada[1:]
    assert (usuario.uid, reporte_id, solicitud, cliente_id) == (d.UID, d.REPORTE_ID, APROBAR, d.CLIENTE_ID)
    [fila] = filas_de(decisiones, "integracion.decision_registrada")
    assert (fila.resultado, fila.actor_id, fila.cliente_integracion_id) == ("ok", d.UID, d.CLIENTE_ID)
    assert fila.detalle["validador_ref"] == "innti-op-7"
    assert (fila.reporte_id, fila.objeto_tipo, fila.objeto_id) == (d.REPORTE_ID, "decision", d.DECISION_ID)
    assert fila.detalle["evento_id"] == 41 and fila.detalle["sello_id"] == str(d.SELLO_ID)
    textos = str([r.detalle for r in decisiones.servicio.auditorias])
    assert jwt not in textos and APROBAR["motivo"] not in textos and d.API_KEY not in textos
    assert jwt not in respuesta.text


def test_e8_decision_repetida_es_200_sin_firma(cliente: TestClient, decisiones) -> None:  # noqa: ANN001
    decisiones.servicio.decision_mcp = base_mcp(repetida=True)
    respuesta = cliente.post(RUTA_DECISIONES, json=RECHAZAR, headers=cabeceras(da.token(), ref=None))
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["repetida"] is True and respuesta.json()["accion"] == "rechazar"
    assert decisiones.servicio.firmas == [] and "solicitar_sello" not in decisiones.servicio.llamadas


@pytest.mark.parametrize(
    "jwt",
    [
        None,
        "no-es-un-jwt",
        da.token(anonimo=True),
        da.token(exp=1),
        da.token(clave=da.PEM_PRIVADA_AJENA),
        da.token(aud="otra"),
    ],
    ids=["ausente", "mal_formado", "anonimo", "vencido", "firma_ajena", "audiencia"],
)
def test_e7_sin_validador_valido_no_hay_decision(cliente: TestClient, decisiones, jwt: str | None) -> None:  # noqa: ANN001
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(jwt)), 403, "validador_invalido")
    assert "registrar_decision_mcp" not in decisiones.servicio.llamadas
    [fila] = filas_de(decisiones, "integracion.decision_registrada")
    assert (fila.resultado, fila.cliente_integracion_id) == ("validador_invalido", d.CLIENTE_ID)


def test_e7_esquema_distinto_de_bearer_en_qtpillo_validador(cliente: TestClient, decisiones) -> None:  # noqa: ANN001
    salida = cabeceras()
    salida["Qtpillo-Validador"] = da.token()
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=salida), 403, "validador_invalido")


def test_e7_validador_ref_no_sustituye_al_jwt(cliente: TestClient, decisiones) -> None:  # noqa: ANN001
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(None, ref=str(d.UID))), 403, "validador_invalido")


def test_e7_sin_scope_decidir(cliente: TestClient, decisiones) -> None:  # noqa: ANN001
    con_scopes(decisiones, "expedientes:leer")
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(da.token())), 403, "scope_insuficiente")
    assert "registrar_decision_mcp" not in decisiones.servicio.llamadas


@pytest.mark.parametrize(
    "cuerpo",
    [
        {"accion": "devolver", "motivo": "Falta una foto del vehiculo"},
        {"accion": "aprobar", "motivo": "corto", "codigo_confirmado": "C.02"},
        {**APROBAR, "validador_id": str(d.OTRO_UID)},
    ],
    ids=["devolver", "motivo_corto", "campo_ajeno"],
)
def test_e7_cuerpo_fuera_de_contrato_es_422_auditado(cliente: TestClient, decisiones, cuerpo: dict) -> None:  # noqa: ANN001
    problema(cliente.post(RUTA_DECISIONES, json=cuerpo, headers=cabeceras(da.token())), 422, "contrato_invalido")
    assert "registrar_decision_mcp" not in decisiones.servicio.llamadas
    assert [f.resultado for f in filas_de(decisiones, "integracion.decision_registrada")] == ["contrato_invalido"]


def test_e7_validador_ref_fuera_de_forma_es_422(cliente: TestClient, decisiones) -> None:  # noqa: ANN001
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(da.token(), ref="x" * 81)), 422, "contrato_invalido")
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(da.token(), ref="con espacio")), 422, "contrato_invalido")


@pytest.mark.parametrize(
    "de_la_base,estado,code",
    [
        ("decision_estado_invalido", 409, "decision_estado_invalido"),
        ("decision_autoevaluacion", 403, "decision_autoevaluacion"),
        ("decision_no_autorizada", 403, "validador_invalido"),
        ("reporte_no_encontrado", 404, "expediente_inexistente"),
        ("base_datos_no_disponible", 502, "error_interno"),
    ],
)
def test_e7_errores_de_la_base_por_estado_http(cliente: TestClient, decisiones, de_la_base, estado, code) -> None:  # noqa: ANN001
    decisiones.servicio.decision_mcp = ErrorDominio(de_la_base, "conflicto")
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(da.token())), estado, code)


def test_e7_expediente_sin_reporte_es_404(cliente: TestClient, decisiones) -> None:  # noqa: ANN001
    decisiones.servicio.reporte_por_numero = None
    problema(cliente.post(RUTA_DECISIONES, json=APROBAR, headers=cabeceras(da.token())), 404, "expediente_inexistente")


def test_e11_cors_admite_las_cabeceras_del_validador(cliente: TestClient) -> None:
    respuesta = cliente.options(
        RUTA_DECISIONES,
        headers={
            "Origin": da.ORIGEN_PERMITIDO,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "authorization, content-type, qtpillo-validador, qtpillo-validador-ref",
        },
    )
    assert respuesta.status_code == 200, respuesta.text
    permitidas = respuesta.headers["access-control-allow-headers"].lower()
    assert "qtpillo-validador" in permitidas and "qtpillo-validador-ref" in permitidas
