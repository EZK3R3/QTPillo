"""Avisos salientes (CA-webhook-saliente-ssdd): destino simulado y auditoría de envíos.

| ruta | identidad | qué hace |
|---|---|---|
| `POST /v1/integracion/saliente/mock` | api key | destino simulado: valida `aviso_decision.v1` y cabeceras y responde 200 o 500 `destino_no_disponible` al azar |
| `GET /v1/integracion/avisos` | api key + `Qtpillo-Validador` | listado paginado (filtros resultado/destino/desde/hasta, cursor, límite) |
| `GET /v1/integracion/avisos/conteos` | api key + `Qtpillo-Validador` | conteos `{enviados, no_enviados, pendientes}` |

La vista web Envíos muestra 8 filas por página; el backend pagina genérico (límite 1..100, defecto 20). No expone
claves privadas: solo aviso_id, hash, kid/huella, intentos y último error.
"""

from __future__ import annotations

import logging
import random
from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, Query, Response, status
from fastapi.responses import JSONResponse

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
    responses=respuestas_problema(401, 403, 413, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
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
    responses=respuestas_problema(401, 403, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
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
    responses=respuestas_problema(401, 403, 422, 500, descripciones=DESCRIPCIONES_INTEGRACION),
)
def conteos_avisos(
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
) -> JSONResponse:
    _exigir_validador(usuario, adaptadores)
    datos = {"enviados": 0, "no_enviados": 0, "pendientes": 0} if adaptadores.avisos is None else adaptadores.avisos.conteos()
    return JSONResponse(datos, headers={"Cache-Control": "no-store"})


__all__ = ["router"]