"""AS-R20 — `MotorInnti` con `httpx.MockTransport`: streaming, herramientas por fragmentos, marcado de herramientas en el
texto, plazos del primer byte, reintentos, cortes y secretos."""

from __future__ import annotations

import gzip
import json
import socket
import threading
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from collections.abc import Callable, Iterator
from typing import Any

import httpx
import pytest

from qtpillo_adaptadores.configuracion import ErrorConfiguracion, destino_innti_aprobado, validar_url_innti
from qtpillo_adaptadores.innti import ConfiguracionInnti, FiltroMarcado, MarcadoIlegible, MotorInnti, mensajes_openai, parsear_marcado
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.puertos import (
    FinMotor,
    HerramientaMotor,
    LlamadaMotor,
    MensajeMotor,
    PeticionMotor,
    TextoMotor,
)

CLAVE = "sk-clave-de-prueba-que-nunca-se-registra"
SSE = {"content-type": "text/event-stream; charset=utf-8", "x-litellm-call-id": "llm-traza-1", "x-litellm-response-cost": "0.00042"}
PETICION = PeticionMotor(
    (
        MensajeMotor("sistema", "REGLAS ESTABLES"),
        MensajeMotor("sistema", "CONTEXTO DEL TURNO"),
        MensajeMotor("usuario", "¿Tengo pico y placa? SECRETO-DEL-USUARIO"),
        MensajeMotor("asistente", "", (LlamadaMotor("call_1", "consultar_pico_y_placa", '{"ciudad": "Cali"}'),)),
        MensajeMotor("herramienta", '{"aplica": false}', llamada_id="call_1", nombre="consultar_pico_y_placa"),
    ),
    (
        HerramientaMotor("consultar_pico_y_placa", "Calcula pico y placa",
                         {"type": "object", "properties": {"ciudad": {"type": "string"}, "placa": {"type": "string"},
                                                           "digito": {"type": "integer"}}}),
        HerramientaMotor("consultar_infracciones", "Catálogo", {"type": "object", "properties": {"codigo": {"type": "string"}}}),
    ),
)
HERRAMIENTAS = {h.nombre: dict(h.parametros) for h in PETICION.herramientas}


def sse(*eventos: Any, fin: bool = True) -> list[bytes]:
    partes = [f"data: {json.dumps(e, ensure_ascii=False) if not isinstance(e, str) else e}\n\n".encode() for e in eventos]
    return partes + ([b"data: [DONE]\n\n"] if fin else [])


def delta(**campos: Any) -> dict:
    return {"model": "innti-dev", "choices": [{"index": 0, "delta": campos, "finish_reason": None}]}


def cierre(motivo: str = "stop") -> dict:
    return {"model": "innti-dev", "choices": [{"index": 0, "delta": {}, "finish_reason": motivo}]}


USO = {"choices": [], "usage": {"prompt_tokens": 1500, "completion_tokens": 42, "prompt_tokens_details": {"cached_tokens": 1024}}}


class Guion:
    """Transporte que responde en orden y registra cada petición."""

    def __init__(self, *respuestas: Callable[[httpx.Request], httpx.Response] | Exception) -> None:
        self.respuestas = list(respuestas)
        self.peticiones: list[httpx.Request] = []

    def __call__(self, peticion: httpx.Request) -> httpx.Response:
        self.peticiones.append(peticion)
        siguiente = self.respuestas.pop(0)
        if isinstance(siguiente, Exception):
            raise siguiente
        return siguiente(peticion)


def stream(partes: list[bytes], *, estado: int = 200, cabeceras: dict | None = None, error: Exception | None = None,
           pausas: dict[int, float] | None = None):
    """Respuesta con los trozos `partes`; `pausas[i]` duerme antes del trozo `i` (en el hilo lector)."""

    def iterar() -> Iterator[bytes]:
        for indice, parte in enumerate(partes):
            if pausas and indice in pausas:
                time.sleep(pausas[indice])
            yield parte
        if error is not None:
            raise error

    def responder(peticion: httpx.Request) -> httpx.Response:
        return httpx.Response(estado, headers=cabeceras or SSE, content=iterar(), request=peticion)

    return responder


def motor(guion: Guion, *, config: ConfiguracionInnti | None = None, eventos: list | None = None,
          reloj: Callable[[], float] | None = None, esperas: list | None = None) -> MotorInnti:
    observador = (lambda e: eventos.append(dict(e))) if eventos is not None else None
    return MotorInnti(
        config or ConfiguracionInnti(api_key=CLAVE),
        cliente=httpx.Client(transport=httpx.MockTransport(guion)),
        observador=observador,
        reloj=reloj or (lambda: 0.0),
        dormir=(lambda s: esperas.append(s)) if esperas is not None else (lambda s: None),
        generador_id=lambda: "00000000-0000-4000-8000-000000000001",
    )


def fragmentos(m: MotorInnti, peticion: PeticionMotor = PETICION) -> list:
    return list(m.transmitir(peticion))


