"""`POST /v1/asistente/respuestas`: respuesta del asistente en `text/event-stream` (`asistente_evento.v1` por línea).

Orden fijo, todo antes de abrir el stream para poder responder `problem+json`:

1. **Límite** (`LimitadorAsistente.admitir`): la identidad es `sub:<uuid>` si llega un JWT válido y no anónimo, o
   `ip:<última entrada de X-Forwarded-For>`; 429 `limite_asistente` con `Retry-After`.
2. **Audiencia**: `personal` solo con ese JWT y rol `validador` o `administrador` leído de `perfiles` con el propio JWT
   (`CacheRoles`, cinco minutos); token ausente, inválido, anónimo o ciudadano → `publico`, nunca 401.
3. **Turno** (`preparar_turno`): reglas del turno → 422 `contrato_invalido` con la ruta del mensaje.
4. **Cupo** (`LimitadorAsistente.tomar_cupo`): 503 `asistente_ocupado`. Con motor configurado se consume además una
   respuesta del cupo diario (`consumir_diario`); agotado, responde la guía sin IA (`causa=cupo_diario_agotado`)
   hasta la medianoche de Bogotá.
5. **Stream**: `StreamingResponse` sobre el generador síncrono del dominio (se itera en el threadpool) con
   `Cache-Control: no-store` y `X-Accel-Buffering: no`. Cada evento es `data: <json>\\n\\n` y el último es `fin` o
   `error`. El cupo se libera en el `finally` del envoltorio (y vence por arrendamiento si una desconexión lo deja
   abierto) y se escribe una sola línea de log `asistente_respuesta` con métricas: nunca mensajes, respuestas,
   resultados, JWT ni claves.
"""

from __future__ import annotations

import logging
import time
from collections.abc import Iterator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from qtpillo_contratos import AsistenteConsultaV1, AsistenteEventoV1
from qtpillo_dominio.asistente import MetricasTurno, cargar_conocimiento, preparar_turno, responder_asistente
from qtpillo_dominio.asistente.conocimiento import Audiencia, Conocimiento
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_adaptadores.jwt import VerificadorJwt, extraer_bearer

from qtpillo_api.dependencias import Adaptadores, CacheRoles
from qtpillo_api.rutas.comun import DESCRIPCIONES_ASISTENTE, respuestas_problema
from qtpillo_api.rutas.errores import desde_error_dominio
from qtpillo_api.seguridad.limites import LimitadorAsistente, ip_de

router = APIRouter(prefix="/asistente", tags=["asistente"])
_log = logging.getLogger("qtpillo_api.asistente")

MEDIA_SSE = "text/event-stream"
CABECERAS_SSE = {"Cache-Control": "no-store", "X-Accel-Buffering": "no"}
ROLES_PERSONAL = frozenset({"validador", "administrador"})
DESCRIPCION_200 = (
    "Stream text/event-stream: cada evento es una linea `data: <json>` seguida de una linea vacia, y el JSON cumple "
    "asistente_evento.v1 (texto, herramientas, fin o error). Termina con exactamente un evento fin o error."
)


class RespuestaEventos(StreamingResponse):
    """`text/event-stream`; Starlette agrega `; charset=utf-8` a todo tipo `text/`."""

    media_type = MEDIA_SSE


def usuario_opcional(authorization: str | None, verificador: VerificadorJwt) -> Usuario | None:
    """Usuario del `Bearer` si el JWT es válido y no anónimo; cualquier otro caso es `None` (público), nunca 401."""
    if not authorization:
        return None
    try:
        usuario = verificador.verificar(extraer_bearer(authorization))
    except Exception:  # noqa: BLE001 — un token inválido baja a la audiencia pública
        return None
    return None if usuario.anonimo else usuario


def audiencia_de(usuario: Usuario | None, roles: CacheRoles) -> Audiencia:
    return "personal" if usuario is not None and roles.rol(usuario) in ROLES_PERSONAL else "publico"


def conocimiento_de(request: Request) -> Conocimiento:
    conocimiento = getattr(request.app.state, "conocimiento_asistente", None)
    return conocimiento if conocimiento is not None else cargar_conocimiento()


