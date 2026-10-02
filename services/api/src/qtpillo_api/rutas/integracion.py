"""`/v1/integracion/*`: espejo REST de las herramientas MCP sobre `packages/dominio` (DA-51), con api key y auditoría.

| ruta | scope | caso de uso | éxito |
|---|---|---|---|
| `GET /expedientes/{numero_expediente}` | `expedientes:leer` | `consultar_expediente` | 200 `expediente_integracion.v1` |
| `GET /reportes` | `expedientes:leer` | `listar_reportes` | 200 `listado_reportes.v1` |
| `POST /expedientes/{numero_expediente}/decisiones` | `expedientes:decidir` + `Qtpillo-Validador` | `decidir_integracion` | 201, 200 si `repetida` |
| `GET /expedientes/{numero_expediente}/integridad` | `integridad:verificar` | `verificar_integridad_integracion` | 200 `verificacion_expediente.v1` |
| `GET /estadisticas` | `estadisticas:leer` | `estadisticas` | 200 `estadisticas_integracion.v1` |

`RutaIntegracion` envuelve cada operación: fija la acción que audita `cliente_actual` si la api key falla, audita
también las entradas que FastAPI rechaza antes del caso de uso, traduce los errores a `problema.v1` con los códigos
del catálogo y añade `Cache-Control: no-store` a toda respuesta, también a las de error.

Un cliente autenticado deja una fila por invocación. Sin cliente (sin api key, mal formada o desconocida, o un cuerpo
que FastAPI rechaza antes de autenticar) el rechazo pasa por `seguridad/rechazos.py`: 429 `limite_llamadas` si la
dirección agotó sus rechazos y, si no, fila solo para el primero de cada (dirección, `code`) por ventana, con la
cuenta de los demás en `detalle.rechazos_agregados`. La fila de una entrada rechazada se escribe en el threadpool:
el manejador es `async` y una escritura síncrona en la base bloquearía el event loop de todo el proceso.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Coroutine
from datetime import datetime
from typing import Annotated, Any

from fastapi import APIRouter, Header, Query, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException as StarletteHTTPException

from qtpillo_contratos import (
    DecisionIntegracionV1,
    DecisionSolicitudV1,
    EstadisticasIntegracionV1,
    ExpedienteIntegracionV1,
    ListadoReportesV1,
    VerificacionExpedienteV1,
)
from qtpillo_contratos.listado_reportes_v1 import Item as ItemListado
from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.casos_uso.integracion import (
    ACCION_DECISION,
    ACCION_ESTADISTICAS,
    ACCION_EXPEDIENTE,
    ACCION_INTEGRIDAD,
    ACCION_LISTADO,
    LIMITE_MAXIMO,
    LIMITE_POR_DEFECTO,
    PATRON_VALIDADOR_REF,
    FiltrosListado,
    al_catalogo,
    consultar_expediente,
    decidir_integracion,
    estadisticas,
    listar_reportes,
    verificar_integridad_integracion,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import RegistroAuditoria

from qtpillo_api.dependencias import (
    AdaptadoresApp,
    ClienteActual,
    ServicioPeticion,
    ValidadorOpcional,
    adaptadores_de,
    servicio_de,
)
from qtpillo_api.rutas.comun import DESCRIPCIONES, DESCRIPCIONES_INTEGRACION, json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import (
    ProblemaHttp,
    desde_error_dominio,
    errores_desde_validacion,
    respuesta_problema,
)
from qtpillo_api.rutas.verificacion import NumeroExpediente
from qtpillo_api.seguridad.rechazos import comprobar_bloqueo, rechazar

_log = logging.getLogger("qtpillo_api.integracion")

CABECERA_VALIDADOR_REF = "Qtpillo-Validador-Ref"
NO_STORE = "no-store"
PATRON_CODIGO_INFRACCION = r"^[A-H][.][0-9]{2}$"
MAX_ESTADOS = 10
ACCIONES_POR_OPERACION: dict[str, str] = {
    "consultarExpedienteIntegracion": ACCION_EXPEDIENTE,
    "listarReportesIntegracion": ACCION_LISTADO,
    "registrarDecisionIntegracion": ACCION_DECISION,
    "verificarIntegridadIntegracion": ACCION_INTEGRIDAD,
    "estadisticasIntegracion": ACCION_ESTADISTICAS,
    # Avisos salientes (`rutas/avisos.py`), que también usan `RutaIntegracion`.
    "mockAvisoSaliente": "integracion.aviso_mock_recibido",
    "listarAvisosSalientes": "integracion.avisos_listados",
    "conteosAvisosSalientes": "integracion.avisos_contados",
    "estadisticasAvisosSalientes": "integracion.avisos_estadisticas_consultadas",
    "historialAvisoSaliente": "integracion.aviso_historial_consultado",
    "enviarAvisosMasivo": "integracion.avisos_envio_masivo",
    "enviarAvisoSaliente": "integracion.aviso_enviado_manual",
    "reintentarAvisoSaliente": "integracion.aviso_reintentado_manual",
}
# La ruta de integridad conserva los textos de la verificación pública; su 429 es el de los rechazos de integración.
DESCRIPCIONES_INTEGRIDAD = {**DESCRIPCIONES, 429: DESCRIPCIONES_INTEGRACION[429]}
# Tipos de los parámetros tomados de los contratos generados, no redefinidos aquí.
EstadoReporte = ItemListado.model_fields["estado"].annotation
OrigenEstadisticas = EstadisticasIntegracionV1.model_fields["origen"].annotation


def _auditar_entrada_invalida(request: Request, accion: str) -> None:
    """Entrada rechazada por FastAPI antes del caso de uso, sin datos de entrada: con cliente autenticado, la fila de
    esta invocación; sin él (p. ej. un JSON roto, que FastAPI rechaza antes de las dependencias), un rechazo más de la
    dirección, con fila solo si `RegistroRechazos` lo decide."""
    cliente = getattr(request.state, "cliente_integracion", None)
    servicio = servicio_de(request, adaptadores_de(request))
    registro = RegistroAuditoria(
        accion=accion,
        actor_tipo="integracion",
        resultado="contrato_invalido",
        cliente_integracion_id=getattr(cliente, "id", None),
    )
    if cliente is None:
        rechazar(request, servicio, registro)
    else:
        auditar_sin_fallar(servicio, registro)


class RutaIntegracion(APIRoute):
    """Operación de integración: acción auditada, errores del catálogo en `problema.v1` y `Cache-Control: no-store`."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        original = super().get_route_handler()
        accion = ACCIONES_POR_OPERACION.get(self.operation_id or "", ACCION_INTEGRIDAD)

        async def manejador(request: Request) -> Response:
            request.state.accion_integracion = accion
            try:
                respuesta = await original(request)
            except ProblemaHttp as exc:
                respuesta = respuesta_problema(request, exc)
            except ErrorDominio as exc:
                respuesta = respuesta_problema(request, desde_error_dominio(exc))
            except RequestValidationError as exc:
                try:
                    if getattr(request.state, "cliente_integracion", None) is None:
                        comprobar_bloqueo(request, accion)
                    await run_in_threadpool(_auditar_entrada_invalida, request, accion)
                    errores = errores_desde_validacion(exc.errors(), desde_peticion=True)
                    respuesta = respuesta_problema(request, ProblemaHttp(422, "contrato_invalido", errores=errores))
                except ProblemaHttp as bloqueo:
                    respuesta = respuesta_problema(request, bloqueo)
            except StarletteHTTPException:
                raise
            except Exception as exc:  # noqa: BLE001 — sin trazas hacia el integrador; el log no lleva valores
                _log.error("error interno en %s %s: %s", request.method, request.url.path, type(exc).__name__)
                respuesta = respuesta_problema(request, ProblemaHttp(500, "error_interno"))
            respuesta.headers["Cache-Control"] = NO_STORE
            return respuesta

        return manejador


