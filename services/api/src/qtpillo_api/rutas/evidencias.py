"""`GET /v1/evidencias/{evidencia_id}/url`: acceso registrado por la base con el JWT y, solo después, URL firmada."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from qtpillo_contratos import UrlEvidenciaV1
from qtpillo_dominio.casos_uso.evidencias import url_evidencia

from qtpillo_api.dependencias import AdaptadoresApp, ServicioPeticion, UsuarioActual
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema

router = APIRouter(prefix="/evidencias", tags=["evidencias"])


@router.get(
    "/{evidencia_id}/url",
    response_model=UrlEvidenciaV1,
    summary="URL firmada de una evidencia tras registrar el acceso",
    operation_id="obtenerUrlEvidencia",
    responses=respuestas_problema(401, 403, 404, 422, 502, 503),
)
def obtener_url_evidencia(
    evidencia_id: UUID,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    motivo: Annotated[
        str | None,
        Query(max_length=40, description="Solo para originales: peritaje_judicial | auditoria_custodia | investigacion_fraude."),
    ] = None,
) -> JSONResponse:
    respuesta = url_evidencia(
        usuario,
        evidencia_id,
        motivo,
        repo=adaptadores.repo_usuario,
        firmador_urls=adaptadores.firmador_urls,
        reloj=adaptadores.reloj,
        auditor=servicio,
    )
    return json_contrato(respuesta, 200, {"Cache-Control": "no-store"})


__all__ = ["router"]
