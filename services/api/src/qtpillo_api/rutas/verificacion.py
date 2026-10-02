"""`GET /v1/verificar/{numero_expediente}`: verificación pública sin datos personales (`verificar_expediente()` como `qtpillo_api`).

Pública y sin credencial, así que antes de la base pasa por dos frenos en memoria del proceso:

1. `LimitadorVerificacion` por dirección (`seguridad.red.ip_de`) y por todo el proceso: 429 `limite_verificacion` con
   `Retry-After`. Cada consulta cuenta, también la que responde la caché.
2. `CacheCorta` por número de expediente durante `QTPILLO_API_VERIFICACION_CACHE_SEGUNDOS` (30 por defecto): guarda
   solo el resultado ya validado contra `verificacion_expediente.v1` (público, sin placa, autor ni ubicación), nunca un
   error. Dentro de ese plazo la respuesta puede no reflejar un evento recién emitido y la consulta repetida no abre
   otra transacción. La respuesta conserva `Cache-Control: no-store`: la caché es del proceso, no del navegador.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Path, Request
from fastapi.responses import JSONResponse

from qtpillo_contratos import VerificacionExpedienteV1
from qtpillo_dominio.casos_uso.verificacion import PATRON_EXPEDIENTE, verificar_expediente
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_api.dependencias import ServicioPeticion
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio
from qtpillo_api.seguridad.cache import CacheCorta
from qtpillo_api.seguridad.limites import LimitadorVerificacion
from qtpillo_api.seguridad.red import ip_de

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
    responses=respuestas_problema(404, 422, 429, 500, 502),
    openapi_extra={"security": []},
)
def verificar_expediente_http(numero_expediente: NumeroExpediente, request: Request, servicio: ServicioPeticion) -> JSONResponse:
    limitador: LimitadorVerificacion = request.app.state.limitador_verificacion
    cache: CacheCorta[VerificacionExpedienteV1] = request.app.state.cache_verificacion
    limitador.admitir(f"ip:{ip_de(request)}")
    verificacion = cache.obtener(numero_expediente)
    if verificacion is None:
        try:
            verificacion = verificar_expediente(numero_expediente, servicio=servicio)
        except ErrorDominio as exc:
            raise desde_error_dominio(exc, **AJUSTES_SALIDA) from exc
        cache.guardar(numero_expediente, verificacion)
    return json_contrato(verificacion, 200, {"Cache-Control": "no-store"})


__all__ = ["AJUSTES_SALIDA", "NumeroExpediente", "router"]
