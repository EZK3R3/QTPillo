"""Avisos salientes (CA-webhook-saliente-ssdd) y vía manual (CA-avisos-envio-manual).

| ruta | identidad | qué hace |
|---|---|---|
| `POST /v1/integracion/saliente/mock` | api key | destino simulado: valida `aviso_decision.v1` y cabeceras y responde 200 o 500 `destino_no_disponible` al azar |
| `GET /v1/integracion/avisos` | api key + `Qtpillo-Validador` | listado paginado (filtros resultado/destino/desde/hasta, cursor, límite) |
| `GET /v1/integracion/avisos/conteos` | api key + `Qtpillo-Validador` | conteos `{enviados, no_enviados, pendientes}` |
| `GET /v1/integracion/avisos/estadisticas` | api key + `Qtpillo-Validador` | conteos y desgloses destino/causa del período (`desde`/`hasta` obligatorios) |
| `GET /v1/integracion/avisos/{aviso_id}/historial` | api key + `Qtpillo-Validador` | historial automático + manual distinguido por origen |
| `POST /v1/integracion/avisos/{aviso_id}/enviar` | api key + validador/admin | envío individual de un aviso `pendiente` |
| `POST /v1/integracion/avisos/enviar` | api key + validador/admin | envío masivo confirmado (`confirmado:true`); resultados por aviso |
| `POST /v1/integracion/avisos/{aviso_id}/reintentar` | api key + validador/admin | reintento manual recuperable (aunque haya agotado los tres automáticos) |

La vía manual registra cada acción (actor, hora, resultado) en `avisos_intervenciones_manuales` y **nunca** toca el
presupuesto automático: si falla, el aviso sigue recuperable y, si tenía `pendiente`, el worker puede reintentarlo.
La vista web Envíos muestra 8 filas por página; el backend pagina genérico (límite 1..100, defecto 20). No expone
claves privadas: solo aviso_id, hash, kid/huella, intentos, último error/causa visible y actor/hora de la vía manual.
"""

from __future__ import annotations

import logging
import random
from datetime import datetime, timedelta, timezone
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Header, Query, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from qtpillo_contratos import AvisoDecisionV1
from qtpillo_dominio.casos_uso.integracion import LIMITE_MAXIMO, LIMITE_POR_DEFECTO
from qtpillo_dominio.casos_uso.webhook_saliente import (
    CABECERA_AVISO_ID,
    CABECERA_FIRMA,
    CABECERA_HASH,
    DESTINOS,
    RESULTADO_ENVIADO,
    RESULTADO_NO_ENVIADO,
    RESULTADO_PENDIENTE,
    AvisoSaliente,
    canonizar_cuerpo,
    causa_visible_desde,
    es_reintentable_manualmente,
)

from qtpillo_api.dependencias import Adaptadores, AdaptadoresApp, ClienteActual, ValidadorOpcional
from qtpillo_api.rutas.comun import DESCRIPCIONES_INTEGRACION, respuestas_problema
from qtpillo_api.rutas.errores import ProblemaHttp

_log = logging.getLogger("qtpillo_api.avisos")

router = APIRouter(tags=["avisos"])

RESULTADOS = (RESULTADO_ENVIADO, RESULTADO_NO_ENVIADO, RESULTADO_PENDIENTE)
ROL_VALIDADOR = "validador"
ROL_ADMIN = "administrador"
LONGITUD_MAXIMA_CURSOR = 160
DIAS_MAXIMOS_ESTADISTICAS = 366


class EnvioMasivoSolicitud(BaseModel):
    """Cuerpo del envío masivo: los avisos elegidos y la confirmación explícita del operador."""

    aviso_ids: list[UUID]
    confirmado: bool = False


def _proyectar(aviso: AvisoSaliente, *, ultimo_error: str | None = None) -> dict[str, object]:
    return {
        "aviso_id": str(aviso.aviso_id),
        "reporte_id": str(aviso.reporte_id),
        "numero_expediente": aviso.numero_expediente,
        "estado_notificado": aviso.estado_notificado,
        "accion": aviso.accion,
        "destino": aviso.destino,
        "resultado": aviso.resultado,
        "intentos": aviso.intentos,
        "hash_cuerpo": aviso.hash_cuerpo,
        "kid": aviso.kid,
        "huella": aviso.huella,
        "proximo_intento_en": None if aviso.proximo_intento_en is None else aviso.proximo_intento_en.isoformat(),
        "actualizado_en": None if aviso.actualizado_en is None else aviso.actualizado_en.isoformat(),
        "ultimo_error": aviso.ultimo_error if ultimo_error is None else ultimo_error,
    }


