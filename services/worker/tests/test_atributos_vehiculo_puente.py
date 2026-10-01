"""CA-runt-comparador-alerta · T4: puente neuralmask + redacción (entrega `vlm_atributos`).

Prueba que `procesar_vlm_objetivo` entrega los atributos sin tocar clasificación
ni detección, que un payload inválido se reporta `fallida`, y que
`coordinar_redaccion` propaga `intento_atributos`/`motivo_vlm_atributos` con la
misma semántica que los otros dos prompts (incluido el reuso de derivada).
"""

from __future__ import annotations

import hashlib
import io

import pytest
from PIL import Image

from neuralmask.vlm_innti import procesar_vlm_objetivo
from qtpillo_worker.orquestacion.redaccion import coordinar_redaccion

MODELO = "11111111-1111-4111-8111-111111111111"

PROPUESTA_OK = {
    "codigo": "C.02", "literal": "a", "confianza": 0.9, "razonamiento": "x",
}
DETECCIONES_OK = [{"clase": "carro", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.9}]
ATRIBUTOS_OK = {
    "color": "rojo", "marca": "toyota", "clase": "automovil",
    "color_conf": 0.9, "marca_conf": 0.8, "clase_conf": 0.9,
}


def _imagen_jpeg() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (30, 60, 90)).save(buf, format="JPEG")
    return buf.getvalue()


def _transporte_ok(_redactada, _ref):
    return {
        "clasificacion": dict(PROPUESTA_OK),
        "detecciones": list(DETECCIONES_OK),
        "atributos": dict(ATRIBUTOS_OK),
        "modelo": "innti-dev",
    }


def _escritores():
    publicaciones = []

    def escribir(eid, tipo, contenido, *, ancho_px, alto_px, modelo_id,
                 regiones_redactadas=None):
        artefacto = {
            "evidencia_id": eid, "tipo": tipo,
            "ruta_storage": f"{eid}/{eid}_{tipo}.jpg",
            "sha256": hashlib.sha256(contenido).hexdigest(),
            "mime": "image/jpeg", "tamano_bytes": len(contenido),
            "ancho_px": ancho_px, "alto_px": alto_px, "modelo_id": modelo_id,
            "regiones_redactadas": regiones_redactadas,
        }
        publicaciones.append(artefacto)
        return artefacto

    return escribir, lambda artefacto: {**artefacto, "id": f"ok-{artefacto['tipo']}"}


class TestProcesarAtributos:
    def test_entrega_ok_con_modelo(self):
        salida = procesar_vlm_objetivo(b"jpeg", transport=_transporte_ok, ref_ejecucion="r")

        assert salida["vlm_atributos"]["estado"] == "entregada"
        assert salida["vlm_atributos"]["atributos"] == ATRIBUTOS_OK
        assert salida["vlm_atributos"]["modelo"] == "innti-dev"
        assert salida["vlm_clasificacion"]["estado"] == "entregada"
        assert salida["vlm_detecciones"]["estado"] == "entregada"

    def test_atributos_invalidos_fallida(self):
        def transporte(_r, _ref):
            return {
                "clasificacion": dict(PROPUESTA_OK),
                "detecciones": list(DETECCIONES_OK),
                "atributos": {**ATRIBUTOS_OK, "extra": "no admitido"},
                "modelo": "innti-dev",
            }

        salida = procesar_vlm_objetivo(b"jpeg", transport=transporte)

        assert salida["vlm_atributos"]["estado"] == "fallida"
        assert salida["vlm_atributos"]["envelope"]["codigo"] == "SALIDA_INVALIDA"
        assert salida["vlm_clasificacion"]["estado"] == "entregada"

    def test_sin_derivada_falla_los_tres(self):
        salida = procesar_vlm_objetivo(b"", transport=_transporte_ok)

        for clave in ("vlm_clasificacion", "vlm_detecciones", "vlm_atributos"):
            assert salida[clave]["estado"] == "fallida"

    def test_sin_transporte_falla_los_tres(self):
        salida = procesar_vlm_objetivo(b"jpeg", transport=None)

        for clave in ("vlm_clasificacion", "vlm_detecciones", "vlm_atributos"):
            assert salida[clave]["estado"] == "fallida"


class TestRedaccionAtributos:
    def test_adjunta_intento_atributos(self):
        escribir, confirmar = _escritores()
        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            vlm_consumidor={"transport": _transporte_ok, "timeout_ms": 60000},
        )

        assert salida["intento_atributos"] == "obtenida"
        assert salida["motivo_vlm_atributos"] is None
        assert salida["vlm_atributos"]["atributos"] == ATRIBUTOS_OK

    def test_fallo_atributos_aislado(self):
        escribir, confirmar = _escritores()

        def transporte(_r, _ref):
            raise TimeoutError("sin respuesta")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            vlm_consumidor={"transport": transporte, "timeout_ms": 60000},
        )

        assert salida["intento_atributos"] == "sin_resultado"
        assert salida["motivo_vlm_atributos"] == "proveedor_fallo_transitorio_sin_reintento"

    def test_reuso_conserva_no_intentada(self):
        escribir, confirmar = _escritores()
        llamadas = {"n": 0}

        def transporte(_r, _ref):
            llamadas["n"] += 1
            return {}

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_a: "derivada-existente",
            marcar_derivada_verificada=lambda _id: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            vlm_consumidor={"transport": transporte, "timeout_ms": 60000},
        )

        assert salida["reutilizada"] is True
        assert salida["intento_atributos"] == "no_intentada"
        assert salida["motivo_vlm_atributos"] == "apagado_o_sin_credencial"
        assert llamadas["n"] == 0


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
