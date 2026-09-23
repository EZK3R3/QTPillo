"""Tools de lectura de expedientes: `consultar_expediente` y `listar_reportes` (scope `expedientes:leer`)."""

# Sin `from __future__ import annotations`: FastMCP lee las anotaciones de estas funciones anidadas en tiempo de registro.

from datetime import datetime
from typing import Annotated

from fastmcp import FastMCP
from pydantic import Field
from qtpillo_contratos import ExpedienteIntegracionV1, ListadoReportesV1
from qtpillo_contratos.listado_reportes_v1 import Item as ItemListado
from qtpillo_dominio.casos_uso.integracion import (
    LIMITE_MAXIMO,
    LIMITE_POR_DEFECTO,
    FiltrosListado,
    consultar_expediente,
    listar_reportes,
)
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp.errores import desde_error_dominio
from qtpillo_mcp.herramientas.comun import AVISO_DATO, AVISO_DATOS, LECTURA, Dependencias, NumeroExpediente, esquema_salida

EstadoReporte = ItemListado.model_fields["estado"].annotation
PATRON_CODIGO_INFRACCION = r"^[A-H][.][0-9]{2}$"
MAX_ESTADOS = 10

DESCRIPCION_CONSULTAR = (
    "Devuelve el expediente minimizado de un reporte ciudadano de tránsito (contrato expediente_integracion.v1): "
    "estado, ciudad, fechas al minuto, análisis, clasificación vigente con el código de la Res. 3027/2010, score "
    "anti-fraude con su banda, decisión vigente sin motivo ni validador, evidencias con sha256 y estado de la cadena "
    "de custodia. Scope: expedientes:leer. " + AVISO_DATOS + " Nunca devuelve autor, motivo ni URLs de evidencias. "
    + AVISO_DATO + ' Ejemplo: {"numero_expediente": "QTP-2026-000123"}. '
    "Errores: api_key_invalida, scope_insuficiente, expediente_inexistente, contrato_invalido, limite_llamadas, "
    "error_interno."
)
DESCRIPCION_LISTAR = (
    "Lista expedientes paginados, del más reciente al más antiguo (contrato listado_reportes.v1), con estado, ciudad, "
    "recibido_en, código de infracción, score y banda; nunca placa ni ubicación. Scope: expedientes:leer. Filtros "
    "opcionales combinables; limite 1..100 (defecto 20); para la página siguiente reenviar siguiente_cursor tal cual "
    "en cursor. " + AVISO_DATO + ' Ejemplo: {"estado": ["en_revision"], "ciudad": "Medellín", "limite": 10}. '
    "Errores: api_key_invalida, scope_insuficiente, contrato_invalido, limite_llamadas, error_interno."
)


def registrar(servidor: FastMCP, dependencias: Dependencias) -> None:
    adaptadores = dependencias.adaptadores

    @servidor.tool(
        name="consultar_expediente",
        title="Consultar expediente",
        description=DESCRIPCION_CONSULTAR,
        annotations=LECTURA,
        output_schema=esquema_salida("qtpillo_contratos.expediente_integracion_v1.ExpedienteIntegracionV1"),
        tags={"expedientes:leer"},
    )
    def consultar_expediente_tool(numero_expediente: NumeroExpediente) -> ExpedienteIntegracionV1:
        try:
            return consultar_expediente(
                dependencias.cliente(),
                numero_expediente,
                servicio=adaptadores.servicio,
                auditor=dependencias.auditor(),
                reloj=adaptadores.reloj,
            )
        except ErrorDominio as exc:
            raise desde_error_dominio(exc) from exc

    @servidor.tool(
        name="listar_reportes",
        title="Listar reportes",
        description=DESCRIPCION_LISTAR,
        annotations=LECTURA,
        output_schema=esquema_salida("qtpillo_contratos.listado_reportes_v1.ListadoReportesV1"),
        tags={"expedientes:leer"},
    )
    def listar_reportes_tool(
        estado: Annotated[
            list[EstadoReporte] | None,  # type: ignore[valid-type]
            Field(min_length=1, max_length=MAX_ESTADOS, description="Estados del reporte (uno o varios)."),
        ] = None,
        ciudad: Annotated[str | None, Field(min_length=1, max_length=80, description="Ciudad exacta del reporte.")] = None,
        desde: Annotated[
            datetime | None, Field(description="recibido_en >= desde; ISO 8601 con zona horaria.")
        ] = None,
        hasta: Annotated[
            datetime | None, Field(description="recibido_en <= hasta; ISO 8601 con zona horaria.")
        ] = None,
        codigo_infraccion: Annotated[
            str | None,
            Field(pattern=PATRON_CODIGO_INFRACCION, max_length=4, description="Código de la Res. 3027/2010, p. ej. C.02."),
        ] = None,
        limite: Annotated[int, Field(ge=1, le=LIMITE_MAXIMO, description="Tamaño de página.")] = LIMITE_POR_DEFECTO,
        cursor: Annotated[
            str | None, Field(min_length=1, max_length=120, description="siguiente_cursor de la página anterior.")
        ] = None,
    ) -> ListadoReportesV1:
        filtros = FiltrosListado(
            estados=tuple(estado) if estado else None,
            ciudad=ciudad,
            desde=desde,
            hasta=hasta,
            codigo_infraccion=codigo_infraccion,
        )
        try:
            return listar_reportes(
                dependencias.cliente(),
                filtros,
                limite,
                cursor,
                servicio=adaptadores.servicio,
                auditor=dependencias.auditor(),
                reloj=adaptadores.reloj,
            )
        except ErrorDominio as exc:
            raise desde_error_dominio(exc) from exc


__all__ = ["DESCRIPCION_CONSULTAR", "DESCRIPCION_LISTAR", "EstadoReporte", "registrar"]
