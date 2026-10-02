"""Secuencia visual y video anonimizado temporal (`/v1/reportes/{id}/...`, CA-backoffice-visor-secuencia).

- `GET /v1/reportes/{id}/secuencia`: 200 siempre con `estado_clip` y los fotogramas anonimizados
  en orden temporal, cada uno con una URL firmada corta. Sin fotogramas informa, nunca ofrece el original.
- `POST /v1/reportes/{id}/video-temporal`: 202 `{solicitud_id, estado}`; crea o reutiliza la solicitud activa.
- `GET /v1/reportes/{id}/video-temporal/estado`: polling del estado (`{solicitud_id, estado, expira_en}`).
- `GET /v1/reportes/{id}/video-temporal/url`: 200 `{url, ttl_segundos, expira_en}` solo si está listo y vigente.

La autorización y la auditoría las decide la base con el JWT reenviado; la URL se firma con `service_role`
solo DESPUÉS de que la RPC autorizó. Todas las respuestas van con `Cache-Control: no-store`.
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse

from qtpillo_dominio.casos_uso.video_secuencia import SecuenciaClipV1, obtener_secuencia_clip
from qtpillo_dominio.casos_uso.video_temporal import (
    ErrorVideoSecuencia,
    EstadoVideoTemporalV1,
    SolicitudVideoTemporalV1,
    UrlVideoTemporalV1,
    estado_video,
    solicitar_video,
    url_video,
)

from qtpillo_api.dependencias import AdaptadoresApp, ServicioPeticion, UsuarioActual
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio

router = APIRouter(prefix="/reportes", tags=["videos"])

#: Códigos del envelope `ErrorVideoSecuencia` → estado HTTP (D6/D9). `video_en_proceso` es 202 reintentable.
ESTADOS_VIDEO: dict[str, int] = {
    "no_autorizado": 403,
    "sin_fotogramas": 404,
    "video_no_disponible": 404,
    "video_vencido": 410,
    "video_en_proceso": 202,
    "storage_no_disponible": 502,
    "respuesta_invalida": 502,
    "clip_no_verificable": 502,
    "anonimizacion_fallida": 502,
}


def _problema_video(exc: ErrorVideoSecuencia):
    problema = desde_error_dominio(exc, estados=ESTADOS_VIDEO)
    if problema.status == 202:
        problema.cabeceras["Retry-After"] = "3"
    return problema


@router.get(
    "/{reporte_id}/secuencia",
    response_model=SecuenciaClipV1,
    summary="Secuencia visual de los fotogramas anonimizados de un clip",
    operation_id="obtenerSecuenciaClip",
    responses=respuestas_problema(401, 403, 404, 422, 502),
)
def obtener_secuencia(
    reporte_id: UUID,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> JSONResponse:
    try:
        respuesta = obtener_secuencia_clip(
            usuario,
            reporte_id,
            repo=adaptadores.repo_usuario,
            firmador_urls=adaptadores.firmador_urls,
            auditor=servicio,
        )
    except ErrorVideoSecuencia as exc:
        raise _problema_video(exc) from exc
    return json_contrato(respuesta, 200, {"Cache-Control": "no-store"})


@router.post(
    "/{reporte_id}/video-temporal",
    response_model=SolicitudVideoTemporalV1,
    status_code=202,
    summary="Solicita (o reutiliza) la generación del video anonimizado temporal",
    operation_id="solicitarVideoTemporal",
    responses=respuestas_problema(401, 403, 404, 413, 422, 502),
)
def solicitar_video_temporal(
    reporte_id: UUID,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
) -> JSONResponse:
    try:
        solicitud = solicitar_video(usuario, reporte_id, repo=adaptadores.repo_usuario)
    except ErrorVideoSecuencia as exc:
        raise _problema_video(exc) from exc
    cuerpo = SolicitudVideoTemporalV1(solicitud_id=str(solicitud.solicitud_id), estado=solicitud.estado)
    return json_contrato(cuerpo, 202, {"Cache-Control": "no-store"})


@router.get(
    "/{reporte_id}/video-temporal/estado",
    response_model=EstadoVideoTemporalV1,
    summary="Estado de la solicitud de video temporal del reporte",
    operation_id="obtenerEstadoVideoTemporal",
    responses=respuestas_problema(401, 403, 404, 422, 502),
)
def obtener_estado_video(
    reporte_id: UUID,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    solicitud_id: Annotated[UUID | None, Query(description="Solicitud concreta; sin él, la activa del reporte.")] = None,
) -> JSONResponse:
    try:
        estado = estado_video(usuario, reporte_id, solicitud_id, repo=adaptadores.repo_usuario)
    except ErrorVideoSecuencia as exc:
        raise _problema_video(exc) from exc
    return json_contrato(estado, 200, {"Cache-Control": "no-store"})


@router.get(
    "/{reporte_id}/video-temporal/url",
    response_model=UrlVideoTemporalV1,
    summary="URL firmada de vida corta del video anonimizado listo y vigente",
    operation_id="obtenerUrlVideoTemporal",
    responses=respuestas_problema(401, 403, 404, 410, 422, 502),
)
def obtener_url_video(
    reporte_id: UUID,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    solicitud_id: Annotated[UUID, Query(description="Solicitud `listo` y vigente.")],
) -> JSONResponse:
    try:
        respuesta = url_video(
            usuario,
            solicitud_id,
            repo=adaptadores.repo_usuario,
            firmador_urls=adaptadores.firmador_urls,
            reloj=adaptadores.reloj,
        )
    except ErrorVideoSecuencia as exc:
        if exc.code == "video_en_proceso":
            # 202 reintentable: `problema.v1` exige status >= 400, así que no es problem+json.
            return JSONResponse(
                {"estado": "en_proceso", "reintentable": True},
                status_code=202,
                headers={"Retry-After": "3", "Cache-Control": "no-store"},
            )
        raise _problema_video(exc) from exc
    return json_contrato(respuesta, 200, {"Cache-Control": "no-store"})


__all__ = ["ESTADOS_VIDEO", "router"]
