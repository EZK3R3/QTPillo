"""T3 — adaptador VLM de video: modalidad image_url/data:video, backend y errores cerrados.

Nunca usan red real: el transporte es un doble (`httpx.MockTransport`). El clip se sintetiza con la
cabecera de contenedor mínima (`ftyp` mp4 / EBML webm) porque el adaptador no usa ffmpeg para
verificar el contenedor. La costura con clip real y gateway real vive en T5.
"""

from __future__ import annotations

import json

import httpx
import pytest

from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm_video import (
    BACKEND_VIDEO_ESPERADO,
    PROMPT_VERSION_NEUROCNT_VLM_VIDEO,
    SCHEMA_SALIDA_NEUROCNT_VLM_VIDEO,
    ErrorNeuroCNTVideo,
    NeuroCNTVLMVideoInntiDev,
)
from qtpillo_worker.config import ConfiguracionNeuroCNTVLM

MODELO = "11111111-1111-4111-8111-111111111111"
DESTINO = "https://litellm.quipux.com/v1"
EXTRACCION = "22222222-2222-4222-8222-222222222222"
CLIP_ID = "33333333-3333-4333-8333-333333333333"
FOTO_ID = "44444444-4444-4444-8444-444444444444"
MP4 = b"\x00\x00\x00\x18ftypisom" + b"\x00" * 120
WEBM = b"\x1a\x45\xdf\xa3" + b"\x00" * 120


def _catalogo() -> list[dict[str, object]]:
    return [
        {"clave": "conductor.casco", "tipo_valor": "texto", "valores_permitidos": ["presente", "ausente"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.tipo", "tipo_valor": "texto", "valores_permitidos": ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.posicion", "tipo_valor": "texto", "valores_permitidos": ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "calzada.bloqueada", "tipo_valor": "booleano", "valores_permitidos": [True, False], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "personas.cantidad", "tipo_valor": "numero", "valores_permitidos": None, "cardinalidad": "multiple", "requiere_soporte_visual": True, "version": 1},
    ]


def _solicitud(mime: str = "video/mp4", datos: bytes = MP4, duracion: int = 5000) -> dict:
    from qtpillo_clasificador.percepcion import componer_solicitud_video

    return componer_solicitud_video(
        extraccion_id=EXTRACCION,
        modelo_id=MODELO,
        evidencias=[
            {"evidencia_id": CLIP_ID, "orden": 1, "transformacion_version": "original-clip.v1",
             "mime_type": mime, "bytes": len(datos), "longitud_px": 320, "altura_px": 240},
            {"evidencia_id": FOTO_ID, "orden": 2, "transformacion_version": "clave.v1",
             "mime_type": "image/jpeg", "bytes": 512, "longitud_px": 64, "altura_px": 48},
        ],
        catalogo=_catalogo(),
        duracion_clip_ms=duracion,
    )


def _config(**cambios: object) -> ConfiguracionNeuroCNTVLM:
    valores = {"habilitado": True, "base_url": DESTINO, "modelo_id": MODELO, "api_key": "secreto", "timeout_s": 60, "max_intentos": 2}
    valores.update(cambios)
    return ConfiguracionNeuroCNTVLM(**valores)


def _salida_valida() -> dict:
    return {
        "schema_version": "neurocnt_hechos_video.v1",
        "duracion_clip_ms": 5000,
        "hechos": [{
            "clave": "vehiculo.tipo", "catalogo_version": 1, "valor": "automovil", "indeterminado": False, "confianza": 0.9,
            "soportes": [{"evidencia_id": CLIP_ID, "bbox": [0.1, 0.1, 0.2, 0.2], "descripcion": "vehiculo visible"}],
        }],
        "hechos_temporales": [{
            "clave": "vehiculo.tipo", "catalogo_version": 1, "valor": "automovil", "indeterminado": False, "confianza": 0.8,
            "tiempo": {"intervalo": {"inicio_ms": 1000, "fin_ms": 2500}},
            "fotogramas": [{"evidencia_id": CLIP_ID, "t_ms": 1200}],
            "descripcion": "vehiculo en movimiento durante el intervalo",
        }],
    }


def _respuesta(salida: object, *, model: str = BACKEND_VIDEO_ESPERADO, status_code: int = 200) -> httpx.Response:
    return httpx.Response(status_code, json={
        "model": model,
        "choices": [{"message": {"content": json.dumps(salida)}}],
        "usage": {"prompt_tokens": 3, "completion_tokens": 2, "total_tokens": 5},
    })


def _adaptador(handler, *, config: ConfiguracionNeuroCNTVLM | None = None, datos: bytes = MP4, mime: str = "video/mp4", duracion: int = 5000, observador=None):
    return NeuroCNTVLMVideoInntiDev(
        configuracion=config or _config(),
        resolver_clip=lambda _evidencia_id: (datos, mime, duracion),
        transporte=httpx.MockTransport(handler),
        observador=observador,
    )


@pytest.mark.parametrize(("mime", "datos"), [("video/mp4", MP4), ("video/webm", WEBM)])
def test_happy_mp4_y_webm_usan_image_url_data_video(mime: str, datos: bytes) -> None:
    requests: list[httpx.Request] = []
    eventos: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return _respuesta(_salida_valida())

    salida = _adaptador(handler, datos=datos, mime=mime, observador=eventos.append).observar(_solicitud(mime, datos))
    assert salida["hechos_temporales"][0]["tiempo"]["intervalo"] == {"inicio_ms": 1000, "fin_ms": 2500}
    cuerpo = json.loads(requests[0].content)
    parte = cuerpo["messages"][1]["content"][1]
    assert parte["type"] == "image_url"
    assert parte["image_url"]["url"].startswith(f"data:{mime};base64,")
    # D6 verificado por el spike: el gateway rechaza json_schema estricto con el contrato completo.
    assert cuerpo["response_format"] == {"type": "json_object"}
    assert '"fotogramas"' in cuerpo["messages"][0]["content"]
    assert "video_url" not in json.dumps(cuerpo)
    assert eventos[-1]["backend"] == BACKEND_VIDEO_ESPERADO
    assert eventos[-1]["hechos_temporales_determinados"] == 1


def test_backend_inesperado_no_se_reintenta_ni_se_atribuye_a_imagen() -> None:
    llamadas = 0

    def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal llamadas
        llamadas += 1
        return _respuesta(_salida_valida(), model="innti-dev")

    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        _adaptador(handler).observar(_solicitud())
    assert exc.value.codigo == "video_backend_inesperado"
    assert exc.value.reintentable is False
    assert llamadas == 1


def test_timeout_se_reintenta_una_vez_con_la_misma_traza() -> None:
    intentos = iter((httpx.TimeoutException("timeout"), _respuesta(_salida_valida())))
    trazas: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        trazas.append(request.headers["X-Request-ID"])
        respuesta = next(intentos)
        if isinstance(respuesta, Exception):
            raise respuesta
        return respuesta

    salida = _adaptador(handler).observar(_solicitud())
    assert salida["schema_version"] == SCHEMA_SALIDA_NEUROCNT_VLM_VIDEO
    assert trazas[0] == trazas[1]


def test_http_429_reintenta_y_completa() -> None:
    respuestas = iter((httpx.Response(429), _respuesta(_salida_valida())))

    def handler(_request: httpx.Request) -> httpx.Response:
        return next(respuestas)

    assert _adaptador(handler).observar(_solicitud())["duracion_clip_ms"] == 5000


def test_salida_sin_tiempo_es_invalida() -> None:
    salida = _salida_valida()
    salida["hechos_temporales"][0].pop("tiempo")

    def handler(_request: httpx.Request) -> httpx.Response:
        return _respuesta(salida)

    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        _adaptador(handler).observar(_solicitud())
    assert exc.value.codigo == "video_salida_invalida"
    assert exc.value.etapa == "validacion"


def test_tiempo_fuera_de_duracion_es_invalido() -> None:
    salida = _salida_valida()
    salida["hechos_temporales"][0]["tiempo"] = {"instante_ms": 9000}

    def handler(_request: httpx.Request) -> httpx.Response:
        return _respuesta(salida)

    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        _adaptador(handler).observar(_solicitud())
    assert exc.value.codigo == "video_salida_invalida"


def test_fences_son_invalidas() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"model": BACKEND_VIDEO_ESPERADO, "choices": [{"message": {"content": "```json\n{}\n```"}}]})

    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        _adaptador(handler).observar(_solicitud())
    assert exc.value.codigo == "video_salida_invalida"


