"""Voz de QTPillo (DA-74): `GET /v1/voz` dice si está lista y `POST /v1/voz/audio` lee un texto en WAV.

Orden de `POST /v1/voz/audio`:

1. **Contrato** (`voz_solicitud.v1`, FastAPI): 422 `contrato_invalido` con la ruta del campo, nunca el valor.
2. **Disponible** (`MotorVoz.disponible`): 503 `voz_no_disponible` mientras carga, sin modelo, con error o deshabilitada;
   la web usa entonces la voz del dispositivo.
3. **Identidad**: `sub:<uuid>` si llega un JWT válido y no anónimo, o `ip:<última entrada de X-Forwarded-For>`. Un token
   ausente o inválido no es 401: la ruta es pública y el JWT solo da una identidad más estable para los límites.
4. **Presupuesto** (`LimitadorVoz.admitir(..., registrar=False)`): si la identidad o el proceso ya agotaron su costo,
   429 `limite_voz` con `Retry-After` antes de hacer cola.
5. **Cola** (`ColaVoz.tomar`): sin lugar en el proceso o con demasiadas lecturas en curso de la misma identidad,
   503 `voz_ocupada` + `Retry-After` al instante; si el cliente ya se desconectó, no se sintetiza.
6. **Ejecutor propio** (`ColaVoz.ejecutar`): `preparar` con su tope duro (422 `contrato_invalido`, `$/texto`:
   `no cumple 'maxLength'`, `sin_texto_pronunciable` o `lectura_demasiado_larga`) → cobro del costo real
   (`LimitadorVoz.costo`, caracteres normalizados; 429) → inferencia. Un turno que no empieza en la espera máxima es
   503 `voz_ocupada`, y uno cuyo cliente se fue mientras esperaba no se sintetiza.

La ruta es `async`: la espera de turno no ocupa el threadpool de anyio (que atienden salud, ingesta y verificación) y
la síntesis corre en el ejecutor de la voz. Respuesta 200 `audio/wav` (PCM16 mono al `sample_rate` del modelo) con
`Cache-Control: no-store` y `Content-Length`. Cada petición que llega a la ruta deja una sola línea de log `voz_audio`
con métricas: nunca el texto, la IP ni el JWT (la IP sí queda en el log de acceso de la plataforma, como en toda la
API). No se guarda el texto ni el audio.
"""

from __future__ import annotations

import logging
import time

from fastapi import APIRouter, Request, Response
from starlette.concurrency import run_in_threadpool

from qtpillo_contratos import VozEstadoV1, VozSolicitudV1
from qtpillo_adaptadores.jwt import VerificadorJwt

from qtpillo_api.rutas.asistente import usuario_opcional
from qtpillo_api.rutas.comun import DESCRIPCIONES_VOZ, json_contrato, respuestas_problema
from qtpillo_api.rutas.errores import DETALLES_FIJOS, ProblemaHttp
from qtpillo_api.seguridad.limites import LimitadorVoz, ip_de
from qtpillo_api.voz.cola import ClienteDesconectado, ColaVoz
from qtpillo_api.voz.motor import MotorVoz, Sintesis, TextoNoAdmitido, VozNoDisponible, VozOcupada

router = APIRouter(prefix="/voz", tags=["voz"])
_log = logging.getLogger("qtpillo_api.voz")

MEDIA_WAV = "audio/wav"
CABECERAS_NO_STORE = {"Cache-Control": "no-store"}
RETRY_AFTER_OCUPADA = "2"
ESTADO_DESCONECTADO = 499
DESCRIPCION_AUDIO = "WAV RIFF PCM de 16 bits, mono, a la frecuencia del modelo (16000 Hz para es_ES-carlfm-x_low)."


class RespuestaWav(Response):
    media_type = MEDIA_WAV


def motor_de(request: Request) -> MotorVoz:
    return request.app.state.motor_voz


def _estado(motor: MotorVoz) -> VozEstadoV1:
    return VozEstadoV1(
        version=1,
        disponible=motor.disponible,
        voz=motor.nombre,
        idioma=motor.idioma,
        max_caracteres=motor.max_caracteres,
        velocidades=[int(v) if float(v).is_integer() else v for v in motor.velocidades],
    )


async def identidad_de(request: Request, verificador: VerificadorJwt) -> str:
    """`sub:<uuid>` con un JWT válido y no anónimo (verificado fuera del loop); si no, `ip:<dirección>`."""
    authorization = request.headers.get("authorization")
    usuario = await run_in_threadpool(usuario_opcional, authorization, verificador) if authorization else None
    return f"sub:{usuario.uid}" if usuario is not None else f"ip:{ip_de(request)}"


def _ocupada(exc: VozOcupada) -> ProblemaHttp:
    return ProblemaHttp(503, "voz_ocupada", detail=DETALLES_FIJOS["voz_ocupada"],
                        cabeceras={"Retry-After": RETRY_AFTER_OCUPADA})


