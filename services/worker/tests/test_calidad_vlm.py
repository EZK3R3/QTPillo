"""CA-capacidades-vlm-innti · T4: calidad_imagen VLM pre-pipeline.

La señal entra como medición de entrada (misma fusión canónica) con peso 0: no
mueve el score, no abre compuertas y no colisiona con los stubs diferidos (que
emiten mediciones vacías). Sin red, sin Supabase.
"""

from __future__ import annotations

import json
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))

from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import ejecutar_pipeline  # noqa: E402
from qtpillo_pixelguard.score import calcular_evidencia  # noqa: E402
from qtpillo_pixelguard.senales import fusionar_mediciones  # noqa: E402

from qtpillo_worker.adaptadores.inferencia.productores import (  # noqa: E402
    construir_productores_por_etapa,
)
from qtpillo_worker.orquestacion.analisis import _inyectar_calidad_vlm  # noqa: E402

PERFIL_ID = "11111111-1111-4111-8111-111111111111"
EV1 = "22222222-2222-4222-8222-222222222222"
MODELO_VLM = "3e7327a4-e3e2-4c66-a387-5c95f064049c"
MODELO_OCR = "da8a86e8-3190-4959-af27-ad03cc566650"

MODELOS = [
    {
        "clave": "vlm-innti-dev", "etapa": "deteccion",
        "productor_id": "vlm-innti-dev", "modelo_id": MODELO_VLM,
        "insumos": ["original"], "senales_esperadas": ["calidad_imagen"],
        "version": "innti-dev+prompt:clasificacion.v1",
    },
    {
        "clave": "vlm-innti-dev", "etapa": "clasificacion_vlm",
        "productor_id": "vlm-innti-dev", "modelo_id": MODELO_VLM,
        "insumos": ["original"], "senales_esperadas": [], "version": "clasificacion.v1",
    },
    {
        "clave": "ocr-plate-recognizer", "etapa": "ocr_placa",
        "productor_id": "ocr-plate-recognizer", "modelo_id": MODELO_OCR,
        "insumos": ["original"], "senales_esperadas": [], "version": "v1",
    },
]


def _perfil() -> dict:
    return {
        "perfil_id": PERFIL_ID,
        "clave": "perfil-vlm-calidad",
        "pipeline": {
            "etapas": ["deteccion", "clasificacion_vlm", "ocr_placa"],
            "compuertas": {},
            "minimo_senales": 1,
            "familias_obligatorias": [],
            "captura": {
                "clientes_compatibles": ["qtpillo-pwa"],
                "bandas_precision_gps": [{"nombre": "fina", "max_m": 10}],
            },
        },
        "pesos": {"familias": {
            "calidad": {"peso": 0.0, "senales": {"calidad_imagen": 1.0}},
            "hash_cliente": {"peso": 1.0, "senales": {"hash_coincide": 1.0}},
        }},
        "umbrales": {"senales": {
            "calidad_imagen": {
                "normalizacion": "identidad", "params": {}, "umbral": None,
                "veto": None, "familia": "calidad", "politica": "informativa",
            },
            "hash_coincide": {
                "normalizacion": "escalon",
                "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 40},
                "umbral": None, "veto": None, "familia": "hash_cliente",
                "politica": "bloqueante",
            },
        }},
        "bandas": {"umbral_bajo": 40.0, "umbral_alto": 70.0},
        "regla_agregacion": {
            "version": 1, "metodo": "minimo_con_consenso",
            "divergencia_max_puntos": 10.0, "confianza_minima_veto": 0.80,
        },
        "modelos": MODELOS,
        "calibrado": False,
    }


CONTEXTOS = {EV1: {"original": b"PNG", "origen_dato": "real"}}

REDACCIONES = {EV1: {
    "vlm_detecciones": {
        "estado": "entregada",
        "detecciones": [
            {"clase": "moto", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.91},
            {"clase": "carro", "bbox": [0.5, 0.5, 0.2, 0.2], "confianza": 0.5},
        ],
        "modelo": "innti-dev",
    },
}}


def test_inyecta_calidad_sin_mutar_entrada():
    entrada = {EV1: [{"clave": "hash_coincide", "estado": "evaluada"}]}
    salida = _inyectar_calidad_vlm(entrada, REDACCIONES, cargar_perfil(_perfil()))

    assert salida is not entrada
    assert [m["clave"] for m in entrada[EV1]] == ["hash_coincide"]
    calidad = [m for m in salida[EV1] if m["clave"] == "calidad_imagen"]
    assert len(calidad) == 1
    assert calidad[0]["estado"] == "evaluada"
    assert calidad[0]["valor"] == 0.91
    assert calidad[0]["confianza"] == 0.91
    assert calidad[0]["familia"] == "calidad"
    assert calidad[0]["modelo_id"] == MODELO_VLM
    assert calidad[0]["detalle"]["servicio"] == "innti-dev"
    assert calidad[0]["detalle"]["prompt_version"] == "deteccion.v1"


def test_sin_entrega_no_inyecta():
    salida = _inyectar_calidad_vlm({EV1: []}, {EV1: {}}, cargar_perfil(_perfil()))
    assert salida[EV1] == []


def test_score_invariante_por_peso_cero():
    perfil = cargar_perfil(_perfil())
    base = [{
        "clave": "hash_coincide", "familia": "hash_cliente", "estado": "evaluada",
        "motivo_omision": None, "valor": None, "valor_bool": True,
        "confianza": 1.0, "modelo_id": None, "explicacion": "hash ok", "detalle": {},
    }]
    inyectadas = _inyectar_calidad_vlm({EV1: list(base)}, REDACCIONES, perfil)
    sin_vlm = calcular_evidencia(EV1, list(base), perfil)
    con_vlm = calcular_evidencia(EV1, inyectadas[EV1], perfil)
    assert con_vlm["score"] == sin_vlm["score"]
    assert con_vlm["score_bruto"] == sin_vlm["score_bruto"]
    assert con_vlm["decision_umbral"] == sin_vlm["decision_umbral"]


def test_sin_colision_con_stub_diferido():
    perfil = cargar_perfil(_perfil())
    productores = construir_productores_por_etapa(perfil, {})
    _etapas, mediciones_pipeline, _emb, _art = ejecutar_pipeline(
        perfil, productores, CONTEXTOS, intento=1,
    )
    # El stub de `deteccion` diferida no emite la omitida de calidad_imagen.
    assert all(m["clave"] != "calidad_imagen" for m in mediciones_pipeline[EV1])

    inyectadas = _inyectar_calidad_vlm({EV1: []}, REDACCIONES, perfil)
    fusion = fusionar_mediciones(inyectadas, mediciones_pipeline)
    calidad = [m for m in fusion[EV1] if m["clave"] == "calidad_imagen"]
    assert len(calidad) == 1
    assert calidad[0]["estado"] == "evaluada"


def test_detalle_cumple_senal_detalle_v1():
    import jsonschema

    ruta = os.path.join(RAIZ, "packages", "contracts", "schemas", "senal_detalle.v1.json")
    with open(ruta, encoding="utf-8") as fh:
        esquema = json.load(fh)
    salida = _inyectar_calidad_vlm({EV1: []}, REDACCIONES, cargar_perfil(_perfil()))
    calidad = next(m for m in salida[EV1] if m["clave"] == "calidad_imagen")
    jsonschema.validate(calidad["detalle"], esquema)
