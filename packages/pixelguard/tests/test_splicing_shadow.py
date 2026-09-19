"""Tests de la familia splicing en shadow (CA9, Task 1).

Cubren:
- Carga del perfil v9 con bloque `splicing` cerrado y compuerta única.
- Neutralidad shadow: valor y mapa observables, influencia cero.
- Acumulación determinista de valores de etapas previas para abrir la compuerta.
- Rechazo de perfiles manipulados (modo activo, corte distinto, gate con
  señales shadow, familia obligatoria).

Sin red, sin pesos, sin subprocess real.
"""

from __future__ import annotations

import copy
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_frontera_contractual import PERFIL_ID, perfil_valido  # noqa: E402

from qtpillo_pixelguard.contratos import (  # noqa: E402
    ErrorContractual,
    ProductorDeclaracion,
    ProductorEjecutor,
)
from qtpillo_pixelguard.perfil import PerfilInvalido, cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import ejecutar_pipeline  # noqa: E402
from qtpillo_pixelguard.score import calcular_evidencia  # noqa: E402

EV = [
    "22222222-2222-4222-8222-222222222222",
    "33333333-3333-4333-8333-333333333333",
    "44444444-4444-4444-8444-444444444444",
]
MAPA_ID = "55555555-5555-4555-8555-555555555555"


def perfil_v9() -> dict:
    """Perfil v9 mínimo con la compuerta forense por similitud previa."""
    payload = perfil_valido()
    payload["clave"] = "perfil-2026-09-v9"
    payload["pipeline"]["version"] = "v9"
    payload["pipeline"]["etapas"] = [
        "duplicados", "recaptura", "ia_generada", "splicing", "score",
    ]
    payload["pipeline"]["familias_obligatorias"] = ["hash_cliente"]
    payload["pipeline"]["compuertas"] = {
        "splicing": {
            "todas": [
                {"clave": "embedding_near_dup", "operador": "gte", "valor": 0.92}
            ]
        }
    }
    payload["pipeline"]["recaptura"] = {
        "modo": "shadow", "revision_autorizada": "recaptura_fft_cpu.v1",
        "categorias_visibles": ["moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"],
        "timeout_ms_por_evidencia": 500, "timeout_ms_corrida": 1500,
        "licencia_aprobada": True,
    }
    payload["pipeline"]["ia_generada"] = {
        "modo": "shadow", "servicio": "innti-dev",
        "revision_autorizada": "innti-dev+prompt:ia-generada.v1",
        "prompt_version": "ia-generada.v1",
        "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
    }
    payload["pipeline"]["splicing"] = {
        "modo": "shadow",
        "revision_autorizada": "331b8059c3f55efec1d9075de79dd153413f2061",
        "pesos_clave": "CAT_full_v2",
        "timeout_ms_por_evidencia": 150000,
        "timeout_ms_corrida": 450000,
        "indicador_agregacion": "percentil_99",
        "corte_localizacion": 0.5,
        "mapa_max_lado_px": 1024,
        "categorias_visibles": ["splicing", "copy_move"],
    }
    payload["modelos"] = [
        {"etapa": "duplicados", "modelo_id": PERFIL_ID, "clave": "embedding-dinov2-base"},
        {"etapa": "duplicados", "modelo_id": PERFIL_ID, "clave": "hash-phash-imagehash"},
        {"etapa": "recaptura", "modelo_id": PERFIL_ID, "clave": "recaptura-qtpillo-fft-v1"},
        {"etapa": "ia_generada", "modelo_id": PERFIL_ID, "clave": "innti-dev"},
        {"etapa": "splicing", "modelo_id": PERFIL_ID, "clave": "splicing-catnet"},
        {"etapa": "splicing", "modelo_id": PERFIL_ID, "clave": "splicing-trufor"},
    ]
    for clave in ("ia_generada_prob", "moire_fft", "splicing_prob", "trufor_prob"):
        payload["umbrales"]["senales"][clave]["politica"] = "degradante"
        payload["umbrales"]["senales"][clave]["veto"] = None
    return payload