def _exigir_validador(usuario: object, adaptadores: Adaptadores) -> None:
    if usuario is None:
        raise ProblemaHttp(403, "validador_invalido")
    roles = adaptadores.roles
    rol = roles.rol_de(usuario) if roles is not None else None  # type: ignore[arg-type]
    if rol not in (ROL_VALIDADOR, ROL_ADMIN):
        raise ProblemaHttp(403, "validador_invalido")


def _operador(usuario: object, adaptadores: Adaptadores) -> tuple[str, str]:
    """`(sub, rol)` de la persona autorizada a operar; sin rol validador/administrador → 403 sin efecto ni auditoría."""
    if usuario is None:
        raise ProblemaHttp(403, "no_autorizado")
    roles = adaptadores.roles
    rol = roles.rol_de(usuario) if roles is not None else None  # type: ignore[arg-type]
    if rol not in (ROL_VALIDADOR, ROL_ADMIN):
        raise ProblemaHttp(403, "no_autorizado")
    return str(getattr(usuario, "uid", "")), rol


def _cargar_aviso(aviso_id: UUID, adaptadores: Adaptadores) -> AvisoSaliente:
    aviso = adaptadores.avisos.aviso(aviso_id) if adaptadores.avisos is not None else None
    if aviso is None:
        raise ProblemaHttp(404, "aviso_no_encontrado")
    return aviso


def _entregar_manual(
    aviso: AvisoSaliente,
    *,
    accion: str,
    lote_id: UUID | None,
    actor_sub: str,
    actor_rol: str,
    adaptadores: Adaptadores,
) -> dict[str, object]:
    """Entrega el aviso por la vía manual y registra la intervención; usa el destino **vigente** al momento del intento.

    Nunca transmite un cuerpo sin firma. El resultado no borra el historial y no toca `avisos_salientes.intentos`.
    """
    avisos = adaptadores.avisos
    publicador = adaptadores.publicador
    if avisos is None:
        raise ProblemaHttp(502, "base_datos_no_disponible")
    config = avisos.configuracion()
    destino = str(config.get("destino") or "mock")
    url = str(config["url_real"]) if destino == "real" and config.get("url_real") else None
    if aviso.firma_b64 is None:
        ok, http_status, error = False, None, "firma_no_disponible"
    elif publicador is None:
        ok, http_status, error = False, None, "destino_no_disponible"
    else:
        cuerpo = canonizar_cuerpo(aviso.cuerpo)
        ok, http_status, error = publicador.publicar(
            destino,
            url,
            cuerpo,
            aviso_id=str(aviso.aviso_id),
            firma_b64=aviso.firma_b64,
            kid=aviso.kid or "",
            huella=aviso.huella or "",
            hash_cuerpo=aviso.hash_cuerpo,
        )
    causa = None if ok else causa_visible_desde(error)
    avisos.registrar_intervencion_manual(
        aviso.aviso_id, lote_id, accion, actor_sub, actor_rol, ok, http_status, causa, error
    )
    return {"aviso_id": str(aviso.aviso_id), "ok": ok, "http_status": http_status, "causa_visible": causa}



def _cursor(texto: str | None) -> tuple[datetime, UUID] | None:
    if not texto:
        return None
    if len(texto) > LONGITUD_MAXIMA_CURSOR or "|" not in texto:
        raise ProblemaHttp(422, "contrato_invalido")
    marca, identificador = texto.split("|", 1)
    try:
        return datetime.fromisoformat(marca.replace("Z", "+00:00")), UUID(identificador)
    except ValueError:
        raise ProblemaHttp(422, "contrato_invalido") from None


