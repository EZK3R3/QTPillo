"""`/v1/integracion/*`: espejo REST de las herramientas MCP sobre `packages/dominio`, con api key y auditoría por llamada."""

from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from qtpillo_contratos import VerificacionExpedienteV1
from qtpillo_dominio.casos_uso.integracion import verificar_integridad_integracion
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_api.dependencias import ClienteActual, ServicioPeticion
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio
from qtpillo_api.rutas.verificacion import AJUSTES_SALIDA, NumeroExpediente

router = APIRouter(prefix="/integracion", tags=["integracion"])


@router.get(
    "/expedientes/{numero_expediente}/integridad",
    response_model=VerificacionExpedienteV1,
    summary="Integridad de un expediente para un cliente de integracion (scope integridad:verificar)",
    operation_id="verificarIntegridadIntegracion",
    responses=respuestas_problema(401, 403, 404, 422, 500, 502),
)
def verificar_integridad_http(
    numero_expediente: NumeroExpediente, cliente: ClienteActual, servicio: ServicioPeticion
) -> JSONResponse:
    try:
        verificacion = verificar_integridad_integracion(cliente, numero_expediente, servicio=servicio, auditor=servicio)
    except ErrorDominio as exc:
        raise desde_error_dominio(exc, **AJUSTES_SALIDA) from exc
    return json_contrato(verificacion, 200, {"Cache-Control": "no-store"})


__all__ = ["router"]