def falla(m: MotorInnti) -> tuple[ErrorDominio, list]:
    recibidos: list = []
    with pytest.raises(ErrorDominio) as exc:
        for fragmento in m.transmitir(PETICION):
            recibidos.append(fragmento)
    assert exc.value.tipo == "dependencia"
    return exc.value, recibidos


def test_texto_en_streaming_con_uso_y_cuerpo_openai() -> None:
    guion = Guion(stream(sse(delta(role="assistant"), delta(content="Hola, "), delta(content="te ayudo."), cierre(), USO)))
    eventos: list = []
    salida = fragmentos(motor(guion, eventos=eventos))
    assert salida == [TextoMotor("Hola, "), TextoMotor("te ayudo."),
                      FinMotor(modelo="innti-dev", motivo="stop", tokens_entrada=1500, tokens_salida=42)]
    peticion = guion.peticiones[0]
    assert str(peticion.url) == "https://litellm.quipux.com/v1/chat/completions"
    assert peticion.headers["authorization"] == f"Bearer {CLAVE}" and peticion.headers["accept"] == "text/event-stream"
    assert peticion.headers["x-request-id"] == "00000000-0000-4000-8000-000000000001"
    cuerpo = json.loads(peticion.content)
    assert cuerpo["model"] == "innti-dev" and cuerpo["stream"] is True and cuerpo["stream_options"] == {"include_usage": True}
    assert cuerpo["reasoning_effort"] == "minimal" and cuerpo["max_tokens"] == 1200 and cuerpo["temperature"] == 0.2
    assert cuerpo["tool_choice"] == "auto" and [t["function"]["name"] for t in cuerpo["tools"]] == list(HERRAMIENTAS)
    assert [m["role"] for m in cuerpo["messages"]] == ["system", "system", "user", "assistant", "tool"]
    assert cuerpo["messages"][0]["content"] == "REGLAS ESTABLES" and cuerpo["messages"][1]["content"] == "CONTEXTO DEL TURNO"
    assert cuerpo["messages"][3]["tool_calls"][0] == {"id": "call_1", "type": "function",
                                                      "function": {"name": "consultar_pico_y_placa", "arguments": '{"ciudad": "Cali"}'}}
    assert cuerpo["messages"][4] == {"role": "tool", "tool_call_id": "call_1", "name": "consultar_pico_y_placa", "content": '{"aplica": false}'}
    evento = eventos[0]
    assert evento["resultado"] == "ok" and evento["tokens_cache"] == 1024 and evento["costo"] == 0.00042
    assert evento["proveedor_traza_id"] == "llm-traza-1" and evento["intentos"] == 1 and evento["estado_http"] == 200
    assert evento["reintentos"] is None and evento["causa"] is None and evento["marcado"] is False
    assert "SECRETO-DEL-USUARIO" not in json.dumps(evento) and "Hola" not in json.dumps(evento) and CLAVE not in json.dumps(evento)


def test_herramientas_en_varios_fragmentos_por_index() -> None:
    partes = sse(
        delta(tool_calls=[{"index": 0, "id": "call_a", "type": "function", "function": {"name": "consultar_pico_y_placa", "arguments": ""}}]),
        delta(tool_calls=[{"index": 0, "function": {"arguments": '{"ciudad": "Me'}}]),
        delta(tool_calls=[{"index": 1, "id": "call_b", "function": {"name": "verificar_expediente", "arguments": '{"numero": '}}]),
        delta(tool_calls=[{"index": 0, "function": {"arguments": 'dellín"}'}}]),
        delta(tool_calls=[{"index": 1, "function": {"arguments": '"QTP-2026-000001"}'}}]),
        cierre("tool_calls"),
    )
    salida = fragmentos(motor(Guion(stream(partes))))
    assert salida[:2] == [LlamadaMotor("call_a", "consultar_pico_y_placa", '{"ciudad": "Medellín"}'),
                          LlamadaMotor("call_b", "verificar_expediente", '{"numero": "QTP-2026-000001"}')]
    assert salida[2].motivo == "tool_calls" and salida[2].tokens_entrada is None


def test_eventos_en_varias_lineas_comentarios_crlf_y_trozos_arbitrarios() -> None:
    crudo = (b": ping\r\n\r\nevent: message\r\ndata: {\"choices\": [{\"delta\": {\"content\": \"a\\u00f1o\"}}],\r\n"
             b"data:  \"model\": \"innti-dev\"}\r\n\r\n" + b"".join(sse(cierre())))
    partes = [crudo[i : i + 3] for i in range(0, len(crudo), 3)]
    salida = fragmentos(motor(Guion(stream(partes))))
    assert salida[0] == TextoMotor("año") and isinstance(salida[-1], FinMotor)


def test_429_se_reintenta_una_vez_con_espera_acotada() -> None:
    esperas: list = []
    guion = Guion(stream([], estado=429, cabeceras={"retry-after": "30"}), stream(sse(delta(content="ok"), cierre())))
    eventos: list = []
    salida = fragmentos(motor(guion, esperas=esperas, eventos=eventos))
    assert salida[0] == TextoMotor("ok") and len(guion.peticiones) == 2 and esperas == [2.0]
    assert eventos[0]["intentos"] == 2


