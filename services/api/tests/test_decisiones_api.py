"""E4 — `POST /v1/reportes/{id}/decisiones`: 201 con `firma.estado` y `sello.estado`; 401/403/404/409/422/502 sin firma ni sello."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_contratos import DecisionRegistradaV1
from qtpillo_dominio.errores import ErrorDominio

RUTA = f"/v1/reportes/{d.REPORTE_ID}/decisiones"
SOLICITUD = {"accion": "aprobar", "motivo": "Evidencia clara del vehiculo mal estacionado.", "codigo_confirmado": "C.02"}


def test_201_firmada_y_sello_pendiente(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.decision = d.decision_base("aprobado")
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    respuesta = cliente.post(RUTA, json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201, respuesta.text
    registrada = DecisionRegistradaV1.model_validate(respuesta.json())
    assert registrada.accion == "aprobar" and registrada.estado_reporte == "aprobado"
    assert registrada.custodia.evento_id == 41 and registrada.custodia.secuencia == 7 and registrada.custodia.hash == d.HASH_EVENTO
    assert registrada.firma.estado == "firmada" and registrada.firma.motivo is None
    assert respuesta.json()["firma"] == {"estado": "firmada", "motivo": None, "clave_firma_id": str(d.CLAVE_FIRMA_ID), "huella": d.HUELLA_CLAVE}
    assert registrada.sello.estado == "pendiente" and registrada.sello.proveedor == "opentimestamps" and registrada.sello.enviado_a_calendario is True
    usuario, reporte_id, solicitud = mundo.servicio.decisiones[0]
    assert usuario.uid == d.UID and reporte_id == d.REPORTE_ID and solicitud == SOLICITUD
    assert mundo.firmador_eventos.mensajes == [d.HASH_EVENTO.encode("ascii")]
    assert mundo.servicio.firmas[0][:2] == (41, d.CLAVE_FIRMA_ID)
    assert mundo.servicio.sellos[0][:3] == (d.REPORTE_ID, d.HASH_EVENTO, b"\x00ots")
    assert {"api.decision_firmada", "api.sello_solicitado"} <= set(mundo.servicio.acciones())


def test_201_filas_de_firma_y_sello_con_reporte_y_objeto(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.decision = d.decision_base("aprobado")
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    respuesta = cliente.post(RUTA, json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201, respuesta.text
    filas = {r.accion: r for r in mundo.servicio.auditorias}
    firma, sello = filas["api.decision_firmada"], filas["api.sello_solicitado"]
    assert (firma.reporte_id, firma.objeto_tipo, firma.objeto_id) == (d.REPORTE_ID, "decision", d.DECISION_ID)
    assert firma.detalle["evento_id"] == 41
    assert (sello.reporte_id, sello.objeto_tipo, sello.objeto_id) == (d.REPORTE_ID, "sello", d.SELLO_ID)
    textos = str([firma.detalle, sello.detalle])
    assert SOLICITUD["motivo"] not in textos and d.HASH_EVENTO not in textos


def test_201_pendiente_sin_clave_y_no_solicitado_sin_calendario(cliente_sin_firma: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.decision = d.decision_base("devuelto")
    cuerpo = {"accion": "devolver", "motivo": "Faltan datos de la ubicacion del vehiculo.", "categoria_motivo": "datos_incompletos"}
    respuesta = cliente_sin_firma.post(RUTA, json=cuerpo, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201, respuesta.text
    registrada = respuesta.json()
    assert registrada["firma"] == {"estado": "pendiente", "motivo": "clave_no_configurada", "clave_firma_id": None, "huella": None}
    assert registrada["sello"] == {"estado": "no_solicitado", "sello_id": None, "proveedor": None, "enviado_a_calendario": False}
    assert mundo.servicio.firmas == [] and mundo.servicio.sellos == []
    assert "api.firma_pendiente" in mundo.servicio.acciones()


def test_201_pendiente_clave_no_registrada(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.decision = d.decision_base("rechazado")
    respuesta = cliente.post(RUTA, json={"accion": "rechazar", "motivo": "No corresponde a una infraccion.", "categoria_motivo": "no_es_infraccion"}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201
    assert respuesta.json()["firma"]["motivo"] == "clave_no_registrada" and respuesta.json()["firma"]["huella"] == d.HUELLA_CLAVE


def test_201_error_de_firma_no_deshace_la_decision(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.decision = d.decision_base("aprobado")
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    mundo.servicio.fallo_firmar = RuntimeError("firma fallida")
    mundo.servicio.fallo_sello = RuntimeError("sello fallido")
    respuesta = cliente.post(RUTA, json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201
    assert respuesta.json()["firma"]["motivo"] == "error_firma" and respuesta.json()["sello"]["estado"] == "no_solicitado"


def test_201_custodia_inmutable_con_evento_ya_firmado_cuenta_como_firmada(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.decision = d.decision_base("aprobado")
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    mundo.servicio.fallo_firmar = ErrorDominio("custodia_inmutable", "conflicto")
    mundo.servicio.firmado_previamente = True
    respuesta = cliente.post(RUTA, json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201 and respuesta.json()["firma"]["estado"] == "firmada"


@pytest.mark.parametrize(
    ("error", "status"),
    [
        (ErrorDominio("decision_sin_identidad", "no_autenticado"), 401),
        (ErrorDominio("decision_no_autorizada", "prohibido"), 403),
        (ErrorDominio("decision_autoevaluacion", "prohibido"), 403),
        (ErrorDominio("reporte_no_encontrado", "no_encontrado"), 404),
        (ErrorDominio("decision_estado_invalido", "conflicto"), 409),
        (ErrorDominio("score_desactualizado", "conflicto"), 409),
        (ErrorDominio("decision_solicitud_invalida", "invalido"), 422),
        (ErrorDominio("contrato_invalido", "invalido"), 422),
        (ErrorDominio("base_datos_no_disponible", "dependencia"), 502),
    ],
)
def test_errores_de_la_base_sin_firma_ni_sello(cliente: TestClient, mundo, error: ErrorDominio, status: int) -> None:  # noqa: ANN001
    mundo.servicio.decision = error
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    respuesta = cliente.post(RUTA, json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == status, respuesta.text
    assert respuesta.json()["code"] == error.code
    assert mundo.servicio.firmas == [] and mundo.servicio.sellos == [] and mundo.calendario.llamadas == []
    if status == 401:
        assert respuesta.headers["www-authenticate"] == "Bearer"


def test_422_contrato_por_if_then_del_esquema(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    respuesta = cliente.post(RUTA, json={"accion": "aprobar", "motivo": "Evidencia clara del vehiculo mal estacionado."}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 422, respuesta.text
    assert respuesta.json()["code"] == "contrato_invalido"
    assert any(e["mensaje"] == "no cumple 'required'" for e in respuesta.json()["errores"])
    assert mundo.servicio.decisiones == []
    respuesta = cliente.post(RUTA, json=SOLICITUD | {"validador_id": str(d.UID)}, headers=da.bearer(da.token()))
    assert respuesta.status_code == 422 and str(d.UID) not in respuesta.text


def test_401_sin_jwt_y_404_reporte_no_uuid(cliente: TestClient, mundo) -> None:  # noqa: ANN001
    assert cliente.post(RUTA, json=SOLICITUD).status_code == 401
    respuesta = cliente.post("/v1/reportes/xyz/decisiones", json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 422 and respuesta.json()["errores"][0]["ruta"] == "$/reporte_id"
    assert mundo.servicio.decisiones == []
