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

Toda ruta va con `RutaIntegracion`: `Cache-Control: no-store` en toda respuesta (también errores), errores en
`problema.v1`, rechazos de api key frenados por dirección antes de la base y una fila de `auditoria_log` por llamada
(`integracion.avisos_*`, con el cliente, el validador que actúa, la duración y el resultado). Scopes del catálogo de
`clientes_integracion`: consultar (listado, conteos, estadísticas, historial) exige `expedientes:leer`; enviar,
reintentar y el envío masivo exigen `expedientes:decidir`. Enviar, reintentar y el envío masivo cuentan en
`LimitadorAvisos` por validador (cada aviso del lote cuesta 1; 429 `limite_llamadas`) y el lote admite como mucho
`MAX_AVISOS_LOTE` avisos. Un aviso cuyo reporte fue purgado no se reenvía: 409 `reporte_purgado` (lo decide el
repositorio de avisos con `reporte_purgado(reporte_id)`; mientras no lo ofrezca, la comprobación no aplica).

La vía manual registra cada acción (actor, hora, resultado) en `avisos_intervenciones_manuales` y **nunca** toca el
presupuesto automático: si falla, el aviso sigue recuperable y, si tenía `pendiente`, el worker puede reintentarlo.
La vista web Envíos muestra 8 filas por página; el backend pagina genérico (límite 1..100, defecto 20). No expone
claves privadas: solo aviso_id, hash, kid/huella, intentos, último error/causa visible y actor/hora de la vía manual.
"""

from __future__ import annotations

import logging
import random
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Header, Query, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from qtpillo_contratos import AvisoDecisionV1
from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.casos_uso.integracion import LIMITE_MAXIMO, LIMITE_POR_DEFECTO, SCOPE_DECIDIR, SCOPE_LEER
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
from qtpillo_adaptadores.traduccion import LISTA_AVISOS, traducir_excepcion
from qtpillo_adaptadores.webhook_destino import entrega_no_intentada
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion
from qtpillo_dominio.modelos import RegistroAuditoria

from qtpillo_api.dependencias import Adaptadores, AdaptadoresApp, ClienteActual, ServicioPeticion, ValidadorOpcional
from qtpillo_api.rutas.comun import DESCRIPCIONES_INTEGRACION, respuestas_problema
from qtpillo_api.rutas.errores import DETALLES_FIJOS, RETRY_AFTER_DEPENDENCIA, ProblemaHttp
from qtpillo_api.rutas.integracion import RutaIntegracion
from qtpillo_api.seguridad.limites import LimitadorAvisos

_log = logging.getLogger("qtpillo_api.avisos")

router = APIRouter(tags=["avisos"], route_class=RutaIntegracion)
MAX_AVISOS_LOTE = 50
# Textos de error de estas rutas: los del espejo de integración más los propios de los avisos.
DESCRIPCIONES_AVISOS = {
    **DESCRIPCIONES_INTEGRACION,
    403: (
        "Prohibido (scope_insuficiente: consultar exige expedientes:leer y enviar o reintentar, expedientes:decidir | "
        "validador_invalido | no_autorizado: el JWT de Qtpillo-Validador no es de un validador o administrador)."
    ),
    404: "El aviso no existe (aviso_no_encontrado).",
    409: (
        "El reporte del aviso fue purgado por la retencion y no se reenvia (reporte_purgado), u otro proceso tiene "
        "reclamado el aviso o ya no esta disponible para un envio manual (aviso_ocupado)."
    ),
    422: "No cumple el contrato (contrato_invalido | aviso_no_reenviable | confirmacion_requerida).",
    429: (
        "Demasiadas credenciales rechazadas desde la misma direccion, o el validador supero sus envios manuales en la "
        "ventana (limite_llamadas). Cabecera Retry-After en segundos."
    ),
    503: (
        "El cupo de entregas salientes del proceso esta lleno y el aviso no se intento enviar (destino_ocupado); no "
        "queda registrada ninguna intervencion. Cabecera Retry-After en segundos."
    ),
}

RESULTADOS = (RESULTADO_ENVIADO, RESULTADO_NO_ENVIADO, RESULTADO_PENDIENTE)
ROL_VALIDADOR = "validador"
ROL_ADMIN = "administrador"
LONGITUD_MAXIMA_CURSOR = 160
DIAS_MAXIMOS_ESTADISTICAS = 366


class EnvioMasivoSolicitud(BaseModel):
    """Cuerpo del envío masivo: los avisos elegidos y la confirmación explícita del operador."""

    aviso_ids: list[UUID] = Field(max_length=MAX_AVISOS_LOTE)
    confirmado: bool = False


@contextmanager
def _invocacion(
    request: Request,
    servicio: ServicioPeticion,
    cliente: ClienteIntegracion,
    scope: str,
    *,
    validador: object = None,
    aviso_id: UUID | None = None,
) -> Iterator[dict[str, object]]:
    """Una llamada de avisos: exige `scope` y deja exactamente una fila de auditoría con el desenlace (el `code` del
    error o `ok`), el validador que actúa, la duración y lo que la ruta añada al `detalle` que se le entrega."""
    accion = getattr(request.state, "accion_integracion", "integracion.avisos_consultados")
    inicio = time.monotonic()
    detalle: dict[str, object] = {} if aviso_id is None else {"aviso_id": str(aviso_id)}

    def auditar(resultado: str) -> None:
        auditar_sin_fallar(
            servicio,
            RegistroAuditoria(
                accion=accion,
                actor_tipo="integracion",
                resultado=resultado,
                actor_id=getattr(validador, "uid", None),
                cliente_integracion_id=cliente.id,
                duracion_ms=round((time.monotonic() - inicio) * 1000),
                detalle=detalle,
            ),
        )

    if not cliente.tiene_scope(scope):
        auditar("scope_insuficiente")
        raise ErrorDominio("scope_insuficiente", "prohibido")
    try:
        yield detalle
    except ProblemaHttp as exc:
        auditar(exc.code)
        raise
    except ErrorDominio as exc:
        auditar(exc.code)
        raise
    except Exception:
        auditar("error_interno")
        raise
    auditar("ok")


def _admitir_envios(request: Request, sub: str, cantidad: int) -> None:
    """Cuenta `cantidad` envíos manuales del validador `sub`; al superar su ventana, 429 `limite_llamadas`."""
    limitador: LimitadorAvisos = request.app.state.limitador_avisos
    limitador.admitir(f"sub:{sub}", max(1, cantidad))


def _reclamar(aviso: AvisoSaliente, adaptadores: Adaptadores) -> None:
    """Reclama el aviso en modo manual antes de entregarlo (`reclamar(aviso_id, manual=True)`: un `pendiente` o un
    `no_enviado`, sin esperar el siguiente intento automático ni su tope), así nunca lo entregan a la vez dos procesos
    (el worker, el primer intento en línea u otra persona). La intervención registrada después usa ese reclamo, que la
    base valida y libera. Si otro proceso tiene un reclamo vigente, o el aviso ya se envió o se purgó, `reclamar`
    devuelve False: 409 `aviso_ocupado` sin enviar nada."""
    reclamar = getattr(adaptadores.avisos, "reclamar", None)
    if callable(reclamar) and not reclamar(aviso.aviso_id, manual=True):
        raise ProblemaHttp(409, "aviso_ocupado", detail=DETALLES_FIJOS["aviso_ocupado"])


def _liberar(aviso: AvisoSaliente, adaptadores: Adaptadores) -> None:
    """Suelta el reclamo de un aviso cuya entrega no llegó a intentarse; si no se puede, el reclamo vence solo."""
    liberar = getattr(adaptadores.avisos, "liberar", None)
    if not callable(liberar):
        return
    try:
        liberar(aviso.aviso_id)
    except Exception:  # noqa: BLE001 — el 503 sale igual; el reclamo vence solo
        _log.warning("reclamo no liberado aviso_id=%s", aviso.aviso_id)


def _desde_base(exc: Exception) -> Exception:
    """Un error de la base que deja pasar el repositorio de avisos, como `ErrorDominio` de `LISTA_AVISOS`
    (`aviso_sin_reclamo` → `aviso_ocupado`, `aviso_purgado` → `reporte_purgado`, `aviso_transicion_invalida` →
    `aviso_no_reenviable`…); cualquier otra excepción sigue igual."""
    if isinstance(exc, (ProblemaHttp, ErrorDominio)) or getattr(exc, "sqlstate", None) is None:
        return exc
    return traducir_excepcion(exc, LISTA_AVISOS)


def _exigir_no_purgado(aviso: AvisoSaliente, adaptadores: Adaptadores) -> None:
    """409 `reporte_purgado` si el repositorio sabe que el reporte del aviso fue purgado por la retención."""
    purgado = getattr(adaptadores.avisos, "reporte_purgado", None)
    if callable(purgado) and purgado(aviso.reporte_id):
        raise ProblemaHttp(409, "reporte_purgado", detail=DETALLES_FIJOS["reporte_purgado"])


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
    """Reclama el aviso (`_reclamar`), lo entrega por la vía manual y registra la intervención, en ese orden; usa el
    destino **vigente** al momento del intento.

    Nunca transmite un cuerpo sin firma. El resultado no borra el historial y no toca `avisos_salientes.intentos`.
    """
    avisos = adaptadores.avisos
    if avisos is None:
        raise ProblemaHttp(502, "base_datos_no_disponible")
    try:
        return _reclamar_y_entregar(
            aviso, accion=accion, lote_id=lote_id, actor_sub=actor_sub, actor_rol=actor_rol, adaptadores=adaptadores
        )
    except Exception as exc:
        traducido = _desde_base(exc)
        if traducido is exc:
            raise
        raise traducido from exc


def _reclamar_y_entregar(
    aviso: AvisoSaliente,
    *,
    accion: str,
    lote_id: UUID | None,
    actor_sub: str,
    actor_rol: str,
    adaptadores: Adaptadores,
) -> dict[str, object]:
    avisos = adaptadores.avisos
    publicador = adaptadores.publicador
    _reclamar(aviso, adaptadores)
    config = avisos.configuracion()
    destino = str(config.get("destino") or "mock")
    url = str(config["url_real"]) if destino == "real" and config.get("url_real") else None
    if aviso.firma_b64 is None or aviso.hash_cuerpo is None:
        # Sin firma o sin hash (aviso purgado) no se transmite: el destino no podría verificar el cuerpo.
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
        if entrega_no_intentada(error):
            # El cupo de entregas del proceso estaba lleno y nada salió: sin intervención registrada, se suelta el
            # reclamo (el aviso queda como estaba y el worker o un nuevo intento pueden tomarlo) y 503 para reintentar.
            _liberar(aviso, adaptadores)
            raise ProblemaHttp(
                503, "destino_ocupado", detail=DETALLES_FIJOS["destino_ocupado"],
                cabeceras={"Retry-After": RETRY_AFTER_DEPENDENCIA["destino_ocupado"]},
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
    responses=respuestas_problema(401, 403, 422, 429, 500, descripciones=DESCRIPCIONES_AVISOS),
)
def listar_avisos(
    request: Request,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    resultado: Annotated[str | None, Query()] = None,
    destino: Annotated[str | None, Query()] = None,
    desde: Annotated[datetime | None, Query()] = None,
    hasta: Annotated[datetime | None, Query()] = None,
    limite: Annotated[int, Query(ge=1, le=LIMITE_MAXIMO)] = LIMITE_POR_DEFECTO,
    cursor: Annotated[str | None, Query()] = None,
) -> JSONResponse:
    with _invocacion(request, servicio, cliente, SCOPE_LEER, validador=usuario):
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
    responses=respuestas_problema(401, 403, 422, 429, 500, descripciones=DESCRIPCIONES_AVISOS),
)
def conteos_avisos(
    request: Request,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> JSONResponse:
    with _invocacion(request, servicio, cliente, SCOPE_LEER, validador=usuario):
        _exigir_validador(usuario, adaptadores)
        vacios = {"enviados": 0, "no_enviados": 0, "pendientes": 0}
        datos = vacios if adaptadores.avisos is None else adaptadores.avisos.conteos()
    return JSONResponse(datos)


def _normalizar_instante(valor: datetime) -> datetime:
    """Fechas de consulta sin zona se interpretan como UTC; evita comparar aware con naive."""
    return valor if valor.tzinfo is not None else valor.replace(tzinfo=timezone.utc)


@router.get(
    "/integracion/avisos/estadisticas",
    response_class=Response,
    summary="Estadísticas operativas de avisos por período",
    operation_id="estadisticasAvisosSalientes",
    responses=respuestas_problema(401, 403, 422, 429, 500, descripciones=DESCRIPCIONES_AVISOS),
)
def estadisticas_avisos(
    request: Request,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
    desde: Annotated[datetime, Query(description="Inicio del período (ISO 8601); obligatorio.")],
    hasta: Annotated[datetime, Query(description="Fin del período (ISO 8601); obligatorio.")],
) -> JSONResponse:
    """Conteos y desgloses del período elegido por el operador; sin `desde`/`hasta` no hay período (422)."""
    with _invocacion(request, servicio, cliente, SCOPE_LEER, validador=usuario):
        _exigir_validador(usuario, adaptadores)
        inicio, fin = _normalizar_instante(desde), _normalizar_instante(hasta)
        if fin < inicio or (fin - inicio) > timedelta(days=DIAS_MAXIMOS_ESTADISTICAS):
            raise ProblemaHttp(422, "contrato_invalido")
        if adaptadores.avisos is None:
            datos: object = {"pendientes": 0, "enviados": 0, "fallidos": 0, "por_destino": [], "por_causa": []}
        else:
            datos = adaptadores.avisos.estadisticas(inicio, fin)
    return JSONResponse(datos)


@router.get(
    "/integracion/avisos/{aviso_id}/historial",
    response_class=Response,
    summary="Historial automático y manual de un aviso",
    operation_id="historialAvisoSaliente",
    responses=respuestas_problema(401, 403, 422, 429, 500, descripciones=DESCRIPCIONES_AVISOS),
)
def historial_aviso(
    aviso_id: UUID,
    request: Request,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> JSONResponse:
    """Historial del aviso con el origen distinguido: `auto` (worker) y `manual` (actor/hora/resultado)."""
    with _invocacion(request, servicio, cliente, SCOPE_LEER, validador=usuario, aviso_id=aviso_id):
        _exigir_validador(usuario, adaptadores)
        items = [] if adaptadores.avisos is None else adaptadores.avisos.historial_aviso(aviso_id)
    return JSONResponse({"aviso_id": str(aviso_id), "items": items})


@router.post(
    "/integracion/avisos/enviar",
    response_class=Response,
    summary="Envío masivo confirmado de avisos pendientes",
    operation_id="enviarAvisosMasivo",
    responses=respuestas_problema(401, 403, 413, 422, 429, 500, descripciones=DESCRIPCIONES_AVISOS),
)
def enviar_masivo(
    solicitud: EnvioMasivoSolicitud,
    request: Request,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> JSONResponse:
    """Procesa cada aviso pendiente elegido y devuelve su resultado; sin `confirmado:true` no envía nada."""
    with _invocacion(request, servicio, cliente, SCOPE_DECIDIR, validador=usuario) as detalle:
        return _enviar_masivo(solicitud, request, usuario, adaptadores, detalle)


def _enviar_masivo(
    solicitud: EnvioMasivoSolicitud, request: Request, usuario: object, adaptadores: Adaptadores, detalle: dict[str, object]
) -> JSONResponse:
    sub, rol = _operador(usuario, adaptadores)
    if not solicitud.confirmado:
        raise ProblemaHttp(422, "confirmacion_requerida")
    avisos = adaptadores.avisos
    if avisos is None:
        raise ProblemaHttp(502, "base_datos_no_disponible")
    ids = list(dict.fromkeys(solicitud.aviso_ids))
    detalle["avisos"] = len(ids)
    _admitir_envios(request, sub, len(ids))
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
        try:
            _exigir_no_purgado(aviso, adaptadores)
        except ProblemaHttp as exc:
            resultados.append(
                {"aviso_id": str(identificador), "ok": False, "http_status": None, "causa_visible": None, "motivo": exc.code}
            )
            continue
        try:
            resultado = _entregar_manual(
                aviso, accion="envio_masivo", lote_id=lote_id, actor_sub=sub, actor_rol=rol, adaptadores=adaptadores
            )
        except (ProblemaHttp, ErrorDominio) as exc:
            # Ocupado por la entrega automática, purgado o cerrado mientras tanto: ese aviso no se envía.
            resultados.append(
                {"aviso_id": str(identificador), "ok": False, "http_status": None, "causa_visible": None, "motivo": exc.code}
            )
            continue
        resultado["motivo"] = None
        if resultado["ok"]:
            exitos += 1
        resultados.append(resultado)
    avisos.registrar_evento_masivo(lote_id, sub, rol, "completado", len(ids), exitos, len(ids) - exitos)
    detalle.update({"lote_id": str(lote_id), "exitos": exitos})
    return JSONResponse({"lote_id": str(lote_id), "resultados": resultados})


@router.post(
    "/integracion/avisos/{aviso_id}/enviar",
    response_class=Response,
    summary="Envío manual individual de un aviso pendiente",
    operation_id="enviarAvisoSaliente",
    responses=respuestas_problema(401, 403, 404, 409, 413, 422, 429, 500, 503, descripciones=DESCRIPCIONES_AVISOS),
)
def enviar_aviso(
    aviso_id: UUID,
    request: Request,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> JSONResponse:
    """Envía un aviso `pendiente` por la vía manual; un aviso ya `enviado` no se reenvía (422)."""
    with _invocacion(request, servicio, cliente, SCOPE_DECIDIR, validador=usuario, aviso_id=aviso_id) as detalle:
        sub, rol = _operador(usuario, adaptadores)
        aviso = _cargar_aviso(aviso_id, adaptadores)
        if aviso.resultado != RESULTADO_PENDIENTE:
            raise ProblemaHttp(422, "aviso_no_reenviable")
        _exigir_no_purgado(aviso, adaptadores)
        _admitir_envios(request, sub, 1)
        resultado = _entregar_manual(
            aviso, accion="enviar", lote_id=None, actor_sub=sub, actor_rol=rol, adaptadores=adaptadores
        )
        detalle["entregado"] = bool(resultado["ok"])
    return JSONResponse(resultado)


@router.post(
    "/integracion/avisos/{aviso_id}/reintentar",
    response_class=Response,
    summary="Reintento manual recuperable de un aviso fallido",
    operation_id="reintentarAvisoSaliente",
    responses=respuestas_problema(401, 403, 404, 409, 413, 422, 429, 500, 503, descripciones=DESCRIPCIONES_AVISOS),
)
def reintentar_aviso(
    aviso_id: UUID,
    request: Request,
    cliente: ClienteActual,
    usuario: ValidadorOpcional,
    adaptadores: AdaptadoresApp,
    servicio: ServicioPeticion,
) -> JSONResponse:
    """Reintenta un aviso `no_enviado` o `pendiente` con fallo previo, aunque haya agotado los tres automáticos."""
    with _invocacion(request, servicio, cliente, SCOPE_DECIDIR, validador=usuario, aviso_id=aviso_id) as detalle:
        sub, rol = _operador(usuario, adaptadores)
        aviso = _cargar_aviso(aviso_id, adaptadores)
        reintentable = es_reintentable_manualmente(aviso.resultado, aviso.intentos) and not (
            aviso.resultado == RESULTADO_PENDIENTE and aviso.intentos == 0
        )
        if not reintentable:
            raise ProblemaHttp(422, "aviso_no_reenviable")
        _exigir_no_purgado(aviso, adaptadores)
        _admitir_envios(request, sub, 1)
        resultado = _entregar_manual(
            aviso, accion="reintentar", lote_id=None, actor_sub=sub, actor_rol=rol, adaptadores=adaptadores
        )
        detalle["entregado"] = bool(resultado["ok"])
    return JSONResponse(resultado)


__all__ = ["DESCRIPCIONES_AVISOS", "MAX_AVISOS_LOTE", "EnvioMasivoSolicitud", "router"]