def test_connect_error_se_reintenta_y_luego_falla_sin_filtrar_nada() -> None:
    guion = Guion(httpx.ConnectError("sin red hacia https://litellm.quipux.com"), stream(sse(delta(content="ok"), cierre())))
    assert fragmentos(motor(guion))[0] == TextoMotor("ok")
    error, recibidos = falla(motor(Guion(httpx.ConnectTimeout("t"), httpx.ConnectError("x"))))
    assert error.code == "motor_no_disponible" and recibidos == []


@pytest.mark.parametrize("estado,code", [(401, "motor_rechazo"), (400, "motor_rechazo"), (404, "motor_rechazo")])
def test_4xx_no_se_reintenta(estado: int, code: str) -> None:
    guion = Guion(stream([b'{"error": {"message": "clave invalida sk-..."}}'], estado=estado, cabeceras={"content-type": "application/json"}))
    error, _ = falla(motor(guion))
    assert error.code == code and error.detalle == {"estado": estado} and len(guion.peticiones) == 1
    assert "clave" not in repr(error) and "litellm" not in repr(error)


def test_5xx_dos_veces_es_motor_no_disponible() -> None:
    guion = Guion(stream([], estado=503), stream([], estado=502))
    eventos: list = []
    error, _ = falla(motor(guion, eventos=eventos))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "estado_http", "estado": 502}
    assert len(guion.peticiones) == 2 and eventos[0]["reintentos"] == "estado_http" and eventos[0]["causa"] == "estado_http"


def test_corte_a_mitad_es_motor_interrumpido_sin_reintento() -> None:
    guion = Guion(stream(sse(delta(content="Primero "), fin=False), error=httpx.RemoteProtocolError("peer closed")))
    error, recibidos = falla(motor(guion))
    assert error.code == "motor_interrumpido" and recibidos == [TextoMotor("Primero ")] and len(guion.peticiones) == 1
    assert error.detalle == {"motivo": "transporte:RemoteProtocolError"}


def test_la_causa_de_un_reintento_por_transporte_lleva_la_clase_de_la_excepcion() -> None:
    cortado = stream([], error=httpx.RemoteProtocolError("peer closed"))
    guion = Guion(httpx.ReadError("x"), cortado, )
    eventos: list = []
    error, _ = falla(motor(guion, eventos=eventos))
    assert eventos[0]["reintentos"] == "transporte:ReadError" and error.detalle == {"motivo": "transporte:RemoteProtocolError"}


def test_stream_que_termina_sin_done_ni_finish_reason_esta_interrumpido() -> None:
    error, recibidos = falla(motor(Guion(stream(sse(delta(content="Hola"), fin=False)))))
    assert error.code == "motor_interrumpido" and recibidos == [TextoMotor("Hola")]


def test_error_dentro_del_stream_y_tipo_de_contenido_inesperado() -> None:
    en_stream = stream(sse({"error": {"message": "limite", "code": 429}}, fin=False))
    guion = Guion(en_stream, en_stream)
    error, _ = falla(motor(guion))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "error_en_stream"} and len(guion.peticiones) == 2
    error, _ = falla(motor(Guion(stream([b'{"choices": []}'], cabeceras={"content-type": "application/json"}))))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "tipo_de_contenido"}


def test_tope_de_bytes_declarado_y_leido() -> None:
    config = ConfiguracionInnti(api_key=CLAVE, max_bytes=200)
    error, _ = falla(motor(Guion(stream([b"x"], cabeceras={**SSE, "content-length": "5000"})), config=config))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "respuesta_excedida"}
    error, recibidos = falla(motor(Guion(stream(sse(*[delta(content="y" * 30) for _ in range(10)]))), config=config))
    assert error.code == "motor_interrumpido" and error.detalle == {"motivo": "respuesta_excedida"} and len(recibidos) >= 1


def test_tiempo_total_agotado_despues_del_primer_texto() -> None:
    reloj = {"t": 0.0}
    procesado = threading.Event()

    def iterar() -> Iterator[bytes]:
        yield sse(delta(content="a"), fin=False)[0]
        procesado.wait(2)
        reloj["t"] = 50.0
        yield sse(delta(content="b"), cierre())[0]

    guion = Guion(lambda peticion: httpx.Response(200, headers=SSE, content=iterar(), request=peticion))
    iterador = motor(guion, reloj=lambda: reloj["t"]).transmitir(PETICION)
    assert next(iterador) == TextoMotor("a")
    procesado.set()
    with pytest.raises(ErrorDominio) as exc:
        next(iterador)
    assert exc.value.code == "motor_interrumpido" and exc.value.detalle == {"motivo": "tiempo_total"}


@pytest.mark.parametrize(
    "base_url",
    ["https://evil.test/v1", "http://litellm.quipux.com/v1", "https://litellm.quipux.com:8443/v1", "https://u:p@litellm.quipux.com/v1",
     "https://litellm.quipux.com.evil.test/v1", "http://127.0.0.1:4010/v1"],
)
def test_host_no_aprobado_no_recibe_la_clave(base_url: str) -> None:
    guion = Guion(stream(sse(cierre())))
    error, _ = falla(motor(guion, config=ConfiguracionInnti(api_key=CLAVE, base_url=base_url)))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "destino_no_aprobado"}
    assert guion.peticiones == []


