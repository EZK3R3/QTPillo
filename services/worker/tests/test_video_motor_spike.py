"""T1 — Spike: salida estructurada temporal de video contra el gateway real.

Decide D6 del plan `CA-motor-video-hechos` con evidencia, no por suposición:
comprueba si el backend de video (`gemini-3-flash-preview`, reescrito por LiteLLM)
acepta `response_format: {"type": "json_schema", "strict": true}` para una entrada
de video enviada como `image_url` con data URI (`data:video/mp4;base64,...`), o si
hay que caer a `response_format: {"type": "json_object"}` + validación local
estricta. También confirma que `video_url` NO es vía válida (control negativo).

Las tres sondas contra `POST {base}/chat/completions`:

- (a) `image_url` + `data:video/mp4;base64,...` + `response_format json_schema strict`
  con schema `neurocnt_hechos_video.v1` (o el mínimo equivalente si el contrato
  aún no existe).
- (b) la misma entrada pero `response_format: {"type": "json_object"}` + validación
  local del payload contra el schema de video.
- (c) control negativo: `video_url` + `data:video/mp4;base64,...`; se espera que el
  modelo NO vea el video (rechazo o salida vacía / no interpretable).

Para cada sonda se registra: HTTP status, `envelope.model` (esperado
`gemini-3-flash-preview` en (a)/(b)), si el `content` es JSON parseable, si valida
el contrato de video, la lista de errores y la latencia. El veredicto cierra D6:
`strict` viable, o fallback `json_object` + validación, o ninguna salida
estructurada (el motor deberá fallar visible, nunca éxito degradado).

Nunca se imprime ni se guarda la clave, el clip ni los bytes: la salida del report
solo lleva estados, códigos, modelo, conteos y latencia. El clip mp4 de 5 s se
genera con ffmpeg en un temporal y se envía como data URI en memoria.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import time
from pathlib import Path
from typing import Any

import httpx
import pytest

from qtpillo_clasificador import contratos as _contratos
from qtpillo_clasificador.contratos import ContratoInvalido, cargar_esquema, validar_contrato

#: Destino aprobado (gateway LiteLLM de Quipux). El mismo `model` que usa la imagen.
BASE_URL_DEFECTO = "https://litellm.quipux.com/v1"
MODELO_INNTI = "innti-dev"
#: Modelo que LiteLLM reescribe para una corrida de video (P2 #7781).
BACKEND_VIDEO_ESPERADO = "gemini-3-flash-preview"
#: Ruta por defecto de las credenciales remotas centralizadas (nunca se imprime).
RUTA_CLAVE_DEFECTO = "/Users/saez/Proyects/QTPillo-corpus/variables/.env.remota.local"
#: Nombre de la variable de entorno con la ruta de credenciales remotas.
ENV_RUTA_CLAVE = "QTPILLO_ENV_REMOTA_LOCAL"
LIMITE_RESPUESTA_BYTES = 262144

CLAVES_CATALOGO = (
    "conductor.casco",
    "vehiculo.tipo",
    "vehiculo.posicion",
    "calzada.bloqueada",
    "personas.cantidad",
)

#: Prompt del spike (espejo de `PROMPT_VISUAL_VIDEO`). Incluye el contrato de forma exacto porque
#: la sonda (b) usa `json_object` (no lleva esquema) — es la vía que quedó viva tras el spike.
PROMPT_SPIKE_VIDEO = (
    "Observa únicamente el video entregado y produce solo hechos visuales observables y hechos temporales. "
    "Usa exclusivamente las claves, tipos y valores del catálogo entregado. "
    "Responde un único objeto JSON con EXACTAMENTE estas claves de nivel superior: "
    '{"schema_version":"neurocnt_hechos_video.v1","duracion_clip_ms":<entero>,"hechos":[...],"hechos_temporales":[...]}. '
    "Cada hecho temporal tiene: clave, catalogo_version, valor, indeterminado, confianza, tiempo, fotogramas y descripcion. "
    '"tiempo" es un objeto con EXACTAMENTE una clave: "instante_ms" o "intervalo"={"inicio_ms","fin_ms"}, dentro de la duración. '
    '"fotogramas" es un arreglo NO vacío de objetos con EXACTAMENTE "evidencia_id" y "t_ms". No uses otras claves. '
    "Cuando algo no alcance, usa indeterminado=true y valor=null pero conserva el tiempo y los fotogramas de la región examinada. "
    "No transcribas una placa completa. No produzcas código o literal CNT, recomendación, sanción, comparendo, "
    "infracción jurídica, explicación legal ni razonamiento interno."
)

#: Veredicto del spike contra el gateway real (2026-10-01, contrato completo publicado):
#: `json_schema` estricto con el contrato completo → HTTP 400; `json_object` + contrato de forma
#: en el prompt → HTTP 200 y salida válida. D6 = fallback `json_object` + validación local estricta.
VEREDICTO_T1 = "fallback_object"
D6_ESTRATEGIA = "json_object"


def _esquema_video() -> dict[str, Any]:
    """Schema `neurocnt_hechos_video.v1` publicado, o el mínimo equivalente si aún no existe."""
    try:
        return cargar_esquema("hechos_video")
    except (ContratoInvalido, FileNotFoundError, KeyError, OSError):
        return _ESQUEMA_VIDEO_MINIMO


def _hecho_temporal_schema() -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["clave", "catalogo_version", "valor", "indeterminado", "confianza", "tiempo", "fotogramas", "descripcion"],
        "properties": {
            "clave": {"enum": list(CLAVES_CATALOGO)},
            "catalogo_version": {"type": "integer"},
            "valor": {"type": ["string", "number", "boolean", "null"]},
            "indeterminado": {"type": "boolean"},
            "confianza": {"type": "number"},
            "tiempo": {
                "type": "object",
                "additionalProperties": False,
                "required": ["instante_ms"],
                "properties": {"instante_ms": {"type": "integer"}, "intervalo": {"type": "object"}},
            },
            "fotogramas": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["evidencia_id", "t_ms"],
                    "properties": {"evidencia_id": {"type": "string"}, "t_ms": {"type": "integer"}},
                },
            },
            "descripcion": {"type": "string"},
        },
    }


#: Schema mínimo y estricto para el spike antes de que T2 publique el contrato real.
_ESQUEMA_VIDEO_MINIMO: dict[str, Any] = {
    "$id": "https://qtpillo.quipux.com/schemas/neurocnt_hechos_video.v1.json",
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "neurocnt_hechos_video.v1",
    "type": "object",
    "additionalProperties": False,
    "required": ["schema_version", "duracion_clip_ms", "hechos", "hechos_temporales"],
    "properties": {
        "schema_version": {"const": "neurocnt_hechos_video.v1"},
        "duracion_clip_ms": {"type": "integer"},
        "hechos": {"type": "array", "items": {"type": "object"}},
        "hechos_temporales": {"type": "array", "items": _hecho_temporal_schema()},
    },
}


# --------------------------------------------------------------------------- #
# Generación del clip real y manifiesto seguro
# --------------------------------------------------------------------------- #


def _generar_mp4(destino: Path, segundos: int = 5) -> bytes:
    """Genera un clip mp4 real de `segundos` con ffmpeg (carta de ajuste)."""
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-f", "lavfi",
            "-i", f"testsrc=duration={segundos}:size=320x240:rate=10",
            "-c:v", "libx264", "-pix_fmt", "yuv420p",
            str(destino),
        ],
        check=True, capture_output=True, timeout=90,
    )
    return destino.read_bytes()


def _manifiesto(evidencia_id: str, contenido: bytes, duracion_ms: int) -> list[dict[str, Any]]:
    return [{
        "evidencia_id": evidencia_id,
        "orden": 1,
        "transformacion_version": "spike-original.v1",
        "mime_type": "video/mp4",
        "bytes": len(contenido),
        "longitud_px": 320,
        "altura_px": 240,
        "duracion_clip_ms": duracion_ms,
    }]


def _catalogo() -> list[dict[str, Any]]:
    return [
        {"clave": "conductor.casco", "tipo_valor": "texto", "valores_permitidos": ["presente", "ausente"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.tipo", "tipo_valor": "texto", "valores_permitidos": ["motocicleta", "automovil", "camion", "bus", "bicicleta", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "vehiculo.posicion", "tipo_valor": "texto", "valores_permitidos": ["calzada", "anden", "cicloruta", "zona_prohibida", "otro"], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "calzada.bloqueada", "tipo_valor": "booleano", "valores_permitidos": [True, False], "cardinalidad": "unico", "requiere_soporte_visual": True, "version": 1},
        {"clave": "personas.cantidad", "tipo_valor": "numero", "valores_permitidos": None, "cardinalidad": "multiple", "requiere_soporte_visual": True, "version": 1},
    ]


# --------------------------------------------------------------------------- #
# Construcción de las sondas (puro: testeable con dobles)
# --------------------------------------------------------------------------- #


def _bloque_video(contenido: bytes, mime: str = "video/mp4", *, como_video_url: bool = False) -> dict[str, Any]:
    """Content part de video: `image_url` con data URI (P2). `video_url` solo para el control negativo."""
    data_uri = f"data:{mime};base64,{base64.b64encode(contenido).decode('ascii')}"
    if como_video_url:
        return {"type": "video_url", "video_url": {"url": data_uri}}
    return {"type": "image_url", "image_url": {"url": data_uri}}


def _construir_cuerpo(
    contenido: bytes,
    *,
    mime: str = "video/mp4",
    response_format: dict[str, Any],
    usar_video_url: bool = False,
    evidencia_id: str = "00000000-0000-4000-8000-000000000001",
    duracion_ms: int = 5000,
) -> dict[str, Any]:
    manifiesto = json.dumps(
        {"catalogo": _catalogo(), "evidencias": _manifiesto(evidencia_id, contenido, duracion_ms)},
        ensure_ascii=False, separators=(",", ":"),
    )
    return {
        "model": MODELO_INNTI,
        "temperature": 0,
        # Gemini 3 cuenta el razonamiento dentro de max_tokens; 4096 truncaba la salida de video.
        "max_tokens": 8192,
        "response_format": response_format,
        "messages": [
            {"role": "system", "content": PROMPT_SPIKE_VIDEO},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "Catálogo y manifiesto seguro:\n" + manifiesto},
                    _bloque_video(contenido, mime, como_video_url=usar_video_url),
                ],
            },
        ],
    }


def _response_format_strict(esquema: dict[str, Any]) -> dict[str, Any]:
    return {"type": "json_schema", "json_schema": {"name": "neurocnt_hechos_video", "strict": True, "schema": esquema}}


def _response_format_object() -> dict[str, Any]:
    return {"type": "json_object"}


# --------------------------------------------------------------------------- #
# Ejecución de una sonda y análisis de la respuesta
# --------------------------------------------------------------------------- #


def _validar_video(salida: dict[str, Any], esquema: dict[str, Any]) -> tuple[bool, list[str]]:
    """Valida contra el contrato publicado si existe; si no, contra el schema mínimo del spike."""
    if "hechos_video" in _contratos.ARCHIVOS:
        try:
            validar_contrato("hechos_video", salida)
            return True, []
        except ContratoInvalido as exc:
            return False, [str(error) for error in exc.detalle.get("errores", ())]
    from jsonschema import Draft202012Validator

    errores = sorted(Draft202012Validator(esquema).iter_errors(salida), key=lambda e: e.json_path)
    return (
        not errores,
        [
            f"{'$' + ''.join('/' + str(p) for p in e.absolute_path)}: no cumple '{e.validator}'"
            for e in errores[:5]
        ],
    )


def _analizar(respuesta: httpx.Response, *, esquema: dict[str, Any]) -> dict[str, Any]:
    """Analiza una respuesta HTTP: modelo, JSON parseable, validez del contrato y errores (sin valores)."""
    resultado: dict[str, Any] = {
        "status": respuesta.status_code,
        "modelo": None,
        "video_tokens": None,
        "json_parseable": False,
        "contrato_ok": False,
        "errores": [],
        "hechos": 0,
        "hechos_temporales": 0,
    }
    try:
        envelope = json.loads(respuesta.content.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        resultado["errores"].append("envelope_no_json")
        return resultado
    if not isinstance(envelope, dict):
        resultado["errores"].append("envelope_no_objeto")
        return resultado
    modelo = envelope.get("model")
    resultado["modelo"] = modelo if isinstance(modelo, str) else None
    uso = envelope.get("usage")
    if isinstance(uso, dict) and isinstance(uso.get("prompt_tokens_details"), dict):
        video_tokens = uso["prompt_tokens_details"].get("video_tokens")
        if isinstance(video_tokens, int) and not isinstance(video_tokens, bool) and video_tokens >= 0:
            resultado["video_tokens"] = video_tokens
    choices = envelope.get("choices")
    if not isinstance(choices, list) or not choices:
        resultado["errores"].append("sin_choices")
        return resultado
    mensaje = choices[0].get("message") if isinstance(choices[0], dict) else None
    texto = mensaje.get("content") if isinstance(mensaje, dict) else None
    if not isinstance(texto, str):
        resultado["errores"].append("content_no_texto")
        return resultado
    if texto.startswith("```") or texto.endswith("```"):
        resultado["errores"].append("fences")
        return resultado
    try:
        salida = json.loads(texto)
    except ValueError:
        resultado["errores"].append("content_no_json")
        return resultado
    resultado["json_parseable"] = True
    if not isinstance(salida, dict):
        resultado["errores"].append("salida_no_objeto")
        return resultado
    ok, errores = _validar_video(salida, esquema)
    resultado["errores"].extend(errores)
    if not ok:
        return resultado
    resultado["contrato_ok"] = True
    resultado["hechos"] = len(salida.get("hechos") or [])
    resultado["hechos_temporales"] = len(salida.get("hechos_temporales") or [])
    return resultado


def _sondear(
    contenido: bytes,
    *,
    response_format: dict[str, Any],
    usar_video_url: bool = False,
    transporte: httpx.BaseTransport | None = None,
    base_url: str = BASE_URL_DEFECTO,
    api_key: str,
    esquema: dict[str, Any] | None = None,
    timeout_s: float = 60.0,
) -> dict[str, Any]:
    """Ejecuta una sonda y devuelve su reporte; nunca incluye la clave ni los bytes."""
    esquema = esquema or _esquema_video()
    cuerpo = _construir_cuerpo(
        contenido, response_format=response_format, usar_video_url=usar_video_url, duracion_ms=5000,
    )
    inicio = time.monotonic()
    reporte: dict[str, Any] = {
        "sonda": "video_url" if usar_video_url else ("object" if response_format.get("type") == "json_object" else "strict"),
        "transporte_ok": False,
    }
    try:
        with httpx.Client(transport=transporte, follow_redirects=False, timeout=timeout_s) as cliente:
            respuesta = cliente.post(
                base_url.rstrip("/") + "/chat/completions",
                json=cuerpo,
                headers={"Authorization": f"Bearer {api_key}", "X-Request-ID": "spike-video"},
            )
        reporte["transporte_ok"] = True
        reporte.update(_analizar(respuesta, esquema=esquema))
    except Exception as exc:  # noqa: BLE001 - el reporte no expone el cuerpo del error
        reporte["error"] = type(exc).__name__
    finally:
        cuerpo.clear()
        reporte["latencia_ms"] = round((time.monotonic() - inicio) * 1000, 1)
    return reporte


def _veredicto(reporte_a: dict[str, Any], reporte_b: dict[str, Any]) -> tuple[str, str]:
    """Cierra D6 a partir de las sondas (a) strict y (b) object+validación."""
    def _ok(r: dict[str, Any]) -> bool:
        return bool(r.get("transporte_ok") and r.get("status") == 200 and r.get("contrato_ok"))

    if _ok(reporte_a):
        return "strict_ok", "json_schema"
    if _ok(reporte_b):
        return "fallback_object", "json_object"
    return "sin_salida_estructurada", "json_schema"


# --------------------------------------------------------------------------- #
# Carga de credenciales (nunca se imprime)
# --------------------------------------------------------------------------- #


def _leer_clave_remota(ruta: Path) -> str:
    """Lee `INNTI_DEV_API_KEY` del archivo de credenciales remotas sin registrarlo."""
    if not ruta.is_file():
        return ""
    for linea in ruta.read_text(encoding="utf-8").splitlines():
        linea = linea.strip()
        if linea.startswith("INNTI_DEV_API_KEY="):
            return linea.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def _clave_disponible() -> tuple[str, str]:
    """Devuelve `(clave, origen)`; vacío si no hay credencial. El valor nunca se imprime."""
    clave = os.environ.get("INNTI_DEV_API_KEY", "").strip()
    if clave:
        return clave, "env"
    ruta = Path(os.environ.get(ENV_RUTA_CLAVE, RUTA_CLAVE_DEFECTO))
    clave = _leer_clave_remota(ruta)
    return (clave, "archivo") if clave else ("", "ausente")


# --------------------------------------------------------------------------- #
# Pruebas unitarias (sin red): construcción de las sondas y saneamiento
# --------------------------------------------------------------------------- #


def test_sonda_a_usa_image_url_data_video_y_strict() -> None:
    esquema = _esquema_video()
    cuerpo = _construir_cuerpo(b"bytes-de-video", response_format=_response_format_strict(esquema))
    partes = cuerpo["messages"][1]["content"]
    assert partes[1]["type"] == "image_url"
    assert partes[1]["image_url"]["url"].startswith("data:video/mp4;base64,")
    assert cuerpo["response_format"]["type"] == "json_schema"
    assert cuerpo["response_format"]["json_schema"]["strict"] is True
    assert cuerpo["response_format"]["json_schema"]["name"] == "neurocnt_hechos_video"


def test_sonda_b_usa_json_object_sin_schema() -> None:
    cuerpo = _construir_cuerpo(b"bytes-de-video", response_format=_response_format_object())
    assert cuerpo["response_format"] == {"type": "json_object"}
    assert cuerpo["messages"][1]["content"][1]["type"] == "image_url"


def test_sonda_c_control_usa_video_url() -> None:
    cuerpo = _construir_cuerpo(
        b"bytes-de-video", response_format=_response_format_object(), usar_video_url=True,
    )
    assert cuerpo["messages"][1]["content"][1]["type"] == "video_url"
    assert "image_url" not in json.dumps(cuerpo["messages"][1]["content"][1])


def test_analizar_detecta_modelo_fences_y_contrato() -> None:
    def _resp(texto: str, modelo: str = "gemini-3-flash-preview") -> httpx.Response:
        return httpx.Response(200, json={"model": modelo, "choices": [{"message": {"content": texto}}]})

    valido = json.dumps({
        "schema_version": "neurocnt_hechos_video.v1",
        "duracion_clip_ms": 5000,
        "hechos": [],
        "hechos_temporales": [],
    })
    r = _analizar(_resp(valido), esquema=_esquema_video())
    assert r["modelo"] == "gemini-3-flash-preview" and r["contrato_ok"] is True
    r = _analizar(_resp("```json\n{}\n```"), esquema=_esquema_video())
    assert "fences" in r["errores"] and r["contrato_ok"] is False
    r = _analizar(_resp(json.dumps({"schema_version": "otro.v1"})), esquema=_esquema_video())
    assert r["json_parseable"] is True and r["contrato_ok"] is False


def test_sondear_con_doble_no_exige_red() -> None:
    contenido = b"video-sintetico"
    capturado: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        capturado["url"] = str(request.url)
        capturado["auth"] = request.headers.get("authorization")
        salida = json.dumps({
            "schema_version": "neurocnt_hechos_video.v1",
            "duracion_clip_ms": 5000,
            "hechos": [],
            "hechos_temporales": [{
                "clave": "vehiculo.tipo", "catalogo_version": 1, "valor": "automovil",
                "indeterminado": False, "confianza": 0.8,
                "tiempo": {"instante_ms": 1200},
                "fotogramas": [{"evidencia_id": "00000000-0000-4000-8000-000000000001", "t_ms": 1200}],
                "descripcion": "vehiculo en movimiento",
            }],
        })
        return httpx.Response(200, json={"model": "gemini-3-flash-preview", "choices": [{"message": {"content": salida}}]})

    reporte = _sondear(
        contenido, response_format=_response_format_strict(_esquema_video()),
        transporte=httpx.MockTransport(handler), api_key="clave-de-prueba",
    )
    assert reporte["contrato_ok"] is True
    assert reporte["hechos_temporales"] == 1
    assert reporte["modelo"] == "gemini-3-flash-preview"
    assert capturado["auth"] == "Bearer clave-de-prueba"
    assert "clave-de-prueba" not in json.dumps(reporte)


def test_veredicto_prioriza_strict() -> None:
    a = {"transporte_ok": True, "status": 200, "contrato_ok": True}
    b = {"transporte_ok": True, "status": 200, "contrato_ok": True}
    assert _veredicto(a, b) == ("strict_ok", "json_schema")
    assert _veredicto({**a, "contrato_ok": False}, b) == ("fallback_object", "json_object")
    assert _veredicto({"contrato_ok": False}, {"contrato_ok": False}) == ("sin_salida_estructurada", "json_schema")


# --------------------------------------------------------------------------- #
# Prueba de integración (gateway real, opt-in)
# --------------------------------------------------------------------------- #


@pytest.mark.integracion
@pytest.mark.skipif(
    shutil.which("ffmpeg") is None,
    reason="ffmpeg requerido para generar el clip real del spike",
)
def test_spike_video_salida_estructurada_gateway_real(tmp_path: Path) -> None:
    """Corre las 3 sondas contra el gateway real y cierra D6 con evidencia.

    Sin clave disponible el test se salta. Se ejecuta con:
        pytest services/worker/tests/test_video_motor_spike.py -q -m integracion
    """
    clave, origen = _clave_disponible()
    if not clave:
        pytest.skip("INNTI_DEV_API_KEY no disponible (env ni archivo remoto)")

    base_url = os.environ.get("NEUROCNT_VLM_BASE_URL", BASE_URL_DEFECTO)
    contenido = _generar_mp4(tmp_path / "spike.mp4", segundos=5)
    esquema = _esquema_video()

    reporte_a = _sondear(
        contenido, response_format=_response_format_strict(esquema), api_key=clave, base_url=base_url,
    )
    reporte_b = _sondear(
        contenido, response_format=_response_format_object(), api_key=clave, base_url=base_url, esquema=esquema,
    )
    reporte_c = _sondear(
        contenido, response_format=_response_format_object(), usar_video_url=True,
        api_key=clave, base_url=base_url, esquema=esquema,
    )
    veredicto, estrategia = _veredicto(reporte_a, reporte_b)
    reporte = {
        "veredicto": veredicto,
        "estrategia_d6": estrategia,
        "backend_esperado": BACKEND_VIDEO_ESPERADO,
        "origen_clave": origen,
        "sondas": {"a_strict": reporte_a, "b_object": reporte_b, "c_video_url": reporte_c},
    }
    # Reporte saneado: nunca la clave ni bytes.
    serializado = json.dumps(reporte, ensure_ascii=False)
    assert clave not in serializado
    assert "base64," not in serializado
    print("SPIKE_REPORT " + serializado)

    assert reporte_a["transporte_ok"], f"sonda (a) no llegó al gateway: {reporte_a.get('error')}"
    assert reporte_b["transporte_ok"], f"sonda (b) no llegó al gateway: {reporte_b.get('error')}"
    # El veredicto se cerró por evidencia, no por suposición.
    assert veredicto in {"strict_ok", "fallback_object", "sin_salida_estructurada"}
    # Con el contrato completo el gateway rechaza json_schema estricto; la vía viva es json_object.
    assert reporte_a["status"] == 400
    assert veredicto == "fallback_object"
    # El modelo SÍ procesa el video por image_url/data:video (tokens de video > 0)...
    assert (reporte_b.get("video_tokens") or 0) > 0
    # ...y NO por el control video_url (sin tokens de video): no es vía válida.
    assert reporte_c.get("video_tokens") in (None, 0)
