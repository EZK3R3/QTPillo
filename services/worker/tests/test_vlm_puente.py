"""CA-capacidades-vlm-innti · T4: cliente puro, transporte y puente VLM.

Prueba de costura (heurística `corrección urgente`): el cliente puro, el
transporte acotado (destino por allowlist, dos prompts con fallos
independientes) y el puente post-boundary de `coordinar_redaccion`, con dobles
SOLO en los bordes (transporte inyectado, escritura de derivadas). No se abre
red ni base.
"""

from __future__ import annotations

import hashlib
import io
import sys
from types import SimpleNamespace

import pytest
from PIL import Image

AQUI = __file__
RAIZ = __import__("os").path.abspath(
    __import__("os").path.join(AQUI, "..", "..", "..")
)
sys.path.insert(0, __import__("os").path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, __import__("os").path.join(RAIZ, "packages", "pixelguard", "src"))

from neuralmask.vlm_innti import (  # noqa: E402
    procesar_vlm_objetivo,
    propuesta_valida,
)
from qtpillo_worker.adaptadores.inferencia.vlm_innti import (  # noqa: E402
    PROMPT_VLM_CLASIFICACION,
    PROMPT_VLM_CLASIFICACION_SHA256,
    PROMPT_VLM_DETECCION,
    PROMPT_VLM_DETECCION_SHA256,
    construir_transporte_vlm,
    resolver_servicio,
)
from qtpillo_worker.config import (  # noqa: E402
    VLM_INNTI_BASE_URL_DEFAULT,
    cargar_configuracion_vlm_innti,
)
from qtpillo_worker.orquestacion.analisis import _resolver_vlm_por_evidencia  # noqa: E402
from qtpillo_worker.orquestacion.redaccion import coordinar_redaccion  # noqa: E402

MODELO_PERFIL = "11111111-1111-4111-8111-111111111111"

PROPUESTA_OK = {
    "codigo": "C.02", "literal": "a", "confianza": 0.91,
    "razonamiento": "vehículo en zona restringida",
}
DETECCIONES_OK = [
    {"clase": "moto", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.91},
    {"clase": "carro", "bbox": [0.5, 0.5, 0.2, 0.2], "confianza": 0.5},
]


def _imagen_jpeg(ancho: int = 64, alto: int = 48) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (ancho, alto), (30, 60, 90)).save(buf, format="JPEG")
    return buf.getvalue()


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

    def confirmar(artefacto):
        return {**artefacto, "id": f"confirmada-{artefacto['tipo']}"}

    return escribir, confirmar, publicaciones


# ---------------------------------------------------------------------------
# Cliente puro
# ---------------------------------------------------------------------------