def problema_integridad(exc: ErrorDominio) -> ProblemaHttp:
    """Error de la ruta de integridad en el catálogo cerrado, como la tool MCP `verificar_integridad`.

    Los códigos de la verificación pública y de la base (`reporte_no_encontrado`, `respuesta_invalida`,
    `base_datos_no_disponible`…) pasan por `al_catalogo`; el estado HTTP sale del tipo del catálogo.
    """
    return desde_error_dominio(al_catalogo(exc))


router = APIRouter(prefix="/integracion", tags=["integracion"], route_class=RutaIntegracion)


@router.get(
    "/expedientes/{numero_expediente}",
    response_model=ExpedienteIntegracionV1,
    summary="Expediente minimizado para un cliente de integracion (scope expedientes:leer)",
    description=(
        "Estado, clasificacion vigente, score con banda, decision vigente sin motivo ni validador, evidencias con "
        "sha256 y estado de la cadena. Nunca devuelve datos personales sin scope: sin datos_personales:leer la placa "
        "sale enmascarada (ABC***) y ubicacion es null."
    ),
    operation_id="consultarExpedienteIntegracion",
    responses=respuestas_problema(401, 403, 404, 422, 429, 500, 502, descripciones=DESCRIPCIONES_INTEGRACION),
)
def consultar_expediente_http(
    numero_expediente: NumeroExpediente, cliente: ClienteActual, servicio: ServicioPeticion, adaptadores: AdaptadoresApp
) -> JSONResponse:
    expediente = consultar_expediente(
        cliente, numero_expediente, servicio=servicio, auditor=servicio, reloj=adaptadores.reloj
    )
    return json_contrato(expediente, status.HTTP_200_OK)