def test_clip_con_mime_imagen_o_magic_invalido_es_rechazado() -> None:
    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        _adaptador(lambda _r: _respuesta(_salida_valida()), mime="image/jpeg").observar(_solicitud())
    assert exc.value.codigo == "video_clip_invalido"
    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        _adaptador(lambda _r: _respuesta(_salida_valida()), datos=b"no-es-un-video").observar(_solicitud())
    assert exc.value.codigo == "video_clip_invalido"


def test_tamano_de_clip_discrepante_es_rechazado() -> None:
    solicitud = _solicitud()
    solicitud["evidencias"][0]["bytes"] = len(MP4) + 10

    def handler(_request: httpx.Request) -> httpx.Response:
        return _respuesta(_salida_valida())

    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        _adaptador(handler).observar(solicitud)
    assert exc.value.codigo == "video_clip_invalido"


def test_clip_no_disponible_es_reintentable() -> None:
    def resolver(_evidencia_id: str):
        raise OSError("no visible")

    adaptador = NeuroCNTVLMVideoInntiDev(configuracion=_config(), resolver_clip=resolver, transporte=httpx.MockTransport(lambda _r: _respuesta(_salida_valida())))
    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        adaptador.observar(_solicitud())
    assert exc.value.codigo == "video_clip_no_disponible" and exc.value.reintentable is True


def test_deshabilitado_no_resuelve_clip() -> None:
    llamadas = 0

    def resolver(_evidencia_id: str):
        nonlocal llamadas
        llamadas += 1
        return (MP4, "video/mp4", 5000)

    adaptador = NeuroCNTVLMVideoInntiDev(configuracion=_config(habilitado=False), resolver_clip=resolver)
    with pytest.raises(ErrorNeuroCNTVideo) as exc:
        adaptador.observar(_solicitud())
    assert exc.value.codigo == "video_no_habilitado" and llamadas == 0


def test_repr_y_evento_no_exponen_secretos_ni_urls() -> None:
    eventos: list[dict] = []

    def handler(_request: httpx.Request) -> httpx.Response:
        return _respuesta(_salida_valida())

    adaptador = _adaptador(handler, observador=eventos.append)
    assert "secreto" not in repr(adaptador)
    adaptador.observar(_solicitud())
    serializado = json.dumps(eventos[-1])
    assert "secreto" not in serializado
    assert "http" not in serializado
    assert "base64" not in serializado
    assert "bbox" not in serializado