@router.post(
    "/integracion/saliente/mock",
    status_code=status.HTTP_200_OK,
    response_class=Response,
    summary="Destino simulado del aviso saliente (responde al azar)",
    operation_id="mockAvisoSaliente",
    responses=respuestas_problema(401, 403, 413, 422, 429, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def mock_saliente(
    cuerpo: AvisoDecisionV1,
    cliente: ClienteActual,
    qtpillo_aviso_id: Annotated[str | None, Header(alias=CABECERA_AVISO_ID)] = None,
    qtpillo_firma: Annotated[str | None, Header(alias=CABECERA_FIRMA)] = None,
    qtpillo_hash: Annotated[str | None, Header(alias=CABECERA_HASH)] = None,
) -> JSONResponse:
    """Espejo del destino `mock`: exige las cabeceras del aviso y sortea éxito o fallo, sin redirección al real."""
    if not qtpillo_aviso_id or not qtpillo_firma or not qtpillo_hash:
        raise ProblemaHttp(422, "contrato_invalido", detail="faltan cabeceras del aviso")
    if random.random() < 0.5:
        return JSONResponse({"recibido": True}, status_code=status.HTTP_200_OK)
    raise ProblemaHttp(500, "destino_no_disponible")


@router.get(
    "/integracion/avisos",
    response_class=Response,
    summary="Listado paginado de avisos salientes",
    operation_id="listarAvisosSalientes",
    responses=respuestas_problema(401, 403, 422, 429, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def listar_avisos(
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    resultado: Annotated[str | None, Query()] = None,
    destino: Annotated[str | None, Query()] = None,
    desde: Annotated[datetime | None, Query()] = None,
    hasta: Annotated[datetime | None, Query()] = None,
    limite: Annotated[int, Query(ge=1, le=LIMITE_MAXIMO)] = LIMITE_POR_DEFECTO,
    cursor: Annotated[str | None, Query()] = None,
) -> JSONResponse:
    _exigir_validador(usuario, adaptadores)
    if resultado is not None and resultado not in RESULTADOS:
        raise ProblemaHttp(422, "contrato_invalido")
    if destino is not None and destino not in DESTINOS:
        raise ProblemaHttp(422, "contrato_invalido")
    if adaptadores.avisos is None:
        return JSONResponse({"items": [], "limite": limite, "siguiente_cursor": None})
    posicion = _cursor(cursor)
    filas = adaptadores.avisos.listar_avisos(
        resultado=resultado, destino=destino, desde=desde, hasta=hasta, limite=limite + 1, cursor=posicion
    )
    pagina, hay_mas = filas[:limite], len(filas) > limite
    items = [_proyectar(aviso) for aviso in pagina]
    siguiente = None
    if hay_mas and pagina:
        ultimo = pagina[-1]
        marca = ultimo.actualizado_en
        siguiente = f"{marca.isoformat()}|{ultimo.aviso_id}" if marca is not None else None
    return JSONResponse({"items": items, "limite": limite, "siguiente_cursor": siguiente})


@router.get(
    "/integracion/avisos/conteos",
    response_class=Response,
    summary="Conteos de avisos salientes",
    operation_id="conteosAvisosSalientes",
    responses=respuestas_problema(401, 403, 422, 429, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def conteos_avisos(
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
) -> JSONResponse:
    _exigir_validador(usuario, adaptadores)
    datos = {"enviados": 0, "no_enviados": 0, "pendientes": 0} if adaptadores.avisos is None else adaptadores.avisos.conteos()
    return JSONResponse(datos, headers={"Cache-Control": "no-store"})


def _normalizar_instante(valor: datetime) -> datetime:
    """Fechas de consulta sin zona se interpretan como UTC; evita comparar aware con naive."""
    return valor if valor.tzinfo is not None else valor.replace(tzinfo=timezone.utc)


@router.get(
    "/integracion/avisos/estadisticas",
    response_class=Response,
    summary="Estadísticas operativas de avisos por período",
    operation_id="estadisticasAvisosSalientes",
    responses=respuestas_problema(401, 403, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def estadisticas_avisos(
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    desde: Annotated[datetime, Query(description="Inicio del período (ISO 8601); obligatorio.")],
    hasta: Annotated[datetime, Query(description="Fin del período (ISO 8601); obligatorio.")],
) -> JSONResponse:
    """Conteos y desgloses del período elegido por el operador; sin `desde`/`hasta` no hay período (422)."""
    _exigir_validador(usuario, adaptadores)
    inicio, fin = _normalizar_instante(desde), _normalizar_instante(hasta)
    if fin < inicio or (fin - inicio) > timedelta(days=DIAS_MAXIMOS_ESTADISTICAS):
        raise ProblemaHttp(422, "contrato_invalido")
    if adaptadores.avisos is None:
        datos: object = {"pendientes": 0, "enviados": 0, "fallidos": 0, "por_destino": [], "por_causa": []}
    else:
        datos = adaptadores.avisos.estadisticas(inicio, fin)
    return JSONResponse(datos, headers={"Cache-Control": "no-store"})


@router.get(
    "/integracion/avisos/{aviso_id}/historial",
    response_class=Response,
    summary="Historial automático y manual de un aviso",
    operation_id="historialAvisoSaliente",
    responses=respuestas_problema(401, 403, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def historial_aviso(
    aviso_id: UUID,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
) -> JSONResponse:
    """Historial del aviso con el origen distinguido: `auto` (worker) y `manual` (actor/hora/resultado)."""
    _exigir_validador(usuario, adaptadores)
    items = [] if adaptadores.avisos is None else adaptadores.avisos.historial_aviso(aviso_id)
    return JSONResponse({"aviso_id": str(aviso_id), "items": items}, headers={"Cache-Control": "no-store"})


@router.post(
    "/integracion/avisos/enviar",
    response_class=Response,
    summary="Envío masivo confirmado de avisos pendientes",
    operation_id="enviarAvisosMasivo",
    responses=respuestas_problema(401, 403, 404, 413, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def enviar_masivo(
    solicitud: EnvioMasivoSolicitud,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
) -> JSONResponse:
    """Procesa cada aviso pendiente elegido y devuelve su resultado; sin `confirmado:true` no envía nada."""
    sub, rol = _operador(usuario, adaptadores)
    if not solicitud.confirmado:
        raise ProblemaHttp(422, "confirmacion_requerida")
    avisos = adaptadores.avisos
    if avisos is None:
        raise ProblemaHttp(502, "base_datos_no_disponible")
    ids = list(dict.fromkeys(solicitud.aviso_ids))
    lote_id = uuid4()
    avisos.registrar_evento_masivo(lote_id, sub, rol, "iniciado", len(ids), 0, 0)
    resultados: list[dict[str, object]] = []
    exitos = 0
    for identificador in ids:
        aviso = avisos.aviso(identificador)
        if aviso is None:
            resultados.append(
                {"aviso_id": str(identificador), "ok": False, "http_status": None, "causa_visible": None, "motivo": "aviso_no_encontrado"}
            )
            continue
        if aviso.resultado != RESULTADO_PENDIENTE:
            resultados.append(
                {"aviso_id": str(identificador), "ok": False, "http_status": None, "causa_visible": None, "motivo": "aviso_no_reenviable"}
            )
            continue
        resultado = _entregar_manual(
            aviso, accion="envio_masivo", lote_id=lote_id, actor_sub=sub, actor_rol=rol, adaptadores=adaptadores
        )
        resultado["motivo"] = None
        if resultado["ok"]:
            exitos += 1
        resultados.append(resultado)
    avisos.registrar_evento_masivo(lote_id, sub, rol, "completado", len(ids), exitos, len(ids) - exitos)
    return JSONResponse({"lote_id": str(lote_id), "resultados": resultados}, headers={"Cache-Control": "no-store"})


@router.post(
    "/integracion/avisos/{aviso_id}/enviar",
    response_class=Response,
    summary="Envío manual individual de un aviso pendiente",
    operation_id="enviarAvisoSaliente",
    responses=respuestas_problema(401, 403, 404, 413, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def enviar_aviso(
    aviso_id: UUID,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
) -> JSONResponse:
    """Envía un aviso `pendiente` por la vía manual; un aviso ya `enviado` no se reenvía (422)."""
    sub, rol = _operador(usuario, adaptadores)
    aviso = _cargar_aviso(aviso_id, adaptadores)
    if aviso.resultado != RESULTADO_PENDIENTE:
        raise ProblemaHttp(422, "aviso_no_reenviable")
    resultado = _entregar_manual(
        aviso, accion="enviar", lote_id=None, actor_sub=sub, actor_rol=rol, adaptadores=adaptadores
    )
    return JSONResponse(resultado, headers={"Cache-Control": "no-store"})


@router.post(
    "/integracion/avisos/{aviso_id}/reintentar",
    response_class=Response,
    summary="Reintento manual recuperable de un aviso fallido",
    operation_id="reintentarAvisoSaliente",
    responses=respuestas_problema(401, 403, 404, 413, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def reintentar_aviso(
    aviso_id: UUID,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
) -> JSONResponse:
    """Reintenta un aviso `no_enviado` o `pendiente` con fallo previo, aunque haya agotado los tres automáticos."""
    sub, rol = _operador(usuario, adaptadores)
    aviso = _cargar_aviso(aviso_id, adaptadores)
    reintentable = es_reintentable_manualmente(aviso.resultado, aviso.intentos) and not (
        aviso.resultado == RESULTADO_PENDIENTE and aviso.intentos == 0
    )
    if not reintentable:
        raise ProblemaHttp(422, "aviso_no_reenviable")
    resultado = _entregar_manual(
        aviso, accion="reintentar", lote_id=None, actor_sub=sub, actor_rol=rol, adaptadores=adaptadores
    )
    return JSONResponse(resultado, headers={"Cache-Control": "no-store"})


__all__ = ["EnvioMasivoSolicitud", "router"]