@router.get(
    "/reportes",
    response_model=ListadoReportesV1,
    summary="Listado paginado de expedientes (scope expedientes:leer)",
    description=(
        "Orden recibido_en desc, id desc; solo reportes que llegaron a revision humana; sin placa ni ubicacion. "
        "siguiente_cursor es opaco: se reenvia tal cual en cursor para la pagina siguiente."
    ),
    operation_id="listarReportesIntegracion",
    responses=respuestas_problema(401, 403, 422, 429, 500, 502, descripciones=DESCRIPCIONES_INTEGRACION),
)
def listar_reportes_http(
    cliente: ClienteActual,
    servicio: ServicioPeticion,
    adaptadores: AdaptadoresApp,
    estado: Annotated[
        list[EstadoReporte] | None,  # type: ignore[valid-type]
        Query(max_length=MAX_ESTADOS, description="Estados del reporte; repetir el parametro para varios."),
    ] = None,
    ciudad: Annotated[str | None, Query(min_length=1, max_length=80, description="Ciudad exacta del reporte.")] = None,
    desde: Annotated[
        datetime | None, Query(description="recibido_en >= desde; ISO 8601 con zona horaria.")
    ] = None,
    hasta: Annotated[
        datetime | None, Query(description="recibido_en <= hasta; ISO 8601 con zona horaria.")
    ] = None,
    codigo_infraccion: Annotated[
        str | None, Query(pattern=PATRON_CODIGO_INFRACCION, description="Codigo de la Res. 3027/2010, p. ej. C.02.")
    ] = None,
    limite: Annotated[int, Query(ge=1, le=LIMITE_MAXIMO, description="Tamano de pagina.")] = LIMITE_POR_DEFECTO,
    cursor: Annotated[
        str | None, Query(min_length=1, max_length=120, description="siguiente_cursor de la pagina anterior.")
    ] = None,
) -> JSONResponse:
    filtros = FiltrosListado(
        estados=tuple(estado) if estado else None,
        ciudad=ciudad,
        desde=desde,
        hasta=hasta,
        codigo_infraccion=codigo_infraccion,
    )
    listado = listar_reportes(
        cliente, filtros, limite, cursor, servicio=servicio, auditor=servicio, reloj=adaptadores.reloj
    )
    return json_contrato(listado, status.HTTP_200_OK)