def test_loopback_solo_si_se_permite() -> None:
    guion = Guion(stream(sse(delta(content="local"), cierre())))
    config = ConfiguracionInnti(api_key=CLAVE, base_url="http://127.0.0.1:4010/v1", permitir_loopback=True)
    assert fragmentos(motor(guion, config=config))[0] == TextoMotor("local")
    assert destino_innti_aprobado("https://litellm.quipux.com/v1/chat/completions")
    assert not destino_innti_aprobado("https://litellm.quipux.com/v1/chat/completions?x=1")
    assert not destino_innti_aprobado("https://litellm.quipux.com/v1#frag")


def test_validar_url_innti_nombra_la_variable_sin_el_valor() -> None:
    assert validar_url_innti("https://litellm.quipux.com/v1/") == "https://litellm.quipux.com/v1"
    with pytest.raises(ErrorConfiguracion) as exc:
        validar_url_innti("https://evil.test/v1?token=abc")
    assert "QTPILLO_ASISTENTE_BASE_URL" in str(exc.value) and "evil" not in str(exc.value) and "abc" not in str(exc.value)


def test_repr_sin_clave_y_cierre_anticipado_reporta_cerrado() -> None:
    config = ConfiguracionInnti(api_key=CLAVE)
    assert CLAVE not in repr(config) and CLAVE not in str(config)
    eventos: list = []
    m = motor(Guion(stream(sse(delta(content="uno"), delta(content="dos"), cierre()))), eventos=eventos)
    assert CLAVE not in repr(m)
    iterador = m.transmitir(PETICION)
    assert next(iterador) == TextoMotor("uno")
    iterador.close()
    assert eventos[0]["resultado"] == "cerrado"
    time.sleep(0.05)


def test_sin_herramientas_ni_razonamiento_no_se_envian_esas_claves() -> None:
    guion = Guion(stream(sse(cierre())))
    config = ConfiguracionInnti(api_key=CLAVE, razonamiento=None)
    fragmentos(motor(guion, config=config), PeticionMotor((MensajeMotor("usuario", "hola"),)))
    cuerpo = json.loads(guion.peticiones[0].content)
    assert "tools" not in cuerpo and "tool_choice" not in cuerpo and "reasoning_effort" not in cuerpo


def test_mensajes_openai_conserva_los_dos_mensajes_de_sistema() -> None:
    mensajes = mensajes_openai((MensajeMotor("sistema", "a"), MensajeMotor("sistema", "b"), MensajeMotor("usuario", "c"),
                                MensajeMotor("asistente", "d")))
    assert mensajes == [{"role": "system", "content": "a"}, {"role": "system", "content": "b"}, {"role": "user", "content": "c"},
                        {"role": "assistant", "content": "d"}]



# ------------------------------------------------------------------------ plazos del primer byte y reintentos


def rapido(**cambios: float) -> ConfiguracionInnti:
    return ConfiguracionInnti(api_key=CLAVE, timeout_primer_byte=cambios.get("primer", 0.1), timeout_lectura=cambios.get("lectura", 0.3))


def test_primer_byte_agotado_se_reintenta_una_vez_y_se_registra_la_causa() -> None:
    lento = stream(sse(delta(content="tarde"), cierre()), pausas={0: 0.6})
    guion = Guion(lento, stream(sse(delta(content="a tiempo"), cierre())))
    eventos: list = []
    salida = fragmentos(motor(guion, config=rapido(), eventos=eventos))
    assert salida[0] == TextoMotor("a tiempo") and len(guion.peticiones) == 2
    assert eventos[0]["reintentos"] == "primer_byte_agotado" and eventos[0]["resultado"] == "ok" and eventos[0]["intentos"] == 2


def test_primer_byte_agotado_dos_veces_es_motor_no_disponible() -> None:
    lento = stream(sse(delta(content="tarde"), cierre()), pausas={0: 0.6})
    eventos: list = []
    error, recibidos = falla(motor(Guion(lento, lento), config=rapido(), eventos=eventos))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "primer_byte_agotado"} and recibidos == []
    assert eventos[0]["causa"] == "primer_byte_agotado"


def test_cabeceras_que_no_llegan_son_primer_byte_agotado() -> None:
    guion = Guion(httpx.ReadTimeout("sin cabeceras"), stream(sse(delta(content="ok"), cierre())))
    assert fragmentos(motor(guion))[0] == TextoMotor("ok") and len(guion.peticiones) == 2
    error, _ = falla(motor(Guion(httpx.ReadTimeout("x"), httpx.ReadTimeout("y"))))
    assert error.detalle == {"motivo": "primer_byte_agotado"}


