"""CA-runt-comparador-alerta · T3: prompt `atributos_vehiculo.v1` (3.ª llamada a ciegas).

Verifica el pin sha256 real, que el transporte hace TRES requests por evidencia
con `temperature 0` y `json_schema strict`, que un fallo SOLO de atributos no
tumba clasificación ni detección, y —lo central del CA— que la ficha registral
NUNCA entra al cuerpo del request (la observación es a ciegas).
"""

from __future__ import annotations

import hashlib
import json

import httpx
import pytest

from qtpillo_worker.adaptadores.inferencia.vlm_innti import (
    ESQUEMA_ATRIBUTOS,
    PROMPT_VLM_ATRIBUTOS,
    PROMPT_VLM_ATRIBUTOS_SHA256,
    construir_transporte_vlm,
    politica_transporte,
)
from qtpillo_worker.config import VLM_INNTI_BASE_URL_DEFAULT

PROPUESTA_OK = {
    "codigo": "C.02", "literal": "a", "confianza": 0.9,
    "razonamiento": "vehículo en zona restringida",
}
DETECCIONES_OK = [{"clase": "carro", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.9}]
ATRIBUTOS_OK = {
    "color": "rojo", "marca": "toyota", "clase": "automovil",
    "color_conf": 0.9, "marca_conf": 0.8, "clase_conf": 0.9,
}

#: Tokens que probarían que la ficha registral se coló al prompt (prohibido por el CA).
_TOKENS_FICHA = ("ficha", "registral", "propietario", "soat", "rtm", "runt", "placapi")


def _handler(cuerpos, *, falla_atributos=False):
    def handler(request: httpx.Request) -> httpx.Response:
        cuerpo = json.loads(request.content)
        cuerpos.append(cuerpo)
        nombre = cuerpo["response_format"]["json_schema"]["name"]
        if nombre == "vlm_salida":
            contenido = PROPUESTA_OK
        elif nombre == "detecciones":
            contenido = {"detecciones": DETECCIONES_OK}
        else:
            if falla_atributos:
                return httpx.Response(503, json={"error": "modelo no disponible"})
            contenido = ATRIBUTOS_OK
        return httpx.Response(
            200, json={"choices": [{"message": {"content": json.dumps(contenido)}}]},
        )
    return handler


def _transporte(cuerpos, *, falla_atributos=False):
    # Plazo e intentos de la fila `vlm-innti-dev` (lote 105): la política vale para los tres prompts.
    politica = politica_transporte({"timeout_ms": 30000, "max_intentos": 1})
    return construir_transporte_vlm(
        "innti-dev", api_key="k", base_url=VLM_INNTI_BASE_URL_DEFAULT,
        transporte_http=httpx.MockTransport(_handler(cuerpos, falla_atributos=falla_atributos)),
        timeout_ms=politica.timeout_ms, max_intentos=politica.max_intentos,
    )


class TestPromptAtributos:
    def test_pin_sha256_real(self):
        assert hashlib.sha256(PROMPT_VLM_ATRIBUTOS.encode("utf-8")).hexdigest() == (
            PROMPT_VLM_ATRIBUTOS_SHA256
        )

    def test_prompt_sin_ficha_ni_pii(self):
        texto = PROMPT_VLM_ATRIBUTOS.lower()
        for token in _TOKENS_FICHA:
            assert token not in texto

    def test_esquema_cierra_dominio(self):
        assert ESQUEMA_ATRIBUTOS["additionalProperties"] is False
        for clave in ("color", "marca", "clase"):
            assert clave in ESQUEMA_ATRIBUTOS["properties"]

    def test_tercera_llamada_por_evidencia(self):
        cuerpos: list[dict] = []
        respuesta = _transporte(cuerpos)(b"jpeg-redactado", "ref")

        assert len(cuerpos) == 3
        for cuerpo in cuerpos:
            assert cuerpo["temperature"] == 0
            assert cuerpo["response_format"]["json_schema"]["strict"] is True
        nombres = {c["response_format"]["json_schema"]["name"] for c in cuerpos}
        assert nombres == {"vlm_salida", "detecciones", "atributos_vehiculo"}
        assert respuesta["atributos"] == ATRIBUTOS_OK
        assert respuesta["clasificacion"]["codigo"] == "C.02"

    def test_cuerpo_a_ciegas_de_la_ficha(self):
        cuerpos: list[dict] = []
        _transporte(cuerpos)(b"jpeg-redactado", "ref")

        atributos = next(
            c for c in cuerpos if c["response_format"]["json_schema"]["name"] == "atributos_vehiculo"
        )
        # Solo prompt + imagen: ninguna clave/valor de la ficha registral.
        texto = json.dumps(atributos)
        for token in _TOKENS_FICHA:
            assert token not in texto.lower()
        assert atributos["messages"][0]["content"][0]["text"] == PROMPT_VLM_ATRIBUTOS
        assert atributos["messages"][0]["content"][1]["type"] == "image_url"

    def test_fallo_solo_atributos_no_tumba_los_otros(self):
        from neuralmask.vlm_innti import procesar_vlm_objetivo

        cuerpos: list[dict] = []
        transporte = _transporte(cuerpos, falla_atributos=True)

        salida = procesar_vlm_objetivo(b"jpeg", transport=transporte, ref_ejecucion="ref")

        assert salida["vlm_clasificacion"]["estado"] == "entregada"
        assert salida["vlm_detecciones"]["estado"] == "entregada"
        assert salida["vlm_atributos"]["estado"] == "fallida"
        assert salida["vlm_atributos"]["envelope"]["codigo"] == "MODELO_NO_DISPONIBLE"


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