def _registrar(caracteres: int, velocidad: float, sintesis: Sintesis | None, normalizados: int | None,
               espera_ms: int | None, resultado: str, causa: str | None, inicio: float) -> None:
    _log.info(
        "voz_audio caracteres=%d normalizados=%s velocidad=%s frases=%s duracion_audio_ms=%s sintesis_ms=%s espera_ms=%s "
        "total_ms=%d resultado=%s causa=%s",
        caracteres, normalizados, velocidad, None if sintesis is None else sintesis.frases,
        None if sintesis is None else sintesis.duracion_audio_ms, None if sintesis is None else sintesis.sintesis_ms,
        espera_ms, round((time.monotonic() - inicio) * 1000), resultado, causa,
    )


@router.get(
    "",
    response_model=VozEstadoV1,
    summary="Estado de la voz de QTPillo",
    description=(
        "Dice si POST /v1/voz/audio puede sintetizar en este proceso y con que limites: nombre de la voz, idioma, "
        "caracteres por peticion y velocidades. disponible es false mientras el modelo carga al arrancar, sin modelo, "
        "si no cargo o con la voz deshabilitada; la web usa entonces la voz del dispositivo. Publica sin credencial y "
        "con Cache-Control: no-store."
    ),
    operation_id="estadoVoz",
    response_description="Estado de la voz (voz_estado.v1), con Cache-Control: no-store.",
    openapi_extra={"security": []},
)
def estado_voz(request: Request) -> Response:
    return json_contrato(_estado(motor_de(request)), 200, CABECERAS_NO_STORE)


@router.post(
    "/audio",
    response_class=RespuestaWav,
    summary="Leer un texto con la voz de QTPillo",
    description=(
        "Sintetiza en el servidor, con la voz de QTPillo (Piper es_ES-carlfm-x_low, ONNX en CPU), una frase de la "
        "pantalla y la devuelve en audio/wav. La web pide una frase a la vez. Lo que se lee, ya normalizado, tiene un "
        "tope (600 caracteres y 6 frases por defecto) y el limite cobra esos caracteres. Sin Authorization responde "
        "igual; con el JWT de una sesion, los limites cuentan por persona en lugar de por direccion de red. No guarda "
        "el texto ni el audio y responde con Cache-Control: no-store."
    ),
    operation_id="sintetizarVoz",
    response_description=DESCRIPCION_AUDIO,
    responses={
        200: {
            "description": DESCRIPCION_AUDIO,
            "content": {MEDIA_WAV: {"schema": {"type": "string", "contentMediaType": MEDIA_WAV}}},
        },
        **respuestas_problema(413, 422, 429, 503, descripciones=DESCRIPCIONES_VOZ),
    },
    openapi_extra={"security": [{}, {"bearer_jwt": []}]},
)
async def sintetizar_voz_http(solicitud: VozSolicitudV1, request: Request) -> Response:
    estado = request.app.state
    motor: MotorVoz = estado.motor_voz
    limitador: LimitadorVoz = estado.limitador_voz
    cola: ColaVoz = estado.cola_voz
    inicio = time.monotonic()
    texto, velocidad = solicitud.texto, float(solicitud.velocidad)
    sintesis: Sintesis | None = None
    medidas: dict[str, int] = {}
    resultado, causa = "error_interno", None
    try:
        if not motor.disponible:
            raise ProblemaHttp(503, "voz_no_disponible", detail=DETALLES_FIJOS["voz_no_disponible"])
        identidad = await identidad_de(request, estado.verificador_jwt)
        limitador.admitir(identidad, registrar=False)
        try:
            turno = cola.tomar(identidad)
        except VozOcupada as exc:
            causa = exc.motivo
            raise _ocupada(exc) from None
        try:
            if await request.is_disconnected():
                resultado = "desconectado"
                return Response(status_code=ESTADO_DESCONECTADO)

            def trabajo() -> Sintesis:
                lectura = motor.preparar(texto, velocidad)
                medidas["normalizados"] = lectura.normalizados
                limitador.admitir(identidad, LimitadorVoz.costo(lectura.normalizados))
                return motor.generar(lectura)

            ejecucion = await cola.ejecutar(trabajo, desconectado=request.is_disconnected)
            sintesis = ejecucion.valor
            medidas["espera_ms"] = ejecucion.espera_ms
        except TextoNoAdmitido as exc:
            raise ProblemaHttp(422, "contrato_invalido", errores=[{"ruta": exc.ruta, "mensaje": exc.motivo}]) from None
        except VozOcupada as exc:
            causa = exc.motivo
            raise _ocupada(exc) from None
        except VozNoDisponible:
            raise ProblemaHttp(503, "voz_no_disponible", detail=DETALLES_FIJOS["voz_no_disponible"]) from None
        except ClienteDesconectado:
            resultado = "desconectado"
            return Response(status_code=ESTADO_DESCONECTADO)
        finally:
            turno.liberar()
        resultado = "ok"
        return RespuestaWav(content=sintesis.wav, headers=CABECERAS_NO_STORE)
    except ProblemaHttp as exc:
        resultado = exc.code
        raise
    finally:
        _registrar(len(texto), velocidad, sintesis, medidas.get("normalizados"), medidas.get("espera_ms"), resultado,
                   causa, inicio)


__all__ = [
    "CABECERAS_NO_STORE",
    "ESTADO_DESCONECTADO",
    "MEDIA_WAV",
    "RespuestaWav",
    "estado_voz",
    "identidad_de",
    "motor_de",
    "router",
    "sintetizar_voz_http",
]