def _prod(pid, senales, fn, insumos):
    return ProductorEjecutor(
        ProductorDeclaracion(
            productor_id=pid, modelo_id=PERFIL_ID,
            senales_esperadas=senales, timeout_ms=None, insumos=insumos,
        ),
        fn,
    )


def _medicion_dup(valor: float) -> dict:
    return {
        "clave": "embedding_near_dup", "familia": "duplicado",
        "estado": "evaluada", "valor": valor, "valor_bool": None,
        "confianza": 0.9, "explicacion": "near dup", "detalle": {},
    }


class TestPerfilV9:
    def test_v9_carga_con_bloque_y_ownership_unico(self):
        perfil = cargar_perfil(perfil_v9())
        assert perfil.splicing is not None
        assert perfil.splicing["modo"] == "shadow"
        ownership = {
            senal: productor.productor_id
            for productores in perfil.productores_por_etapa.values()
            for productor in productores
            for senal in productor.senales_esperadas
        }
        assert ownership["splicing_prob"] != ownership["trufor_prob"]
        assert "splicing" not in perfil.familias_obligatorias

    def test_v9_rechaza_modo_activo(self):
        payload = perfil_v9()
        payload["pipeline"]["splicing"]["modo"] = "activo"
        with pytest.raises(PerfilInvalido, match="ca10"):
            cargar_perfil(payload)

    def test_v9_rechaza_corte_distinto(self):
        payload = perfil_v9()
        payload["pipeline"]["splicing"]["corte_localizacion"] = 0.7
        with pytest.raises(PerfilInvalido, match="corte_localizacion"):
            cargar_perfil(payload)

    def test_v9_rechaza_timeout_distinto(self):
        payload = perfil_v9()
        payload["pipeline"]["splicing"]["timeout_ms_por_evidencia"] = 5
        with pytest.raises(PerfilInvalido, match="presupuesto"):
            cargar_perfil(payload)

    def test_v9_rechaza_compuerta_con_senal_shadow(self):
        payload = perfil_v9()
        payload["pipeline"]["compuertas"] = {
            "splicing": {
                "todas": [
                    {"clave": "ia_generada_prob", "operador": "gte", "valor": 0.5}
                ]
            }
        }
        with pytest.raises(PerfilInvalido, match="ia_generada_prob"):
            cargar_perfil(payload)

    def test_v9_rechaza_segunda_clausula(self):
        payload = perfil_v9()
        payload["pipeline"]["compuertas"] = {
            "splicing": {
                "todas": [
                    {"clave": "embedding_near_dup", "operador": "gte", "valor": 0.92},
                    {"clave": "phash_dup", "operador": "lte", "valor": 4},
                ]
            }
        }
        with pytest.raises(PerfilInvalido, match="splicing"):
            cargar_perfil(payload)

    def test_v9_rechaza_familia_obligatoria_splicing(self):
        payload = perfil_v9()
        payload["pipeline"]["familias_obligatorias"] = ["hash_cliente", "splicing"]
        with pytest.raises(PerfilInvalido, match="obligatoria"):
            cargar_perfil(payload)

    def test_v9_rechaza_politica_bloqueante_splicing(self):
        payload = perfil_v9()
        payload["umbrales"]["senales"]["splicing_prob"]["politica"] = "bloqueante"
        with pytest.raises(PerfilInvalido, match="splicing_prob"):
            cargar_perfil(payload)


