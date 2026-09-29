"""Validador del worker freno-aware (CA-recaptura-revision-humana, T3).

Costura productiva: el resultado se compone con el pipeline real (perfil v13 +
medición shadow QTP-2026-001430) y se pasa por `validar_resultado`, que espeja
la conjunción de `recaptura_freno`.
"""

from __future__ import annotations

import copy
import os
import sys

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))

import pytest  # noqa: E402

from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.pipeline import componer_corrida  # noqa: E402
from qtpillo_worker.orquestacion.analisis import (  # noqa: E402
    ResultadoRechazado,
    validar_resultado,
)
from test_frontera_contractual import EV1, perfil_valido  # noqa: E402

MODELO_UUID = "66666666-6666-4666-8666-666666666666"


def _perfil(bruto: float = 92.0):
    base = perfil_valido(minimo_senales=1, familias_obligatorias=["hash_cliente"])
    base["umbrales"]["senales"]["hash_coincide"]["params"]["p_verdadero"] = bruto
    return cargar_perfil(base)


def _med_hash() -> dict:
    return {
        "clave": "hash_coincide",
        "familia": "hash_cliente",
        "estado": "evaluada",
        "motivo_omision": None,
        "valor": None,
        "valor_bool": True,
        "confianza": 1.0,
        "modelo_id": None,
        "explicacion": "hash válido",
        "detalle": {},
    }


def _med_recaptura(confianza: float = 0.96, origen_dato: str = "real") -> dict:
    return {
        "clave": "moire_fft",
        "familia": "recaptura",
        "estado": "shadow",
        "motivo_omision": None,
        "valor": 0.96,
        "valor_bool": None,
        "confianza": confianza,
        "modelo_id": MODELO_UUID,
        "explicacion": "indicios compatibles con fotografía de pantalla",
        "detalle": {
            "estado_detector": "evaluada",
            "causa": None,
            "categorias": ["moire"],
            "revision_modelo": "recaptura_fft_cpu.v1",
            "origen_dato": origen_dato,
            "modo": "shadow",
            "pipeline": "v10",
            "productor_id": "recaptura_pantalla_shadow",
            "duracion_ms": 1.0,
            "vistas_validas": 5,
        },
    }


def _resultado(perfil, confianza: float = 0.96, origen_dato: str = "real") -> dict:
    ejecutores = {etapa: (lambda: {}) for etapa in perfil.pipeline_etapas}
    return componer_corrida(
        perfil,
        {EV1: [_med_hash(), _med_recaptura(confianza, origen_dato)]},
        ejecutores,
        origen_dato=origen_dato,
    )


def test_validador_acepta_freno_legitimo():
    perfil = _perfil(92.0)
    resultado = _resultado(perfil)
    assert resultado["score"] == 69
    assert resultado["score_bruto"] == 92
    assert resultado["revision_sugerida"] is True
    # Divergencia 0 (una sola evidencia): la revisión viene SOLO del freno.
    assert resultado["agregacion"]["divergencia"] == 0
    validar_resultado(resultado, perfil)


def test_validador_acepta_ya_descartado():
    perfil = _perfil(30.0)
    resultado = _resultado(perfil)
    assert resultado["score"] == 30
    assert resultado["decision_umbral"] == "descartar"
    assert resultado["revision_sugerida"] is True
    validar_resultado(resultado, perfil)


def test_validador_acepta_ya_revisar():
    perfil = _perfil(55.0)
    resultado = _resultado(perfil)
    assert resultado["score"] == 55
    assert resultado["decision_umbral"] == "revisar"
    validar_resultado(resultado, perfil)


def test_validador_rechaza_revision_inventada_sin_recaptura():
    perfil = _perfil(92.0)
    resultado = _resultado(perfil, confianza=0.5)
    assert resultado["revision_sugerida"] is False
    inventado = copy.deepcopy(resultado)
    inventado["revision_sugerida"] = True
    with pytest.raises(ResultadoRechazado) as exc:
        validar_resultado(inventado, perfil)
    assert "revision_sugerida_incoherente" in str(exc.value)


def test_validador_rechaza_cap_sin_confirmacion():
    perfil = _perfil(92.0)
    resultado = _resultado(perfil, confianza=0.5)
    capado = copy.deepcopy(resultado)
    # Capa la evidencia y el reporte sin confirmación: el agregado cuadra
    # (69 == min), pero la evidencia no puede bajar sin recaptura confirmada.
    capado["evidencias"][0]["score"] = 69
    capado["evidencias"][0]["decision_umbral"] = "revisar"
    capado["score"] = 69
    capado["decision_umbral"] = "revisar"
    with pytest.raises(ResultadoRechazado) as exc:
        validar_resultado(capado, perfil)
    assert "min(bruto, topes, freno)" in str(exc.value)


def test_probabilidad_fraude_null_intacta():
    perfil = _perfil(92.0)
    resultado = _resultado(perfil)
    assert resultado["probabilidad_fraude"] is None
    validar_resultado(resultado, perfil)


def test_determinismo_validador():
    perfil = _perfil(92.0)
    uno = _resultado(perfil)
    dos = _resultado(perfil)
    for clave in ("score", "score_bruto", "revision_sugerida", "decision_umbral"):
        assert uno[clave] == dos[clave]
    validar_resultado(uno, perfil)
    validar_resultado(dos, perfil)


def test_score_card_passthrough_freno_valida():
    """`_construir_score_card` no cambia: el freno solo mueve valores (score 69)."""
    from qtpillo_worker.adaptadores.persistencia.postgres import _construir_score_card

    perfil = _perfil(92.0)
    resultado = _resultado(perfil)
    card = _construir_score_card(resultado, perfil)
    assert card["score"] == 69
    assert card["score_bruto"] == 92
    assert card["decision_umbral"] == "revisar"
    assert card["revision_sugerida"] is True