@router.post(
    "/expedientes/{numero_expediente}/decisiones",
    status_code=status.HTTP_201_CREATED,
    response_model=DecisionIntegracionV1,
    summary="Aprueba o rechaza un expediente en nombre de un validador humano (scope expedientes:decidir)",
    description=(
        "Un agente no decide: exige la api key con expedientes:decidir y, en Qtpillo-Validador, el JWT de un validador "
        "humano de QTPillo (rol validador o administrador). Solo accion aprobar o rechazar. La misma persona repitiendo "
        "la misma decision recibe 200 con repetida=true, sin evento ni firma nuevos. Qtpillo-Validador-Ref es una "
        "etiqueta del integrador que solo queda en la auditoria."
    ),
    operation_id="registrarDecisionIntegracion",
    responses={
        200: {
            "model": DecisionIntegracionV1,
            "description": "Decision repetida por la misma persona (repetida=true): la fila existente.",
        },
        **respuestas_problema(401, 403, 404, 409, 413, 422, 429, 500, 502, descripciones=DESCRIPCIONES_INTEGRACION),
    },
)
def registrar_decision_integracion_http(
    numero_expediente: NumeroExpediente,
    solicitud: DecisionSolicitudV1,
    cliente: ClienteActual,
    validador: ValidadorOpcional,
    servicio: ServicioPeticion,
    adaptadores: AdaptadoresApp,
    validador_ref: Annotated[
        str | None,
        Header(
            alias=CABECERA_VALIDADOR_REF,
            max_length=80,
            pattern=PATRON_VALIDADOR_REF.pattern,
            description="Referencia del operador en el sistema integrador; solo viaja a la auditoria.",
        ),
    ] = None,
) -> JSONResponse:
    decision = decidir_integracion(
        cliente,
        validador,
        numero_expediente,
        solicitud,
        validador_ref,
        servicio=servicio,
        firmador=adaptadores.firmador_eventos,
        calendario=adaptadores.calendario,
        reloj=adaptadores.reloj,
        auditor=servicio,
        huella=adaptadores.huella,
    )
    return json_contrato(decision, status.HTTP_200_OK if decision.repetida else status.HTTP_201_CREATED)


@router.get(
    "/expedientes/{numero_expediente}/integridad",
    response_model=VerificacionExpedienteV1,
    summary="Integridad de un expediente para un cliente de integracion (scope integridad:verificar)",
    operation_id="verificarIntegridadIntegracion",
    responses=respuestas_problema(401, 403, 404, 422, 429, 500, 502, descripciones=DESCRIPCIONES_INTEGRIDAD),
)
def verificar_integridad_http(
    numero_expediente: NumeroExpediente, cliente: ClienteActual, servicio: ServicioPeticion
) -> JSONResponse:
    try:
        verificacion = verificar_integridad_integracion(cliente, numero_expediente, servicio=servicio, auditor=servicio)
    except ErrorDominio as exc:
        raise problema_integridad(exc) from exc
    return json_contrato(verificacion, status.HTTP_200_OK)


@router.get(
    "/estadisticas",
    response_model=EstadisticasIntegracionV1,
    summary="Metricas del piloto y conteos por estado y codigo (scope estadisticas:leer)",
    description="Un solo origen por consulta, nunca mezclado: origen=simulado devuelve metricas null.",
    operation_id="estadisticasIntegracion",
    responses=respuestas_problema(401, 403, 422, 429, 500, 502, descripciones=DESCRIPCIONES_INTEGRACION),
)
def estadisticas_http(
    cliente: ClienteActual,
    servicio: ServicioPeticion,
    adaptadores: AdaptadoresApp,
    origen: Annotated[OrigenEstadisticas, Query(description="real (defecto) o simulado.")] = "real",  # type: ignore[valid-type]
) -> JSONResponse:
    resultado = estadisticas(cliente, origen, servicio=servicio, auditor=servicio, reloj=adaptadores.reloj)
    return json_contrato(resultado, status.HTTP_200_OK)


__all__ = ["ACCIONES_POR_OPERACION", "CABECERA_VALIDADOR_REF", "RutaIntegracion", "problema_integridad", "router"]
