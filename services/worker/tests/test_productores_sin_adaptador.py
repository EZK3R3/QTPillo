"""CA-productores-sin-adaptador: costura productiva real.

Fixtures con la forma RPC enriquecida v10 (filas `modelos` con `clave`,
`productor_id`, `modelo_id`, `senales_esperadas`) + `cargar_perfil` real +
`construir_productores_por_etapa` real + `ejecutar_pipeline` real. Registro
vacío = sin adaptadores: cada capacidad declarada debe reportarse `omitida`
con causa distinguible, sin fabricar valores.

Regresión fail-closed: un adaptador registrado que falla en runtime conserva
`fallido`/`fallida` (no se degrada a omitida). Sin red, sin `.env.remota.local`
y sin Supabase.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from qtpillo_pixelguard.contratos import ProductorDeclaracion
from qtpillo_pixelguard.pipeline import ejecutar_pipeline
from qtpillo_pixelguard.perfil import cargar_perfil
from qtpillo_pixelguard.score import calcular_evidencia

from qtpillo_worker.adaptadores.inferencia.productores import (
    CAUSA_SIN_ADAPTADOR_POR_MODELO,
    construir_productores_por_etapa,
)

PERFIL_ID = "11111111-1111-4111-8111-111111111111"
EV1 = "22222222-2222-4222-8222-222222222222"
EV2 = "33333333-3333-4333-8333-333333333333"

MODELO_DETECCION = "53a3b18f-9e25-435a-ac34-80e361445519"
MODELO_REDACCION = "505e425d-9083-4980-bfc8-b8ec71160b49"
MODELO_OCR = "da8a86e8-3190-4959-af27-ad03cc566650"
MODELO_VLM = "3e7327a4-e3e2-4c66-a387-5c95f064049c"

MODELOS_V10_MINIMO = [
    {
        "clave": "deteccion-objetos", "etapa": "deteccion",
        "productor_id": "deteccion-objetos", "modelo_id": MODELO_DETECCION,
        "insumos": ["original"], "senales_esperadas": ["calidad_imagen"],
        "version": "[A-FIJAR-EN-APPLY]",
    },
    {
        "clave": "redaccion-egoblur-gen2", "etapa": "redaccion",
        "productor_id": "redaccion-egoblur-gen2", "modelo_id": MODELO_REDACCION,
        "insumos": ["original"], "senales_esperadas": [], "version": "gen2",
    },
    {
        "clave": "ocr-plate-recognizer", "etapa": "ocr_placa",
        "productor_id": "ocr-plate-recognizer", "modelo_id": MODELO_OCR,
        "insumos": ["original"], "senales_esperadas": [],
        "version": "cloud-1",
    },
    {
        "clave": "vlm-innti-dev", "etapa": "clasificacion_vlm",
        "productor_id": "vlm-innti-dev", "modelo_id": MODELO_VLM,
        "insumos": ["original"], "senales_esperadas": [],
        "version": "innti-dev+prompt:clasificacion.v1",
    },
]


def _perfil_v10_minimo(*, etapas=None, modelos=None) -> dict:
    return {
        "perfil_id": PERFIL_ID,
        "clave": "perfil-ca-sin-adaptador",
        "pipeline": {
            "etapas": etapas or [
                "deteccion", "redaccion", "ocr_placa", "clasificacion_vlm",
            ],
            "compuertas": {},
            "minimo_senales": 1,
            "familias_obligatorias": [],
            "near_dup_umbral": 0.92,
            "phash_hamming_max": 8,
            "captura": {
                "clientes_compatibles": ["qtpillo-pwa"],
                "bandas_precision_gps": [
                    {"nombre": "fina", "max_m": 10},
                    {"nombre": "aceptable", "max_m": 50},
                ],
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
        "modelos": modelos or MODELOS_V10_MINIMO,
        "calibrado": False,
    }


_CONTEXTOS = {
    EV1: {"original": b"PNG", "origen_dato": "real"},
    EV2: {"original": b"PNG", "origen_dato": "real"},
}


def _correr(perfil, registro=None):
    productores = construir_productores_por_etapa(perfil, registro or {})
    return ejecutar_pipeline(perfil, productores, _CONTEXTOS, intento=1)


def test_costura_v10_sin_adaptador_cuatro_etapas_omitidas():
    perfil = cargar_perfil(_perfil_v10_minimo())
    etapas, mediciones, embeddings, artefactos = _correr(perfil)
    por_etapa = {e["etapa"]: e for e in etapas}

    assert set(por_etapa) == {
        "deteccion", "redaccion", "ocr_placa", "clasificacion_vlm",
    }
    for etapa in por_etapa.values():
        assert etapa["estado"] == "omitida"
        assert etapa["motivo_omision"] == "desactivada_por_configuracion"
        assert etapa["error"] is None
        assert etapa["senales_fallidas"] == []
        assert etapa["metricas"]["causa"] == "adaptador_no_disponible"
        assert etapa["trazabilidad"][0]["categoria_fallo"] is None

    assert por_etapa["deteccion"]["senales_omitidas"] == ["calidad_imagen"]
    for nombre in ("redaccion", "ocr_placa", "clasificacion_vlm"):
        # Sin señales declaradas: omitida sin mediciones fantasma.
        assert por_etapa[nombre]["senales_omitidas"] == []

    # `deteccion-objetos` es una clave de ejecución diferida (su señal real la
    # produce el puente VLM): el stub no fabrica la omitida para no colisionar
    # en la fusión. El resto de claves sin adaptador conservan su emisión.
    for eid in (EV1, EV2):
        assert mediciones[eid] == []

    assert embeddings == []
    assert artefactos == []


def test_diferidas_emiten_mediciones_vacias_sin_perder_senales_omitidas():
    perfil = cargar_perfil(_perfil_v10_minimo())
    etapas, mediciones, _, _ = _correr(perfil)
    deteccion = {e["etapa"]: e for e in etapas}["deteccion"]

    assert deteccion["estado"] == "omitida"
    assert deteccion["motivo_omision"] == "desactivada_por_configuracion"
    # La señal declarada se conserva aunque no haya medición ficticia.
    assert deteccion["senales_omitidas"] == ["calidad_imagen"]
    assert deteccion["trazabilidad"][0]["categoria_fallo"] is None
    for eid in (EV1, EV2):
        assert mediciones.get(eid) == []


def test_costura_v10_sin_adaptador_no_ok_con_error_y_score_invariante():
    perfil = cargar_perfil(_perfil_v10_minimo())
    etapas, mediciones, _, _ = _correr(perfil)

    # Coherencia estado–error: ningún registro `ok`/`omitida` con error.
    for etapa in etapas:
        if etapa["estado"] in ("ok", "omitida"):
            assert etapa["error"] is None

    base = [{
        "clave": "hash_coincide", "familia": "hash_cliente", "estado": "evaluada",
        "motivo_omision": None, "valor": None, "valor_bool": True,
        "confianza": 1.0, "modelo_id": None, "explicacion": "hash ok",
        "detalle": {},
    }]
    sin_etapas = calcular_evidencia(EV1, list(base), perfil)
    con_etapas = calcular_evidencia(EV1, base + list(mediciones[EV1]), perfil)
    # Omitidas informativas pesan 0: el score no cambia.
    assert con_etapas["score"] == sin_etapas["score"]
    assert con_etapas["score_bruto"] == sin_etapas["score_bruto"]
    assert con_etapas["decision_umbral"] == sin_etapas["decision_umbral"]


def test_causas_distinguibles_por_modelo_y_regla_general_futura():
    declaraciones = [
        ProductorDeclaracion(
            productor_id="ocr-fast-alpr", modelo_id=MODELO_DETECCION,
            modelo_clave="ocr-fast-alpr", senales_esperadas=("calidad_imagen",),
        ),
        ProductorDeclaracion(
            productor_id="vlm-claude-haiku-4-5", modelo_id=MODELO_VLM,
            modelo_clave="vlm-claude-haiku-4-5", senales_esperadas=("calidad_imagen",),
        ),
        ProductorDeclaracion(
            productor_id="modelo-futuro-xyz", modelo_id=MODELO_OCR,
            modelo_clave="modelo-futuro-xyz", senales_esperadas=("calidad_imagen",),
        ),
    ]
    perfil = SimpleNamespace(
        productores_por_etapa={
            "ocr_placa": (declaraciones[0],),
            "clasificacion_vlm": (declaraciones[1],),
            "runt": (declaraciones[2],),
        },
        umbrales={"calidad_imagen": {"familia": "calidad"}},
    )
    ejecutores = construir_productores_por_etapa(perfil, {})

    def explicacion(etapa: str) -> str:
        salida = ejecutores[etapa][0].callable({EV1: {"origen_dato": "real"}})
        medicion = salida["mediciones_por_evidencia"][EV1][0]
        assert medicion["estado"] == "omitida"
        assert medicion["valor"] is None
        assert medicion["valor_bool"] is None
        assert medicion["confianza"] is None
        return medicion["explicacion"]

    assert explicacion("ocr_placa").startswith("sin adaptador implementado")
    vlm = explicacion("clasificacion_vlm")
    assert vlm.startswith("sin adaptador implementado")
    assert "aprovisionamiento" not in vlm
    # Clave futura no listada: default con la clave, sin código nuevo.
    assert explicacion("runt").startswith(
        "sin adaptador implementado: modelo-futuro-xyz"
    )
    # La causa del placeholder de detección sigue disponible en el mapa aunque
    # su stub sea diferido (no emite la omitida).
    assert "aprovisionamiento/licencia" in CAUSA_SIN_ADAPTADOR_POR_MODELO["deteccion-objetos"]


def test_clave_diferida_no_emite_medicion_omitida():
    declaracion = ProductorDeclaracion(
        productor_id="deteccion-objetos", modelo_id=MODELO_DETECCION,
        modelo_clave="deteccion-objetos", senales_esperadas=("calidad_imagen",),
    )
    perfil = SimpleNamespace(
        productores_por_etapa={"deteccion": (declaracion,)},
        umbrales={"calidad_imagen": {"familia": "calidad"}},
    )
    ejecutores = construir_productores_por_etapa(perfil, {})
    salida = ejecutores["deteccion"][0].callable({EV1: {"origen_dato": "real"}})
    assert salida["mediciones_por_evidencia"] == {EV1: []}


@pytest.mark.parametrize("causa", ["modelo-inexistente-abc"])
def test_clave_futura_no_requiere_codigo_nuevo(causa):
    declaracion = ProductorDeclaracion(
        productor_id=causa, modelo_id=MODELO_OCR,
        modelo_clave=causa, senales_esperadas=("calidad_imagen",),
    )
    perfil = SimpleNamespace(
        productores_por_etapa={"runt": (declaracion,)},
        umbrales={"calidad_imagen": {"familia": "calidad"}},
    )
    ejecutores = construir_productores_por_etapa(perfil, {})
    salida = ejecutores["runt"][0].callable({EV1: {"origen_dato": "real"}})
    medicion = salida["mediciones_por_evidencia"][EV1][0]
    assert medicion["explicacion"].startswith(f"sin adaptador implementado: {causa}")


def test_fail_closed_adaptador_registrado_que_falla():
    perfil = cargar_perfil(_perfil_v10_minimo())

    def _explota(_contextos):
        raise ValueError("cableado roto del adaptador")

    etapas, mediciones, _, _ = _correr(perfil, {"deteccion-objetos": _explota})
    por_etapa = {e["etapa"]: e for e in etapas}
    deteccion = por_etapa["deteccion"]

    assert deteccion["estado"] == "fallido"
    assert deteccion["error"] is not None
    assert deteccion["senales_fallidas"] == ["calidad_imagen"]
    assert deteccion["trazabilidad"][0]["categoria_fallo"] == "fallo_productor"

    medicion = next(m for m in mediciones[EV1] if m["clave"] == "calidad_imagen")
    assert medicion["estado"] == "fallida"
    assert medicion["motivo_omision"] == "error_modelo"

    # El resto de capacidades sin adaptador siguen omitidas.
    for nombre in ("redaccion", "ocr_placa", "clasificacion_vlm"):
        assert por_etapa[nombre]["estado"] == "omitida"


def test_fail_closed_adaptador_registrado_con_salida_invalida():
    perfil = cargar_perfil(_perfil_v10_minimo())

    def _salida_invalida(_contextos):
        return {"metricas": {"k": 1}}  # sin mediciones_por_evidencia

    etapas, mediciones, _, _ = _correr(
        perfil, {"deteccion-objetos": _salida_invalida}
    )
    deteccion = {e["etapa"]: e for e in etapas}["deteccion"]
    assert deteccion["estado"] == "fallido"
    assert deteccion["trazabilidad"][0]["categoria_fallo"] == "salida_invalida"
    assert "calidad_imagen" in deteccion["senales_fallidas"]
    assert all(
        m["estado"] == "fallida"
        for m in mediciones[EV1] if m["clave"] == "calidad_imagen"
    )