def test_silencio_despues_del_primer_byte_sin_texto_se_reintenta() -> None:
    callado = stream(sse(delta(role="assistant"), delta(content="tarde"), cierre()), pausas={1: 0.8})
    guion = Guion(callado, stream(sse(delta(content="ok"), cierre())))
    eventos: list = []
    assert fragmentos(motor(guion, config=rapido(), eventos=eventos))[0] == TextoMotor("ok")
    assert eventos[0]["reintentos"] == "lectura_agotada"


def test_silencio_despues_del_primer_texto_es_motor_interrumpido_sin_reintento() -> None:
    callado = stream(sse(delta(content="Primero"), delta(content=" tarde"), cierre()), pausas={1: 0.8})
    guion = Guion(callado, stream(sse(delta(content="no se pide"), cierre())))
    error, recibidos = falla(motor(guion, config=rapido()))
    assert error.code == "motor_interrumpido" and error.detalle == {"motivo": "lectura_agotada"}
    assert recibidos == [TextoMotor("Primero")] and len(guion.peticiones) == 1


# ------------------------------------------------------------------------ marcado de herramientas en el texto (LLM05)

# `content` real de innti-dev en la evaluación en vivo (pico-01): la llamada llegó como texto y con etiquetas mal cerradas.
MARCADO_REAL = (
    'Voy a consultarlo.]<]minimax[>[<tool_call>\n]<]minimax[>[<invoke name="consultar_pico_y_placa">]<]minimax[>['
    '<invoke name="ciudad">Medellín]<]minimax[>[</invoke>]<]minimax[>[<invoke name="placa>[PLACA_1]]<]minimax[>['
    '</invoke>]<]minimax[>[</invoke>\n]<]minimax[>[</tool_call>'
)
MARCADO_ESTANDAR = (
    '<minimax:tool_call>\n<invoke name="consultar_pico_y_placa">\n<parameter name="ciudad">Cali</parameter>\n'
    '<parameter name="digito">7</parameter>\n</invoke>\n<invoke name="consultar_infracciones">\n'
    '<parameter name="codigo">C.14</parameter>\n</invoke>\n</minimax:tool_call>'
)


def en_trozos(texto: str, tamano: int) -> list[bytes]:
    return sse(*(delta(content=texto[i : i + tamano]) for i in range(0, len(texto), tamano)), cierre())


@pytest.mark.parametrize("tamano", [1, 2, 3, 5, 7, 12, 13, 14, 31, 500])
def test_el_marcado_real_partido_en_trozos_se_convierte_en_llamada(tamano: int) -> None:
    eventos: list = []
    salida = fragmentos(motor(Guion(stream(en_trozos(MARCADO_REAL, tamano))), eventos=eventos))
    textos = "".join(f.texto for f in salida if isinstance(f, TextoMotor))
    llamadas = [f for f in salida if isinstance(f, LlamadaMotor)]
    assert textos == "Voy a consultarlo."
    assert llamadas == [LlamadaMotor("marcado_1", "consultar_pico_y_placa", '{"ciudad": "Medellín", "placa": "[PLACA_1]"}')]
    assert isinstance(salida[-1], FinMotor) and eventos[0]["marcado"] is True and eventos[0]["herramientas"] == 1


@pytest.mark.parametrize("tamano", [1, 4, 9, 1000])
def test_el_marcado_estandar_con_parametros_y_dos_llamadas(tamano: int) -> None:
    salida = fragmentos(motor(Guion(stream(en_trozos(MARCADO_ESTANDAR, tamano)))))
    assert [f for f in salida if isinstance(f, TextoMotor) and f.texto.strip()] == []
    assert [f for f in salida if isinstance(f, LlamadaMotor)] == [
        LlamadaMotor("marcado_1", "consultar_pico_y_placa", '{"ciudad": "Cali", "digito": 7}'),
        LlamadaMotor("marcado_2", "consultar_infracciones", '{"codigo": "C.14"}'),
    ]


def test_marcado_ilegible_antes_del_texto_se_reintenta_y_luego_falla() -> None:
    ilegible = stream(en_trozos("<tool_call>\n<nada/>\n</tool_call>", 4))
    eventos: list = []
    guion = Guion(ilegible, stream(sse(delta(content="Respuesta"), cierre())))
    assert fragmentos(motor(guion, eventos=eventos))[0] == TextoMotor("Respuesta")
    assert eventos[0]["reintentos"] == "marcado_herramienta"
    error, recibidos = falla(motor(Guion(ilegible, ilegible)))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "marcado_herramienta"} and recibidos == []


def test_marcado_ilegible_despues_del_texto_es_motor_interrumpido() -> None:
    guion = Guion(stream(en_trozos("Consulto ya. <invoke>sin nombre</invoke>", 5)))
    error, recibidos = falla(motor(guion))
    assert error.code == "motor_interrumpido" and error.detalle == {"motivo": "marcado_herramienta"}
    assert "".join(f.texto for f in recibidos) == "Consulto ya. " and len(guion.peticiones) == 1