class TestClientePuro:
    def test_entregas_ok_por_prompt(self):
        def transporte(_redactada, _ref):
            return {"clasificacion": dict(PROPUESTA_OK), "detecciones": list(DETECCIONES_OK),
                    "modelo": "innti-dev"}

        salida = procesar_vlm_objetivo(
            b"jpeg-sintetico", transport=transporte, ref_ejecucion="ref-1",
        )

        assert salida["vlm_clasificacion"]["estado"] == "entregada"
        assert salida["vlm_clasificacion"]["propuesta"]["codigo"] == "C.02"
        assert salida["vlm_clasificacion"]["confianza_informada"] == pytest.approx(0.91)
        assert salida["vlm_clasificacion"]["modelo"] == "innti-dev"
        assert salida["vlm_detecciones"]["estado"] == "entregada"
        assert len(salida["vlm_detecciones"]["detecciones"]) == 2
        assert salida["vlm_detecciones"]["confianza_informada"] == pytest.approx(0.91)

    def test_timeout_del_transporte_falla_ambos(self):
        def transporte(_redactada, _ref):
            raise TimeoutError("no importa")

        salida = procesar_vlm_objetivo(
            b"jpeg-sintetico", transport=transporte, ref_ejecucion="ref-1",
        )

        for clave in ("vlm_clasificacion", "vlm_detecciones"):
            assert salida[clave]["estado"] == "fallida"
            assert salida[clave]["envelope"] == {"codigo": "TIMEOUT", "reintentable": True}

    def test_sin_derivada_no_llama_transporte(self):
        llamadas = {"n": 0}

        def transporte(_redactada, _ref):
            llamadas["n"] += 1
            return {}

        salida = procesar_vlm_objetivo(b"", transport=transporte)

        assert llamadas["n"] == 0
        assert salida["vlm_clasificacion"]["envelope"]["codigo"] == "SALIDA_INVALIDA"

    def test_salida_invalida_por_prompt_independiente(self):
        def transporte(_redactada, _ref):
            return {
                "clasificacion": {"codigo": "ZZZ", "confianza": 2.0, "razonamiento": ""},
                "detecciones": list(DETECCIONES_OK),
                "modelo": "innti-dev",
            }

        salida = procesar_vlm_objetivo(b"jpeg", transport=transporte)

        assert salida["vlm_clasificacion"]["estado"] == "fallida"
        assert salida["vlm_clasificacion"]["envelope"]["codigo"] == "SALIDA_INVALIDA"
        assert salida["vlm_detecciones"]["estado"] == "entregada"

    def test_error_embebido_reintentable_por_prompt(self):
        def transporte(_redactada, _ref):
            return {
                "clasificacion": {"_error": {"codigo": "MODELO_NO_DISPONIBLE", "reintentable": True}},
                "detecciones": list(DETECCIONES_OK),
                "modelo": "innti-dev",
            }

        salida = procesar_vlm_objetivo(b"jpeg", transport=transporte)

        assert salida["vlm_clasificacion"]["estado"] == "fallida"
        assert salida["vlm_clasificacion"]["envelope"]["codigo"] == "MODELO_NO_DISPONIBLE"
        assert salida["vlm_detecciones"]["estado"] == "entregada"

    @pytest.mark.parametrize("propuesta", [
        {"codigo": None, "confianza": 0.5, "razonamiento": "ok"},
        {"codigo": "C.02", "confianza": 0.5, "razonamiento": "ok"},
    ])
    def test_propuesta_valida(self, propuesta):
        assert propuesta_valida(propuesta)

    @pytest.mark.parametrize("propuesta", [
        {"codigo": "ZZZ", "confianza": 0.5, "razonamiento": "ok"},
        {"codigo": "C.02", "confianza": 1.5, "razonamiento": "ok"},
        {"codigo": "C.02", "confianza": 0.5},
        {"codigo": "C.02", "confianza": 0.5, "razonamiento": "x" * 2001},
    ])
    def test_propuesta_invalida(self, propuesta):
        assert not propuesta_valida(propuesta)

    def test_prompt_sha_pineado(self):
        assert hashlib.sha256(PROMPT_VLM_CLASIFICACION.encode()).hexdigest() == (
            PROMPT_VLM_CLASIFICACION_SHA256
        )
        assert hashlib.sha256(PROMPT_VLM_DETECCION.encode()).hexdigest() == (
            PROMPT_VLM_DETECCION_SHA256
        )


# ---------------------------------------------------------------------------
# Transporte acotado / configuración
# ---------------------------------------------------------------------------


class TestTransporteYConfig:
    @pytest.mark.parametrize("clave,esperado", [
        ("vlm-innti-dev", "innti-dev"),
        ("vlm-innti-dsp", "innti-dsp"),
        (None, "innti-dev"),
        ("otro", "innti-dev"),
    ])
    def test_resolver_servicio_sin_codigo(self, clave, esperado):
        assert resolver_servicio(clave) == esperado

    def test_destino_fuera_de_allowlist_no_construye(self):
        with pytest.raises(ValueError):
            construir_transporte_vlm(
                "innti-dev", api_key="k", base_url="https://evil.example.com",
            )

    def test_sin_credencial_no_construye(self):
        with pytest.raises(ValueError):
            construir_transporte_vlm(
                "innti-dev", api_key="", base_url=VLM_INNTI_BASE_URL_DEFAULT,
            )

    def test_config_default_y_allowlist(self):
        assert cargar_configuracion_vlm_innti({}).base_url == VLM_INNTI_BASE_URL_DEFAULT
        aprobada = cargar_configuracion_vlm_innti({"VLM_INNTI_BASE_URL": VLM_INNTI_BASE_URL_DEFAULT})
        assert aprobada.base_url == VLM_INNTI_BASE_URL_DEFAULT
        ajena = cargar_configuracion_vlm_innti({"VLM_INNTI_BASE_URL": "https://evil.example.com"})
        assert ajena.base_url == VLM_INNTI_BASE_URL_DEFAULT

    def test_repr_config_no_expone_url(self):
        texto = repr(cargar_configuracion_vlm_innti({}))
        assert "litellm.quipux.com" not in texto
        assert "base_url_configurada=True" in texto


# ---------------------------------------------------------------------------
# Resolución del consumidor por evidencia
# ---------------------------------------------------------------------------


def _perfil_vlm(productor_clave="vlm-innti-dev"):
    declaracion = SimpleNamespace(
        productor_id="vlm-innti-dev", modelo_clave=productor_clave,
        modelo_id="3e7327a4-e3e2-4c66-a387-5c95f064049c",
    )
    return SimpleNamespace(
        productores_por_etapa={
            "clasificacion_vlm": (declaracion,),
            "deteccion": (declaracion,),
        },
    )


