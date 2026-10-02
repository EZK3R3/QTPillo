"""`GET /v1/reportes/{reporte_id}/ficha-integrada` (DA-96): ficha RUNT y SIMIT del vehículo objetivo para el personal.

Solo validación y administración (rol de `perfiles` leído con el JWT); la placa sale del vehículo objetivo del
expediente, nunca de un parámetro. El caso de uso `consultar_ficha_integrada` audita cada desenlace en `auditoria_log`
sin datos de la ficha. Toda respuesta de la ruta, también los errores del caso de uso, lleva `Cache-Control: no-store`;
nada de la ficha se guarda.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from qtpillo_contratos import FichaIntegradaV1
from qtpillo_dominio.casos_uso.ficha_integrada import consultar_ficha_integrada
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_api.dependencias import AdaptadoresApp, ServicioPeticion, UsuarioActual
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio

router = APIRouter(prefix="/reportes", tags=["reportes"])
SIN_CACHE = {"Cache-Control": "no-store"}
DESCRIPCIONES_FICHA = {
    401: "Credencial ausente o invalida (token_invalido).",
    403: "La ficha exige rol de validacion o administracion; la ciudadania y las sesiones anonimas nunca la reciben (no_autorizado).",
    404: "El reporte no existe o la sesion no lo puede ver (reporte_no_encontrado).",
    422: "reporte_id no es un uuid (contrato_invalido).",
    502: "Base de datos no disponible o ficha fuera de contrato (base_datos_no_disponible | respuesta_invalida).",
    503: "El JWKS del proyecto no respondio (autenticacion_no_disponible); cabecera Retry-After en segundos.",
}


@router.get(
    "/{reporte_id}/ficha-integrada",
    response_model=FichaIntegradaV1,
    summary="Ficha integrada del vehiculo objetivo (RUNT y SIMIT) para validacion y administracion",
    description=(
        "Registro del vehiculo, propietario, licencia del propietario y estado de cuenta SIMIT del vehiculo objetivo "
        "del expediente (ficha_integrada.v1). La placa sale del expediente; sin placa legible responde estado "
        "sin_placa sin consultar ninguna fuente. Con el proveedor simulado, simulado = true y cada fuente declara "
        "modo simulado: todos los datos son inventados. Se compone en cada consulta, no se guarda y cada consulta "
        "queda en auditoria_log sin datos de la ficha. Cache-Control: no-store."
    ),
    operation_id="obtenerFichaIntegrada",
    responses=respuestas_problema(401, 403, 404, 422, 502, 503, descripciones=DESCRIPCIONES_FICHA),
)
def obtener_ficha_integrada(
    reporte_id: UUID,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> JSONResponse:
    try:
        if adaptadores.lector_ficha is None or adaptadores.registros is None:
            raise ErrorDominio("base_datos_no_disponible", "dependencia")
        ficha = consultar_ficha_integrada(
            usuario,
            reporte_id,
            lector=adaptadores.lector_ficha,
            proveedor=adaptadores.registros,
            reloj=adaptadores.reloj,
            auditor=servicio,
        )
    except ErrorDominio as exc:
        problema = desde_error_dominio(exc)
        problema.cabeceras.update(SIN_CACHE)
        problema.headers = problema.cabeceras
        raise problema from exc
    return json_contrato(ficha, 200, SIN_CACHE)


__all__ = ["DESCRIPCIONES_FICHA", "SIN_CACHE", "router"]
