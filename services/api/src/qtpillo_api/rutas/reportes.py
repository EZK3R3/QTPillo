"""Reportes: original con recibo (ruta 2), ingesta write-first (ruta 3) y decisión humana (ruta 5)."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, Form, Header, UploadFile, status
from fastapi.responses import JSONResponse

from qtpillo_contratos import DecisionRegistradaV1, DecisionSolicitudV1, IngestaReporteV1, ReciboOriginalV1, ReporteCreadoV1
from qtpillo_dominio.casos_uso.decisiones import registrar_decision
from qtpillo_dominio.casos_uso.ingesta import TAMANO_MAXIMO_ORIGINAL, ingerir_reporte, recibir_original
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_api.dependencias import AdaptadoresApp, ServicioPeticion, UsuarioActual
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio

router = APIRouter(prefix="/reportes", tags=["reportes"])
CABECERA_RECIBOS = "Qtpillo-Recibos"
MAX_RECIBOS = 3


def separar_recibos(cabecera: str | None) -> list[str]:
    """`Qtpillo-Recibos: r1,r2,r3` → lista sin vacíos; más de tres se rechaza en el dominio por cantidad."""
    if not cabecera:
        return []
    return [parte.strip() for parte in cabecera.split(",") if parte.strip()][: MAX_RECIBOS + 1]


@router.post(
    "/{reporte_id}/originales",
    status_code=status.HTTP_201_CREATED,
    response_model=ReciboOriginalV1,
    summary="Recibe un original y emite su recibo",
    operation_id="recibirOriginal",
    responses={
        200: {"model": ReciboOriginalV1, "description": "Mismo contenido ya subido por la API: recibo nuevo."},
        **respuestas_problema(400, 401, 403, 409, 413, 415, 422, 502),
    },
)
async def recibir_original_http(
    reporte_id: UUID,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    archivo: Annotated[UploadFile, File(description="Bytes de la foto (jpeg, png, webp o heic), maximo 1572864 bytes.")],
    nombre: Annotated[str | None, Form(description="<uuid>.<jpg|png|webp|heic>; si falta, la API genera uno.")] = None,
) -> JSONResponse:
    # Segunda barrera: el tope de `seguridad/cuerpo.py` ya rechazó por Content-Length o cortó el stream antes de llegar aquí.
    contenido = await archivo.read(TAMANO_MAXIMO_ORIGINAL + 1)
    await archivo.close()
    try:
        recibo, creado = recibir_original(
            usuario,
            reporte_id,
            contenido,
            archivo.content_type or "",
            nombre,
            almacen=adaptadores.almacen,
            servicio=servicio,
            huella=adaptadores.huella,
            emisor=adaptadores.emisor,
            reloj=adaptadores.reloj,
        )
    except ErrorDominio as exc:
        raise desde_error_dominio(exc, estados={"contrato_invalido": status.HTTP_400_BAD_REQUEST}) from exc
    return json_contrato(recibo, status.HTTP_201_CREATED if creado else status.HTTP_200_OK)


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=ReporteCreadoV1,
    # `numero_expediente` es opcional pero no admite null en el contrato: si falta, se omite.
    response_model_exclude_none=True,
    summary="Ingesta write-first del reporte",
    operation_id="crearReporte",
    responses=respuestas_problema(401, 409, 413, 422, 429, 502),
)
def crear_reporte_http(
    cuerpo: IngestaReporteV1,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    qtpillo_recibos: Annotated[
        str | None,
        Header(alias=CABECERA_RECIBOS, description="Recibos de los originales separados por coma, uno por evidencia."),
    ] = None,
) -> ReporteCreadoV1:
    return ingerir_reporte(
        usuario,
        cuerpo,
        separar_recibos(qtpillo_recibos),
        repo=adaptadores.repo_usuario,
        verificador=adaptadores.verificador,
        reloj=adaptadores.reloj,
        auditor=servicio,
    )


@router.post(
    "/{reporte_id}/decisiones",
    status_code=status.HTTP_201_CREATED,
    response_model=DecisionRegistradaV1,
    summary="Registra la decision humana, la firma y solicita el sello",
    operation_id="registrarDecision",
    responses=respuestas_problema(401, 403, 404, 409, 413, 422, 502),
)
def registrar_decision_http(
    reporte_id: UUID,
    solicitud: DecisionSolicitudV1,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> DecisionRegistradaV1:
    return registrar_decision(
        usuario,
        reporte_id,
        solicitud,
        servicio=servicio,
        firmador=adaptadores.firmador_eventos,
        calendario=adaptadores.calendario,
        reloj=adaptadores.reloj,
    )


__all__ = ["CABECERA_RECIBOS", "router", "separar_recibos"]