def _registrar(metricas: MetricasTurno, inicio: float, primer_texto: float | None, cancelado: bool) -> None:
    ms = lambda t: None if t is None else round((t - inicio) * 1000)  # noqa: E731
    _log.info(
        "asistente_respuesta audiencia=%s motivo=%s degradado=%s causa=%s causa_motor=%s marcado_retirado=%s invalidas=%s "
        "ajustes=%s error=%s "
        "rondas=%d llamadas_motor=%d "
        "herramientas_pedidas=%d herramientas_invalidas=%d herramientas_emitidas=%d ocultaciones=%d caracteres=%d "
        "tokens_entrada=%s tokens_salida=%s primer_texto_ms=%s duracion_ms=%s cancelado=%s modelo=%s "
        "prompt_version=%s conocimiento_version=%s",
        metricas.audiencia, metricas.motivo, metricas.degradado, metricas.extra.get("causa_degradado"),
        metricas.extra.get("causa_motor"), bool(metricas.extra.get("marcado_retirado")), metricas.extra.get("invalidas"),
        metricas.extra.get("ajustes"), metricas.error,
        metricas.rondas, metricas.llamadas_motor, metricas.herramientas_pedidas, metricas.herramientas_invalidas,
        metricas.herramientas_emitidas, metricas.ocultaciones, metricas.caracteres, metricas.tokens_entrada,
        metricas.tokens_salida, ms(primer_texto), ms(time.monotonic()), cancelado, metricas.modelo,
        metricas.prompt_version, metricas.conocimiento_version,
    )


def transmitir(eventos: Iterator[AsistenteEventoV1], liberar, metricas: MetricasTurno, inicio: float) -> Iterator[bytes]:  # noqa: ANN001
    """Envoltorio del stream: marco SSE, un `error` si el dominio falla sin cerrar, cupo liberado y log al final."""
    primer_texto: float | None = None
    terminal = False
    try:
        for evento in eventos:
            if evento.tipo == "texto" and primer_texto is None:
                primer_texto = time.monotonic()
            terminal = evento.tipo in {"fin", "error"}
            yield f"data: {evento.model_dump_json(exclude_unset=True)}\n\n".encode("utf-8")
    except Exception as exc:  # noqa: BLE001 — el stream ya empezó: se cierra con un evento error, sin traza
        _log.error("asistente_error tipo=%s", type(exc).__name__)
        metricas.error = "error_interno"
        if not terminal:
            terminal = True
            yield b'data: {"tipo":"error","code":"error_interno"}\n\n'
    finally:
        cerrar = getattr(eventos, "close", None)
        if callable(cerrar):
            cerrar()
        liberar()
        _registrar(metricas, inicio, primer_texto, cancelado=not terminal)


@router.post(
    "/respuestas",
    response_class=RespuestaEventos,
    summary="Respuesta del asistente en streaming",
    description=(
        "Asistente de QTPillo con conocimiento curado y herramientas que la web ejecuta en el dispositivo. Sin "
        "Authorization, o con un token invalido, anonimo o de ciudadano, responde a la audiencia publica; con el JWT de "
        "un validador o administrador, a la del personal. No guarda conversaciones."
    ),
    operation_id="responderAsistente",
    response_description=DESCRIPCION_200,
    responses={200: {"model": AsistenteEventoV1, "description": DESCRIPCION_200},
               **respuestas_problema(413, 422, 429, 503, descripciones=DESCRIPCIONES_ASISTENTE)},
    openapi_extra={"security": [{}, {"bearer_jwt": []}]},
)
def responder_asistente_http(consulta: AsistenteConsultaV1, request: Request) -> StreamingResponse:
    estado = request.app.state
    adaptadores: Adaptadores = estado.adaptadores
    limitador: LimitadorAsistente = estado.limitador_asistente
    inicio = time.monotonic()

    usuario = usuario_opcional(request.headers.get("authorization"), estado.verificador_jwt)
    limitador.admitir(f"sub:{usuario.uid}" if usuario is not None else f"ip:{ip_de(request)}")
    audiencia = audiencia_de(usuario, estado.roles_asistente)
    try:
        turno = preparar_turno(consulta, audiencia=audiencia, conocimiento=conocimiento_de(request), reloj=adaptadores.reloj)
    except ErrorDominio as exc:
        raise desde_error_dominio(exc) from exc
    cupo = limitador.tomar_cupo()
    motor, causa = adaptadores.motor_asistente, "motor_no_configurado"
    if motor is not None and not limitador.consumir_diario():
        motor, causa = None, "cupo_diario_agotado"
    metricas = MetricasTurno()
    eventos = responder_asistente(turno, motor=motor, metricas=metricas, causa_sin_motor=causa)
    return RespuestaEventos(transmitir(eventos, cupo.liberar, metricas, inicio), headers=CABECERAS_SSE)


__all__ = [
    "CABECERAS_SSE",
    "MEDIA_SSE",
    "RespuestaEventos",
    "audiencia_de",
    "conocimiento_de",
    "router",
    "transmitir",
    "usuario_opcional",
]