class TestCompuertaAcumulada:
    def _productores(self, embeddings, invocaciones):
        def duplicados(ctxs):
            return {
                "mediciones_por_evidencia": {
                    eid: [_medicion_dup(v)]
                    for eid, v in zip(ctxs, embeddings)
                }
            }

        def phash(ctxs):
            return {
                "mediciones_por_evidencia": {
                    eid: [{
                        "clave": "phash_dup", "familia": "duplicado",
                        "estado": "evaluada", "valor": 21.0, "valor_bool": None,
                        "confianza": 0.9, "explicacion": "phash", "detalle": {},
                    }] for eid in ctxs
                }
            }

        def splicing(ctxs):
            invocaciones.append(list(ctxs))
            return {
                "mediciones_por_evidencia": {
                    eid: [{
                        "clave": "splicing_prob", "familia": "splicing",
                        "estado": "shadow", "motivo_omision": None, "valor": 0.77,
                        "valor_bool": None, "confianza": None,
                        "explicacion": "splicing shadow",
                        "detalle": {
                            "revision_modelo": "331b8059c3f55efec1d9075de79dd153413f2061",
                            "revision_pesos_sha256": "a" * 64,
                            "estado_detector": "evaluada", "causa": None,
                            "modo": "shadow", "pipeline": "v9",
                            "productor_id": "catnet_splicing_shadow",
                            "categorias_forenses": ["splicing"],
                            "indicador_agregacion": "percentil_99",
                            "formato_entrada": "jpeg",
                            "area_sospechosa_pct": 12.5,
                            "mapa_evidencia_id": MAPA_ID,
                            "duracion_ms": 1.0, "origen_dato": "real",
                        },
                    }] for eid in ctxs
                }
            }

        return {
            "duplicados": [
                _prod("dup", ("embedding_near_dup",), duplicados, ("near_duplicates",)),
                _prod("ph", ("phash_dup",), phash, ("near_duplicates",)),
            ],
            "splicing": [
                _prod("sp", ("splicing_prob",), splicing, ("original",)),
            ],
        }

    def test_gate_abre_solo_por_near_dup_y_ejecuta_una_vez(self):
        perfil = cargar_perfil(perfil_v9())
        invocaciones: list = []
        prods = self._productores([0.10, 0.92, 0.20], invocaciones)
        ctxs = {eid: {"original": b"x", "near_duplicates": []} for eid in EV}
        etapas, _, _, _ = ejecutar_pipeline(perfil, prods, ctxs)
        por_etapa = {e["etapa"]: e for e in etapas}
        assert por_etapa["splicing"]["estado"] == "ok"
        assert len(invocaciones) == 1
        assert len(invocaciones[0]) == 3

    def test_gate_cerrada_no_invoca(self):
        perfil = cargar_perfil(perfil_v9())
        invocaciones: list = []
        prods = self._productores([0.10, 0.10, 0.20], invocaciones)
        ctxs = {eid: {"original": b"x", "near_duplicates": []} for eid in EV}
        etapas, _, _, _ = ejecutar_pipeline(perfil, prods, ctxs)
        por_etapa = {e["etapa"]: e for e in etapas}
        assert por_etapa["splicing"]["estado"] == "omitida"
        assert por_etapa["splicing"]["motivo_omision"] == "sin_sospecha_previa"
        assert invocaciones == []

    def test_valor_explicito_incompatible_es_error(self):
        perfil = cargar_perfil(perfil_v9())
        invocaciones: list = []
        prods = self._productores([0.10, 0.10, 0.20], invocaciones)
        ctxs = {eid: {"original": b"x", "near_duplicates": []} for eid in EV}
        with pytest.raises(ErrorContractual):
            ejecutar_pipeline(
                perfil, prods, ctxs,
                valores_para_compuertas={"embedding_near_dup": 0.92},
            )