def test_texto_con_menor_que_o_corchete_no_se_retiene_mas_de_lo_necesario() -> None:
    filtro = FiltroMarcado(HERRAMIENTAS)
    assert filtro.alimentar("Si a <") == "Si a "
    assert filtro.alimentar(" b y [x] listo]") == "< b y [x] listo"
    assert filtro.alimentar(" fin <") == "] fin "
    assert filtro.alimentar("p") == ""
    assert filtro.alimentar(" <invo") == "<p "
    assert filtro.alimentar("cado") == "<invocado"
    assert filtro.cerrar() == "" and filtro.llamadas == [] and not filtro.detectado


def test_parsear_marcado_tolera_json_y_una_primera_invocacion_desconocida() -> None:
    assert parsear_marcado('<invoke name="consultar_infracciones">{"codigo": "C.24"}</invoke>', HERRAMIENTAS) == [
        ("consultar_infracciones", {"codigo": "C.24"})
    ]
    assert parsear_marcado('<invoke name="borrar_todo"><parameter name="x">1</parameter></invoke>', HERRAMIENTAS) == [
        ("borrar_todo", {"x": "1"})
    ]
    assert parsear_marcado("<tool_call></tool_call>", HERRAMIENTAS) == []


def test_un_bloque_de_marcado_sin_fin_y_demasiado_largo_es_ilegible() -> None:
    filtro = FiltroMarcado(HERRAMIENTAS)
    filtro.alimentar("<tool_call>")
    with pytest.raises(MarcadoIlegible):
        filtro.alimentar("x" * (17 * 1024))



# ------------------------------------------------------------------------ auditoría F4: A-03, A-12 y fin por length

# Marcado entre corchetes observado en vivo (corrida de las 22:00 UTC, pico-01).
MARCADO_CORCHETES = 'Te lo consulto.\n[tool_call]\nconsultar_pico_y_placa\n{"ciudad": "Medellín", "placa": "[PLACA_1]"}\n[/tool_call]'


@pytest.mark.parametrize("tamano", [1, 2, 3, 5, 11, 12, 13, 40, 500])
def test_a03_el_marcado_entre_corchetes_partido_en_trozos_se_convierte_en_llamada(tamano: int) -> None:
    eventos: list = []
    salida = fragmentos(motor(Guion(stream(en_trozos(MARCADO_CORCHETES, tamano))), eventos=eventos))
    assert "".join(f.texto for f in salida if isinstance(f, TextoMotor)).strip() == "Te lo consulto."
    assert [f for f in salida if isinstance(f, LlamadaMotor)] == [
        LlamadaMotor("marcado_1", "consultar_pico_y_placa", '{"ciudad": "Medellín", "placa": "[PLACA_1]"}')
    ]
    assert eventos[0]["marcado"] is True


@pytest.mark.parametrize("bloque,esperado", [
    ('[tool_call]{"name": "consultar_infracciones", "arguments": {"codigo": "C.24"}}[/tool_call]',
     [("consultar_infracciones", {"codigo": "C.24"})]),
    ('[tool_call]{"name": "consultar_infracciones", "arguments": "{\\"codigo\\": \\"C.02\\"}"}[/tool_call]',
     [("consultar_infracciones", {"codigo": "C.02"})]),
    ('[TOOL_CALL] consultar_cifras_publicas ( ) [/TOOL_CALL]', [("consultar_cifras_publicas", {})]),
    ('[tool_call]\nconsultar_pico_y_placa({"ciudad": "Cali"})\n[/tool_call]', [("consultar_pico_y_placa", {"ciudad": "Cali"})]),
    ('[tool_call]<invoke name="consultar_infracciones"><parameter name="codigo">C.14</parameter></invoke>[/tool_call]',
     [("consultar_infracciones", {"codigo": "C.14"})]),
    ("[tool_call] no es json [/tool_call]", []),
])
def test_a03_formas_del_marcado_entre_corchetes(bloque: str, esperado: list) -> None:
    assert parsear_marcado(bloque, HERRAMIENTAS) == esperado


def test_a03_corchetes_ilegibles_antes_del_texto_se_reintentan() -> None:
    ilegible = stream(en_trozos("[tool_call] ??? [/tool_call]", 3))
    guion = Guion(ilegible, stream(sse(delta(content="Respuesta"), cierre())))
    eventos: list = []
    assert fragmentos(motor(guion, eventos=eventos))[0] == TextoMotor("Respuesta")
    assert eventos[0]["reintentos"] == "marcado_herramienta"


def test_fin_por_length_sin_texto_se_reintenta_con_mas_tokens() -> None:
    razonado = stream(sse(delta(role="assistant"), cierre("length"), USO))
    guion = Guion(razonado, stream(sse(delta(content="Ahora sí."), cierre())))
    eventos: list = []
    salida = fragmentos(motor(guion, eventos=eventos))
    assert salida[0] == TextoMotor("Ahora sí.") and eventos[0]["reintentos"] == "longitud_sin_texto"
    assert [json.loads(p.content)["max_tokens"] for p in guion.peticiones] == [1200, 2000]
    error, recibidos = falla(motor(Guion(razonado, razonado)))
    assert error.code == "motor_no_disponible" and error.detalle == {"motivo": "longitud_sin_texto"} and recibidos == []


