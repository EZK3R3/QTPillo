"""Reportes: original con recibo (ruta 2), ingesta write-first (ruta 3) y decisión humana (ruta 5).

La ruta de originales es `async` para leer el multipart sin bloquear; todo lo demás (Storage con httpx síncrono y la
constancia en la base) corre en el threadpool con `run_in_threadpool`, porque una llamada síncrona dentro del event
loop retiene todas las rutas del proceso, también `GET /v1/salud`. Antes de leer el archivo cuenta la subida en
`LimitadorOriginales` por `sub` del JWT (también anónimo) y por dirección (429 `limite_originales`): la cuota de
`crear_reporte()` llega después y no protege Storage. La ruta del clip sigue la misma regla con su propio límite
(`LimitadorClips`, 429 `limite_clips`): un clip pesa hasta 32 MiB, veinte veces una foto, y no comparte cupo con los
originales. Las demás rutas son `def` y FastAPI ya las corre en el threadpool.

Tras una decisión humana final notificable y FUERA de la transacción de decisión, dispara el aviso saliente
(CA-webhook-saliente-ssdd): crea el aviso una sola vez por `(reporte_id, evento_id)` e intenta la primera entrega.
El resultado de entrega nunca revierte la decisión; si no puede firmarse, el aviso queda no enviado y no se transmite.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, File, Form, Header, Request, UploadFile, status
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from qtpillo_adaptadores.webhook_destino import entrega_no_intentada
from qtpillo_contratos import (
    DecisionRegistradaV1,
    DecisionSolicitudV1,
    IngestaClipV1,
    IngestaReporteV1,
    ReciboClipOriginalV1,
    ReciboOriginalV1,
    ReporteCreadoV1,
)
from qtpillo_dominio.casos_uso.decisiones import registrar_decision
from qtpillo_dominio.casos_uso.ingesta import TAMANO_MAXIMO_ORIGINAL, ingerir_reporte, recibir_original
from qtpillo_dominio.casos_uso.ingesta_clip import TAMANO_MAXIMO_CLIP, ingerir_reporte_clip, recibir_clip_original
from qtpillo_dominio.casos_uso.webhook_saliente import (
    AvisoSaliente,
    canonizar_cuerpo,
    crear_aviso_si_notificable,
    es_notificable,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import instante

from qtpillo_api.dependencias import Adaptadores, AdaptadoresApp, ServicioPeticion, UsuarioActual
from qtpillo_api.rutas.comun import json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio
from qtpillo_api.seguridad.limites import admitir_todas
from qtpillo_api.seguridad.red import ip_de

_log = logging.getLogger("qtpillo_api.reportes")

router = APIRouter(prefix="/reportes", tags=["reportes"])
CABECERA_RECIBOS = "Qtpillo-Recibos"
CABECERA_RECIBO_CLIP = "Qtpillo-Recibo-Clip"
MAX_RECIBOS = 3


def _sin_nulos(datos: Mapping[str, object]) -> dict[str, object]:
    return {clave: valor for clave, valor in datos.items() if valor is not None}


def _recomendacion(fila: Mapping[str, object]) -> dict[str, object] | None:
    clasificacion = fila.get("clasificacion")
    score = fila.get("score")
    if not isinstance(clasificacion, Mapping):
        return None
    datos: dict[str, object] = _sin_nulos(
        {
            "codigo": clasificacion.get("codigo"),
            "literal": clasificacion.get("literal"),
            "confianza": clasificacion.get("confianza"),
        }
    )
    if isinstance(score, Mapping):
        datos.update(_sin_nulos({"puntaje": score.get("score"), "banda": score.get("decision_umbral")}))
    return datos or None


def _vehiculo(fila: Mapping[str, object]) -> dict[str, object] | None:
    vehiculo = fila.get("vehiculo")
    if not isinstance(vehiculo, Mapping):
        return None
    datos = _sin_nulos(
        {
            "tipo_vehiculo": vehiculo.get("tipo"),
            "placa": vehiculo.get("placa"),
            "placa_legible": vehiculo.get("placa_legible"),
            "marca": vehiculo.get("marca"),
            "color": vehiculo.get("color"),
        }
    )
    return datos or None


def _liberar(avisos: object, aviso_id: UUID) -> None:
    """Suelta el reclamo de un aviso cuya entrega no llegó a intentarse; un fallo al soltarlo solo deja que venza."""
    liberar = getattr(avisos, "liberar", None)
    if not callable(liberar):
        return
    try:
        liberar(aviso_id)
    except Exception:  # noqa: BLE001 — el reclamo vence solo; nunca rompe la respuesta
        _log.warning("reclamo no liberado aviso_id=%s", aviso_id)


def _entregar(aviso: AvisoSaliente, adaptadores: Adaptadores) -> None:
    """Intento 1 (inline): entrega firmada y registra el intento; nunca propaga un fallo de red a la respuesta."""
    publicador = adaptadores.publicador
    avisos = adaptadores.avisos
    if publicador is None or avisos is None:
        return
    # Solo entrega quien reclamó el aviso; si el worker ya lo tiene, él hace este intento.
    reclamar = getattr(avisos, "reclamar", None)
    if callable(reclamar) and not reclamar(aviso.aviso_id):
        return
    cuerpo = canonizar_cuerpo(aviso.cuerpo)
    ok, status, error = publicador.publicar(
        aviso.destino,
        aviso.url,
        cuerpo,
        aviso_id=str(aviso.aviso_id),
        firma_b64=aviso.firma_b64 or "",
        kid=aviso.kid or "",
        huella=aviso.huella or "",
        hash_cuerpo=aviso.hash_cuerpo or "",
    )
    if entrega_no_intentada(error):
        # Cupo de entregas lleno: nada salió y no se consume un intento. Se suelta el reclamo para que el worker
        # pueda tomar el aviso pendiente en su próxima vuelta.
        _liberar(avisos, aviso.aviso_id)
        return
    avisos.registrar_intento(aviso.aviso_id, status, ok, error)


def crear_aviso_de_decision(
    decision: DecisionRegistradaV1, *, reporte_id: UUID, adaptadores: Adaptadores, servicio: ServicioPeticion
) -> None:
    """Hook post-decisión: crea y entrega el aviso fuera de la transacción; cualquier fallo queda en log, nunca rompe."""
    avisos = adaptadores.avisos
    if avisos is None:
        return
    if not es_notificable(decision.estado_reporte):
        return
    try:
        numero = avisos.numero_por_reporte(reporte_id)
        if numero is None:
            return
        fila = servicio.expediente_integracion(numero) or {}
        decision_datos = fila.get("decision") if isinstance(fila.get("decision"), Mapping) else {}
        config = avisos.configuracion()
        destino = str(config.get("destino") or "mock")
        url = str(config["url_real"]) if destino == "real" and config.get("url_real") else None
        custodia = decision.custodia
        aviso = crear_aviso_si_notificable(
            reporte_id=reporte_id,
            numero_expediente=numero,
            estado_reporte=decision.estado_reporte,
            decidido_en=instante(decision.creado_en),
            evento_id=custodia.evento_id,
            secuencia=custodia.secuencia,
            hash_evento=custodia.hash,
            destino=destino,
            url=url,
            repositorio=avisos,
            firmador=adaptadores.firmador_aviso,
            huella=adaptadores.huella,
            codigo_confirmado=decision_datos.get("codigo_confirmado"),  # type: ignore[union-attr]
            categoria_motivo=decision_datos.get("categoria_motivo"),  # type: ignore[union-attr]
            recomendacion=_recomendacion(fila),
            vehiculo=_vehiculo(fila),
        )
        if aviso is None:
            return
        if aviso.firma_b64 is None:
            # Firma imposible: no se transmite un cuerpo sin firmar; queda no enviado (con el reclamo).
            reclamar = getattr(avisos, "reclamar", None)
            if not callable(reclamar) or reclamar(aviso.aviso_id):
                avisos.marcar_resultado(aviso.aviso_id, "no_enviado")
            return
        _entregar(aviso, adaptadores)
    except Exception:  # noqa: BLE001 — el aviso nunca revierte ni rompe la decisión humana
        _log.warning("aviso saliente no creado reporte_id=%s", reporte_id)


def separar_recibos(cabecera: str | None) -> list[str]:
    """`Qtpillo-Recibos: r1,r2,r3` → lista sin vacíos; más de tres se rechaza en el dominio por cantidad."""
    if not cabecera:
        return []
    return [parte.strip() for parte in cabecera.split(",") if parte.strip()][: MAX_RECIBOS + 1]


def separar_recibo_clip(cabecera: str | None) -> str | None:
    """`Qtpillo-Recibo-Clip: rc` → recibo del clip sin espacios; vacío o ausente → `None`."""
    if not cabecera:
        return None
    return cabecera.strip() or None


@router.post(
    "/{reporte_id}/originales",
    status_code=status.HTTP_201_CREATED,
    response_model=ReciboOriginalV1,
    summary="Recibe un original y emite su recibo",
    operation_id="recibirOriginal",
    responses={
        200: {"model": ReciboOriginalV1, "description": "Mismo contenido ya subido por la API: recibo nuevo."},
        **respuestas_problema(400, 401, 403, 409, 413, 415, 422, 429, 502, 503),
    },
)
async def recibir_original_http(
    reporte_id: UUID,
    request: Request,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    archivo: Annotated[UploadFile, File(description="Bytes de la foto (jpeg, png, webp o heic), maximo 1572864 bytes.")],
    nombre: Annotated[str | None, Form(description="<uuid>.<jpg|png|webp|heic>; si falta, la API genera uno.")] = None,
) -> JSONResponse:
    estado = request.app.state
    admitir_todas(
        ((estado.limitador_originales, f"sub:{usuario.uid}"), (estado.limitador_originales_ip, f"ip:{ip_de(request)}"))
    )
    # Segunda barrera: el tope de `seguridad/cuerpo.py` ya rechazó por Content-Length o cortó el stream antes de llegar aquí.
    contenido = await archivo.read(TAMANO_MAXIMO_ORIGINAL + 1)
    await archivo.close()
    try:
        recibo, creado = await run_in_threadpool(
            recibir_original,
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
    "/{reporte_id}/clip",
    status_code=status.HTTP_201_CREATED,
    response_model=ReciboClipOriginalV1,
    summary="Recibe el clip original y emite su recibo",
    operation_id="recibirClip",
    responses={
        200: {"model": ReciboClipOriginalV1, "description": "Mismo contenido ya subido por la API: recibo nuevo."},
        **respuestas_problema(400, 401, 403, 409, 413, 415, 422, 429, 502, 503),
    },
)
async def recibir_clip_http(
    reporte_id: UUID,
    request: Request,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    archivo: Annotated[UploadFile, File(description="Bytes del clip (mp4 o webm), maximo 33554432 bytes.")],
    duracion_s: Annotated[float, Form(description="Duracion del clip en segundos, entre 1 y 23.")],
    nombre: Annotated[str | None, Form(description="<uuid>.<mp4|webm>; si falta, la API genera uno.")] = None,
) -> JSONResponse:
    estado = request.app.state
    admitir_todas(((estado.limitador_clips, f"sub:{usuario.uid}"), (estado.limitador_clips_ip, f"ip:{ip_de(request)}")))
    # Segunda barrera: el tope de `seguridad/cuerpo.py` ya rechazó por Content-Length o cortó el stream antes de llegar aquí.
    contenido = await archivo.read(TAMANO_MAXIMO_CLIP + 1)
    await archivo.close()
    try:
        recibo, creado = await run_in_threadpool(
            recibir_clip_original,
            usuario,
            reporte_id,
            contenido,
            archivo.content_type or "",
            nombre,
            duracion_s,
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
    responses=respuestas_problema(400, 401, 409, 413, 415, 422, 429, 502, 503),
)
def crear_reporte_http(
    cuerpo: IngestaReporteV1 | IngestaClipV1,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    qtpillo_recibos: Annotated[
        str | None,
        Header(alias=CABECERA_RECIBOS, description="Recibos de los originales separados por coma, uno por evidencia."),
    ] = None,
    qtpillo_recibo_clip: Annotated[
        str | None,
        Header(alias=CABECERA_RECIBO_CLIP, description="Recibo del clip; exigido cuando el cuerpo trae el objeto clip."),
    ] = None,
) -> JSONResponse:
    if isinstance(cuerpo, IngestaClipV1):
        recibo_clip = separar_recibo_clip(qtpillo_recibo_clip)
        if recibo_clip is None:
            raise ErrorDominio("contrato_invalido", "invalido", {"campo": CABECERA_RECIBO_CLIP})
        reporte, creado = ingerir_reporte_clip(
            usuario,
            cuerpo,
            recibo_clip,
            separar_recibos(qtpillo_recibos),
            repo=adaptadores.repo_usuario,
            verificador=adaptadores.verificador,
            reloj=adaptadores.reloj,
            auditor=servicio,
        )
        return JSONResponse(
            reporte.model_dump(mode="json", exclude_none=True),
            status_code=status.HTTP_201_CREATED if creado else status.HTTP_200_OK,
        )
    reporte = ingerir_reporte(
        usuario,
        cuerpo,
        separar_recibos(qtpillo_recibos),
        repo=adaptadores.repo_usuario,
        verificador=adaptadores.verificador,
        reloj=adaptadores.reloj,
        auditor=servicio,
    )
    return JSONResponse(reporte.model_dump(mode="json", exclude_none=True), status_code=status.HTTP_201_CREATED)


@router.post(
    "/{reporte_id}/decisiones",
    status_code=status.HTTP_201_CREATED,
    response_model=DecisionRegistradaV1,
    summary="Registra la decision humana, la firma y solicita el sello",
    operation_id="registrarDecision",
    responses=respuestas_problema(401, 403, 404, 409, 413, 422, 502, 503),
)
def registrar_decision_http(
    reporte_id: UUID,
    solicitud: DecisionSolicitudV1,
    usuario: UsuarioActual,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> DecisionRegistradaV1:
    decision = registrar_decision(
        usuario,
        reporte_id,
        solicitud,
        servicio=servicio,
        firmador=adaptadores.firmador_eventos,
        calendario=adaptadores.calendario,
        reloj=adaptadores.reloj,
    )
    crear_aviso_de_decision(decision, reporte_id=reporte_id, adaptadores=adaptadores, servicio=servicio)
    return decision


__all__ = [
    "CABECERA_RECIBO_CLIP",
    "CABECERA_RECIBOS",
    "crear_aviso_de_decision",
    "router",
    "separar_recibo_clip",
    "separar_recibos",
]