class TestShadowNeutralidad:
    @staticmethod
    def _perfil_neutral() -> dict:
        """Perfil mínimo con splicing declarado pero no obligatorio ni en compuerta."""
        return {
            "perfil_id": PERFIL_ID,
            "clave": "perfil-neutral-v1",
            "pipeline": {
                "version": "v1",
                "etapas": ["exif_gps"],
                "compuertas": {},
                "minimo_senales": 1,
                "familias_obligatorias": ["metadatos"],
                "near_dup_umbral": 0.9,
                "phash_hamming_max": 8,
            },
            "pesos": {
                "familias": {
                    "metadatos": {"peso": 1.0, "senales": {"exif_consistente": 1.0}},
                    "splicing": {"peso": 0.0, "senales": {"splicing_prob": 1.0}},
                }
            },
            "umbrales": {
                "senales": {
                    "exif_consistente": {
                        "familia": "metadatos", "politica": "informativa",
                        "normalizacion": "escalon",
                        "params": {"p_verdadero": 100, "p_falso": 20, "p_nulo": 70},
                        "umbral": None, "veto": None,
                    },
                    "splicing_prob": {
                        "familia": "splicing", "politica": "degradante",
                        "normalizacion": "rampa",
                        "params": {"v_bueno": 0.0, "v_malo": 1.0},
                        "umbral": 0.5, "veto": None,
                    },
                }
            },
            "bandas": {"umbral_bajo": 40.0, "umbral_alto": 70.0},
            "regla_agregacion": {
                "version": 1, "metodo": "minimo_con_consenso",
                "divergencia_max_puntos": 10.0, "confianza_minima_veto": 0.80,
            },
            "modelos": [],
            "calibrado": False,
        }

    @staticmethod
    def _medicion_control() -> dict:
        return {
            "clave": "exif_consistente", "familia": "metadatos",
            "estado": "evaluada", "valor": None, "valor_bool": True,
            "confianza": 0.9, "modelo_id": None, "explicacion": "exif", "detalle": {},
        }

    def test_shadow_conserva_valor_mapa_y_no_influye(self):
        perfil = cargar_perfil(self._perfil_neutral())
        control = calcular_evidencia(EV[0], [self._medicion_control()], perfil)
        mediciones = [
            self._medicion_control(),
            {
                "clave": "splicing_prob", "familia": "splicing",
                "estado": "shadow", "valor": 0.77, "valor_bool": None,
                "confianza": None, "modelo_id": PERFIL_ID,
                "explicacion": "splicing shadow",
                "detalle": {
                    "revision_modelo": "331b8059c3f55efec1d9075de79dd153413f2061",
                    "revision_pesos_sha256": "b" * 64,
                    "estado_detector": "evaluada", "causa": None,
                    "modo": "shadow", "pipeline": "v9",
                    "productor_id": "catnet_splicing_shadow",
                    "categorias_forenses": ["splicing", "copy_move"],
                    "indicador_agregacion": "percentil_99",
                    "formato_entrada": "jpeg",
                    "area_sospechosa_pct": 30.0,
                    "mapa_evidencia_id": MAPA_ID,
                    "duracion_ms": 2.0, "origen_dato": "real",
                },
                "evidencia_salida_id": MAPA_ID,
            },
        ]
        resultado = calcular_evidencia(EV[0], mediciones, perfil)
        shadow = next(s for s in resultado["senales"] if s["clave"] == "splicing_prob")
        assert shadow["estado_evaluacion"] == "shadow"
        assert shadow["valor"] == 0.77
        assert shadow["detalle"]["mapa_evidencia_id"] == MAPA_ID
        assert shadow["peso_nominal"] == 0.0
        assert shadow["peso"] == 0.0
        assert shadow["contribucion"] == 0.0
        assert shadow["penalizacion"] == 0.0
        assert shadow["umbral_aplicado"] is None
        assert shadow["puntaje"] is None
        # Neutralidad estricta: score, bruto, decisión y vetos no cambian.
        assert resultado["score"] == control["score"]
        assert resultado["score_bruto"] == control["score_bruto"]
        assert resultado["decision_umbral"] == control["decision_umbral"]
        assert resultado["vetos_aplicados"] == control["vetos_aplicados"]

    def test_detalle_forense_cerrado_no_infla_score(self):
        perfil = cargar_perfil(self._perfil_neutral())
        control = calcular_evidencia(EV[0], [self._medicion_control()], perfil)
        mediciones = [
            self._medicion_control(),
            {
                "clave": "splicing_prob", "familia": "splicing",
                "estado": "shadow", "valor": 1.0, "valor_bool": None,
                "confianza": None, "modelo_id": PERFIL_ID,
                "explicacion": "splicing shadow",
                "detalle": {"categorias_forenses": ["copy_move"]},
            },
        ]
        resultado = calcular_evidencia(EV[0], mediciones, perfil)
        assert resultado["score_bruto"] == control["score_bruto"]