class TestResolucionConsumidor:
    def test_sin_proveedor_no_hay_consumidor(self):
        deps = {"vlm_config": SimpleNamespace(base_url=VLM_INNTI_BASE_URL_DEFAULT)}
        assert _resolver_vlm_por_evidencia(
            deps, {"analisis_id": "a"}, ["ev-1"], _perfil_vlm(),
        ) == {}

    def test_sin_config_no_hay_consumidor(self):
        deps = {"proveedores_ia": {"api_key": "k"}}
        assert _resolver_vlm_por_evidencia(
            deps, {"analisis_id": "a"}, ["ev-1"], _perfil_vlm(),
        ) == {}

    def test_consumidor_arma_transporte_innti(self):
        deps = {
            "proveedores_ia": {"api_key": "k"},
            "vlm_config": SimpleNamespace(base_url=VLM_INNTI_BASE_URL_DEFAULT),
            # Plazo e intentos de la fila `modelos_ia` declarada (nunca del código).
            "parametros_modelo": lambda _modelo_id: {"timeout_ms": 30000, "max_intentos": 1},
        }
        mapa = _resolver_vlm_por_evidencia(
            deps, {"analisis_id": "a"}, ["ev-1", "ev-2"], _perfil_vlm("vlm-innti-dsp"),
        )
        assert set(mapa) == {"ev-1", "ev-2"}
        assert mapa["ev-1"]["servicio"] == "innti-dsp"
        assert mapa["ev-1"]["modelo_clave"] == "vlm-innti-dsp"

    def test_dict_inyectado_se_respeta(self):
        deps = {"vlm_por_evidencia": {"ev-1": {"transport": lambda *_: {}}}}
        assert _resolver_vlm_por_evidencia(
            deps, {"analisis_id": "a"}, ["ev-1"], _perfil_vlm(),
        ) == deps["vlm_por_evidencia"]


# ---------------------------------------------------------------------------
# Puente post-boundary de coordinar_redaccion
# ---------------------------------------------------------------------------


class TestPuenteVLM:
    def test_adjunta_entregas_sin_tocar_redaccion(self):
        escribir, confirmar, publicaciones = _escritores()
        llamadas = {"n": 0}

        def transporte(_redactada, _ref):
            llamadas["n"] += 1
            return {"clasificacion": dict(PROPUESTA_OK), "detecciones": list(DETECCIONES_OK),
                    "modelo": "innti-dev"}

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            vlm_consumidor={"transport": transporte, "timeout_ms": 60000},
        )

        assert llamadas["n"] == 1
        assert salida["intento_clasificacion"] == "obtenida"
        assert salida["intento_deteccion"] == "obtenida"
        assert salida["vlm_clasificacion"]["propuesta"]["codigo"] == "C.02"
        assert [p["tipo"] for p in publicaciones] == ["redactada", "miniatura"]

    def test_fallo_vlm_aislado_conserva_redaccion(self):
        escribir, confirmar, publicaciones = _escritores()

        def transporte(_redactada, _ref):
            raise TimeoutError("sin respuesta")

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            vlm_consumidor={"transport": transporte, "timeout_ms": 60000},
        )

        assert salida["vlm_clasificacion"]["estado"] == "fallida"
        assert salida["intento_clasificacion"] == "sin_resultado"
        assert salida["motivo_vlm_clasificacion"] == "proveedor_fallo_transitorio_sin_reintento"
        assert [p["tipo"] for p in publicaciones] == ["redactada", "miniatura"]

    def test_reutilizada_no_intenta_ni_llama(self):
        escribir, confirmar, _publicaciones = _escritores()
        llamadas = {"n": 0}

        def transporte(_redactada, _ref):
            llamadas["n"] += 1
            return {}

        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_a: "derivada-existente",
            marcar_derivada_verificada=lambda _id: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            vlm_consumidor={"transport": transporte, "timeout_ms": 60000},
        )

        assert salida["reutilizada"] is True
        assert salida["intento_clasificacion"] == "no_intentada"
        assert salida["intento_deteccion"] == "no_intentada"
        assert llamadas["n"] == 0

    def test_sin_consumidor_no_intenta(self):
        escribir, confirmar, _publicaciones = _escritores()
        salida = coordinar_redaccion(
            "ev-1", _imagen_jpeg(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.4, 0.4, 0.2, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_a: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
        )
        assert salida["intento_clasificacion"] == "no_intentada"
        assert salida["vlm_clasificacion"] is None
