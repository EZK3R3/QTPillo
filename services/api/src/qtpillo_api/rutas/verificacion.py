"""`GET /v1/verificar/{numero_expediente}`: verificación pública sin datos personales (`verificar_expediente()` como `qtpillo_api`)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path
from fastapi.responses import JSONResponse

from qtpillo_contratos import VerificacionExpedienteV1
from qtpillo_dominio.casos_uso.verificacion import PATRON_EXPEDIENTE, verificar_expediente
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_api.dependencias import ServicioPeticion
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio

router = APIRouter(prefix="/verificar", tags=["verificacion"])
AJUSTES_SALIDA = {"codes": {"respuesta_invalida": "contrato_salida_invalido"}, "estados": {"respuesta_invalida": 500}}
NumeroExpediente = Annotated[
    str,
    Path(pattern=PATRON_EXPEDIENTE.pattern, max_length=15, description="Numero publico del expediente, QTP-AAAA-NNNNNN."),
]


@router.get(
    "/{numero_expediente}",
    response_model=VerificacionExpedienteV1,
    summary="Verificacion publica de un expediente",
    operation_id="verificarExpediente",
    responses=respuestas_problema(404, 422, 500, 502),
    openapi_extra={"security": []},
)
def verificar_expediente_http(numero_expediente: NumeroExpediente, servicio: ServicioPeticion) -> JSONResponse:
    try:
        verificacion = verificar_expediente(numero_expediente, servicio=servicio)
    except ErrorDominio as exc:
        raise desde_error_dominio(exc, **AJUSTES_SALIDA) from exc
    return json_contrato(verificacion, 200, {"Cache-Control": "no-store"})


__all__ = ["AJUSTES_SALIDA", "NumeroExpediente", "router"]