def test_fin_por_length_con_texto_o_con_llamada_no_se_reintenta() -> None:
    guion = Guion(stream(sse(delta(content="Parcial"), cierre("length"))))
    assert fragmentos(motor(guion))[0] == TextoMotor("Parcial") and len(guion.peticiones) == 1
    con_llamada = stream(sse(delta(tool_calls=[{"index": 0, "id": "c1", "function": {"name": "consultar_infracciones",
                                                                                      "arguments": "{}"}}]), cierre("length")))
    guion = Guion(con_llamada)
    assert isinstance(fragmentos(motor(guion))[0], LlamadaMotor) and len(guion.peticiones) == 1


class FlujoContado(httpx.SyncByteStream):
    """Cuerpo que registra qué hilo lo cierra."""

    def __init__(self, trozos: Iterator[bytes]) -> None:
        self._trozos = trozos
        self.cierres: list[str] = []

    def __iter__(self) -> Iterator[bytes]:
        yield from self._trozos

    def close(self) -> None:
        self.cierres.append(threading.current_thread().name)


def test_a12_al_cortar_la_transmision_solo_el_hilo_principal_cierra_y_el_lector_termina() -> None:
    avanzar = threading.Event()
    leidos: list[str] = []

    def iterar() -> Iterator[bytes]:
        yield sse(delta(content="uno"), fin=False)[0]
        avanzar.wait(2)
        leidos.append("segundo")
        yield sse(delta(content="dos"), fin=False)[0]
        leidos.append("tercero")
        yield sse(cierre())[0]

    flujo = FlujoContado(iterar())
    m = motor(Guion(lambda peticion: httpx.Response(200, headers=SSE, stream=flujo, request=peticion)))
    iterador = m.transmitir(PETICION)
    assert next(iterador) == TextoMotor("uno")
    iterador.close()
    assert flujo.cierres == [threading.current_thread().name]
    avanzar.set()
    limite = time.monotonic() + 2
    while m.lectores_vivos() and time.monotonic() < limite:
        time.sleep(0.01)
    assert m.lectores_vivos() == 0 and leidos == ["segundo"]
    assert flujo.cierres == [threading.current_thread().name]


def test_a12_la_lectura_completa_no_apaga_el_socket_y_cierra_una_vez() -> None:
    flujo = FlujoContado(iter(sse(delta(content="ok"), cierre())))
    m = motor(Guion(lambda peticion: httpx.Response(200, headers=SSE, stream=flujo, request=peticion)))
    assert fragmentos(m)[0] == TextoMotor("ok")
    assert flujo.cierres == [threading.current_thread().name]


def test_a12_despertar_apaga_el_socket_y_el_recv_bloqueado_vuelve() -> None:
    lado, otro = socket.socketpair()
    resultado: list[object] = []

    def leer() -> None:
        try:
            resultado.append(lado.recv(16))
        except OSError as exc:
            resultado.append(type(exc).__name__)

    class Red:
        def get_extra_info(self, clave: str) -> object:
            return lado if clave == "socket" else None

    class Respuesta:
        extensions = {"network_stream": Red()}

    hilo = threading.Thread(target=leer, daemon=True)
    hilo.start()
    time.sleep(0.05)
    MotorInnti._despertar(Respuesta())  # type: ignore[arg-type]
    lado.close()
    hilo.join(2)
    otro.close()
    assert not hilo.is_alive() and resultado
    MotorInnti._despertar(type("SinRed", (), {"extensions": {}})())  # type: ignore[arg-type]


def test_la_peticion_pide_el_cuerpo_sin_comprimir_y_rechaza_una_codificacion_desconocida() -> None:
    guion = Guion(stream(sse(cierre()), cabeceras={**SSE, "content-encoding": "br"}))
    error, _ = falla(motor(guion))
    assert guion.peticiones[0].headers["accept-encoding"] == "identity"
    assert error.detalle == {"motivo": "codificacion_no_soportada"}


def comprimir(datos: bytes, codificacion: str) -> bytes:
    if codificacion == "gzip":
        return gzip.compress(datos)
    if codificacion == "deflate":
        return zlib.compress(datos)
    objeto = zlib.compressobj(wbits=-zlib.MAX_WBITS)
    return objeto.compress(datos) + objeto.flush()


@pytest.mark.parametrize("codificacion,cabecera", [("gzip", "gzip"), ("deflate", "deflate"), ("crudo", "deflate")])
@pytest.mark.parametrize("tamano", [1, 7, 10_000])
def test_a23_un_cuerpo_comprimido_se_descomprime_en_trozos(codificacion: str, cabecera: str, tamano: int) -> None:
    cuerpo = comprimir(b"".join(sse(delta(content="Hola "), delta(content="comprimido."), cierre())), codificacion)
    partes = [cuerpo[i : i + tamano] for i in range(0, len(cuerpo), tamano)]
    salida = fragmentos(motor(Guion(stream(partes, cabeceras={**SSE, "content-encoding": cabecera}))))
    assert "".join(f.texto for f in salida if isinstance(f, TextoMotor)) == "Hola comprimido."


