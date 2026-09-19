"""Matriz contractual: shadow degradado nunca participa en el score."""

from types import SimpleNamespace

import pytest

from qtpillo_pixelguard.score import calcular_evidencia


def _perfil():
    return SimpleNamespace(
        umbrales={
            "hash_coincide": {"familia": "hash_cliente", "politica": "bloqueante", "normalizacion": "escalon", "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50}, "veto": None},
            "moire_fft": {"familia": "recaptura", "politica": "degradante", "normalizacion": "rampa", "params": {"v_bueno": 0, "v_malo": 1}, "veto": {"valor": 0.9, "operador": "gte", "tope_score": 39}},
        },
        minimo_senales=1,
        familias_obligatorias=(),
        umbral_bajo=40,
        umbral_alto=70,
        confianza_minima_veto=0.9,
        peso_nominal=lambda clave, familia: 1.0 if clave == "hash_coincide" else 0.0,
    )


@pytest.mark.parametrize("estado,causa,valor", [
    ("shadow", "contenido_sin_variacion", None),
    ("shadow", "original_ilegible", None),
    ("shadow", "dependencia_ausente", None),
    ("shadow", "timeout", None),
    ("shadow", "fallo_productor", None),
    ("shadow", None, 1.0),
])
def test_shadow_matriz_no_cambia_score(estado, causa, valor):
    perfil = _perfil()
    base = [{
        "clave": "hash_coincide", "familia": "hash_cliente", "estado": "evaluada",
        "motivo_omision": None, "valor_bool": True, "valor": None,
        "confianza": 1.0, "detalle": {}, "explicacion": "hash valido",
    }]
    medicion = {
        "clave": "moire_fft", "familia": "recaptura", "estado": estado,
        "motivo_omision": None, "valor": valor, "valor_bool": None,
        "confianza": None, "modelo_id": "22222222-2222-4222-8222-222222222222",
        "detalle": {"estado_detector": "evaluada" if causa is None else "no_evaluable", "causa": causa},
        "explicacion": "shadow",
    }
    resultado = calcular_evidencia(
        "22222222-2222-4222-8222-222222222222", base + [medicion], perfil
    )
    referencia = calcular_evidencia(
        "22222222-2222-4222-8222-222222222222", base, perfil
    )
    for clave in ("score_bruto", "score", "decision_umbral", "vetos_aplicados", "senales_evaluadas", "confianza_media"):
        assert resultado[clave] == referencia[clave]
    shadow = next(s for s in resultado["senales"] if s["clave"] == "moire_fft")
    assert shadow["motivo_omision"] is None
    assert shadow["peso"] == shadow["contribucion"] == shadow["penalizacion"] == 0.0
    assert shadow["detalle"]["causa"] == causa