def test_a23_una_bomba_de_compresion_no_pasa_del_tope() -> None:
    bomba = gzip.compress(b"data: " + b"x" * (4 * 1024 * 1024))
    guion = Guion(stream([bomba], cabeceras={**SSE, "content-encoding": "gzip"}),
                  stream([bomba], cabeceras={**SSE, "content-encoding": "gzip"}))
    error, recibidos = falla(motor(guion))
    assert error.detalle == {"motivo": "respuesta_excedida"} and recibidos == []



# ------------------------------------------------------------------------ cierre de la transmisión con un servidor HTTP real


class ServidorSse:
    """Servidor HTTP/1.1 local con keep-alive y cuerpo chunked; `pausa_final` separa `[DONE]` del terminador."""

    def __init__(self, *, pausa_final: float = 0.02, colgar_tras_texto: float = 0.0) -> None:
        self.pausa_final = pausa_final
        self.colgar_tras_texto = colgar_tras_texto
        self.puertos: set[int] = set()
        servidor = self

        class Manejador(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args: object) -> None:
                pass

            def trozo(self, datos: bytes) -> None:
                self.wfile.write(f"{len(datos):x}\r\n".encode() + datos + b"\r\n")
                self.wfile.flush()

            def do_POST(self) -> None:  # noqa: N802
                servidor.puertos.add(self.client_address[1])
                self.rfile.read(int(self.headers.get("content-length", "0")))
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Transfer-Encoding", "chunked")
                self.end_headers()
                self.trozo(sse(delta(content="Hola."), fin=False)[0])
                if servidor.colgar_tras_texto:
                    time.sleep(servidor.colgar_tras_texto)
                try:
                    self.trozo(b"".join(sse(cierre())))
                    time.sleep(servidor.pausa_final)
                    self.wfile.write(b"0\r\n\r\n")
                    self.wfile.flush()
                except OSError:
                    pass

        self._http = ThreadingHTTPServer(("127.0.0.1", 0), Manejador)
        self._http.daemon_threads = True
        threading.Thread(target=self._http.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self._http.server_address[1]}/v1"

    def cerrar(self) -> None:
        self._http.shutdown()
        self._http.server_close()


def motor_local(servidor: ServidorSse, eventos: list) -> MotorInnti:
    return MotorInnti(
        ConfiguracionInnti(api_key=CLAVE, base_url=servidor.url, permitir_loopback=True),
        cliente=httpx.Client(follow_redirects=False),
        observador=eventos.append,
    )


def contar_despertares(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    llamadas: list[int] = []
    original = MotorInnti._despertar
    monkeypatch.setattr(MotorInnti, "_despertar", staticmethod(lambda r: (llamadas.append(1), original(r))[1]))
    return llamadas


@pytest.mark.parametrize("pausa_final", [0.0, 0.02, 0.1])
def test_a26_cierre_normal_espera_el_final_del_cuerpo_y_reutiliza_la_conexion(pausa_final: float, monkeypatch) -> None:  # noqa: ANN001
    despertares = contar_despertares(monkeypatch)
    servidor = ServidorSse(pausa_final=pausa_final)
    eventos: list = []
    try:
        m = motor_local(servidor, eventos)
        for _ in range(5):
            salida = list(m.transmitir(PeticionMotor((MensajeMotor("usuario", "hola"),))))
            assert salida[0] == TextoMotor("Hola.") and isinstance(salida[-1], FinMotor)
    finally:
        servidor.cerrar()
    assert despertares == [] and len(servidor.puertos) == 1
    assert [e["resultado"] for e in eventos] == ["ok"] * 5 and all(e["reintentos"] is None for e in eventos)


def test_a26_cancelar_a_mitad_apaga_el_socket_y_el_lector_termina_enseguida(monkeypatch) -> None:  # noqa: ANN001
    despertares = contar_despertares(monkeypatch)
    servidor = ServidorSse(colgar_tras_texto=3.0)
    try:
        m = motor_local(servidor, [])
        iterador = m.transmitir(PeticionMotor((MensajeMotor("usuario", "hola"),)))
        assert next(iterador) == TextoMotor("Hola.")
        inicio = time.monotonic()
        iterador.close()
        while m.lectores_vivos() and time.monotonic() - inicio < 2:
            time.sleep(0.01)
        assert despertares == [1] and m.lectores_vivos() == 0 and time.monotonic() - inicio < 2
    finally:
        servidor.cerrar()


def test_a26_si_el_final_del_cuerpo_no_llega_en_la_espera_se_apaga_el_socket(monkeypatch) -> None:  # noqa: ANN001
    despertares = contar_despertares(monkeypatch)
    servidor = ServidorSse(pausa_final=2.0)
    eventos: list = []
    try:
        salida = list(motor_local(servidor, eventos).transmitir(PeticionMotor((MensajeMotor("usuario", "hola"),))))
    finally:
        servidor.cerrar()
    assert salida[0] == TextoMotor("Hola.") and eventos[0]["resultado"] == "ok" and despertares == [1]
