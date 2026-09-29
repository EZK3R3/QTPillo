"""Costura productiva del freno de recaptura en el pipeline.

Reproduce la corrida QTP-2026-001430 con la forma real de la medición shadow
(confianza 0.96 + categorías compatibles) sobre `componer_corrida` y perfil
v13 (bandas 40/70). El freno vive en `construir_resultado`, DESPUÉS del score.
"""

import copy

from qtpillo_pixelguard.pipeline import componer_corrida
from qtpillo_pixelguard.perfil import cargar_perfil
from test_frontera_contractual import EV1, EV2, EV3, perfil_valido

MODELO_UUID = "66666666-6666-4666-8666-666666666666"


def _perfil(bruto: float = 92.0, **kwargs):
    """Perfil v13 (doble) con `hash_coincide` que produce exactamente `bruto`."""
    base = perfil_valido(
        minimo_senales=1,
        familias_obligatorias=["hash_cliente"],
        **kwargs,
    )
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


def _med_recaptura(confianza: float = 0.96, categorias=("moire",), origen_dato: str = "real") -> dict:
    """Medición shadow con la forma real del detector FFT."""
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
            "categorias": list(categorias),
            "revision_modelo": "recaptura_fft_cpu.v1",
            "origen_dato": origen_dato,
            "modo": "shadow",
            "pipeline": "v10",
            "productor_id": "recaptura_pantalla_shadow",
            "duracion_ms": 1.0,
            "vistas_validas": 5,
        },
    }


def _componer(perfil, mediciones, origen_dato="real"):
    ejecutores = {etapa: (lambda: {}) for etapa in perfil.pipeline_etapas}
    return componer_corrida(
        perfil, mediciones, ejecutores, origen_dato=origen_dato
    )


def test_costura_qtp_2026_001430_92_a_69():
    perfil = _perfil(92.0)
    resultado = _componer(
        perfil, {EV1: [_med_hash(), _med_recaptura(0.96)]}
    )
    assert resultado["score"] == 69
    assert resultado["score_bruto"] == 92
    assert resultado["decision_umbral"] == "revisar"
    assert resultado["revision_sugerida"] is True
    ev = resultado["evidencias"][0]
    assert ev["score"] == 69
    assert ev["score_bruto"] == 92
    assert ev["decision_umbral"] == "revisar"


def test_bruto_identico_con_y_sin_freno():
    perfil = _perfil(92.0)
    con_freno = _componer(perfil, {EV1: [_med_hash(), _med_recaptura(0.96)]})
    sin_freno = _componer(perfil, {EV1: [_med_hash(), _med_recaptura(0.5)]})
    assert con_freno["score_bruto"] == sin_freno["score_bruto"] == 92
    assert sin_freno["score"] == 92
    assert sin_freno["revision_sugerida"] is False
    assert sin_freno["decision_umbral"] == "aceptar"


def test_ya_revisar_no_cambia():
    perfil = _perfil(55.0)
    resultado = _componer(perfil, {EV1: [_med_hash(), _med_recaptura(0.96)]})
    assert resultado["score"] == 55
    assert resultado["score_bruto"] == 55
    assert resultado["decision_umbral"] == "revisar"
    assert resultado["revision_sugerida"] is True


def test_ya_descartado_no_se_rescata():
    perfil = _perfil(30.0)
    resultado = _componer(perfil, {EV1: [_med_hash(), _med_recaptura(0.96)]})
    assert resultado["score"] == 30
    assert resultado["decision_umbral"] == "descartar"
    # La confirmación queda registrada aunque no mueva el score.
    assert resultado["revision_sugerida"] is True


def test_detector_no_evaluable_no_frena():
    perfil = _perfil(92.0)
    medicion = _med_recaptura(0.96)
    medicion["detalle"].update(
        {"estado_detector": "no_evaluable", "causa": "timeout", "categorias": []}
    )
    resultado = _componer(perfil, {EV1: [_med_hash(), medicion]})
    assert resultado["score"] == 92
    assert resultado["decision_umbral"] == "aceptar"
    assert resultado["revision_sugerida"] is False


def test_una_foto_de_tres_frena_todo():
    perfil = _perfil(92.0, divergencia_max=25.0)
    mediciones = {
        EV1: [_med_hash(), _med_recaptura(0.96)],
        EV2: [_med_hash(), _med_recaptura(0.5)],
        EV3: [_med_hash(), _med_recaptura(0.5)],
    }
    resultado = _componer(perfil, mediciones)
    assert resultado["score"] == 69
    assert resultado["revision_sugerida"] is True
    por_id = {e["evidencia_id"]: e["score"] for e in resultado["evidencias"]}
    assert por_id[EV1] == 69
    assert por_id[EV2] == 92
    assert por_id[EV3] == 92


def test_simulado_no_confirma():
    perfil = _perfil(92.0)
    resultado = _componer(
        perfil, {EV1: [_med_hash(), _med_recaptura(0.96)]}, origen_dato="simulado"
    )
    assert resultado["score"] == 92
    assert resultado["revision_sugerida"] is False


def test_determinismo():
    perfil = _perfil(92.0)
    mediciones = {EV1: [_med_hash(), _med_recaptura(0.96)]}
    uno = _componer(perfil, copy.deepcopy(mediciones))
    dos = _componer(perfil, copy.deepcopy(mediciones))
    for clave in ("score", "score_bruto", "decision_umbral", "revision_sugerida"):
        assert uno[clave] == dos[clave]
    assert uno["evidencias"][0]["score"] == dos["evidencias"][0]["score"]


def test_historico_92_aceptar_no_se_reescribe():
    """Solo análisis nuevos: un resultado sin recaptura conserva 92/aceptar."""
    perfil = _perfil(92.0)
    historico = _componer(perfil, {EV1: [_med_hash(), _med_recaptura(0.5)]})
    assert historico["score"] == 92
    assert historico["decision_umbral"] == "aceptar"
    assert historico["revision_sugerida"] is False
    # Releer el resultado no lo reescribe: no hay path de UPDATE histórico.
    copia = copy.deepcopy(historico)
    assert copia["score"] == 92
    assert copia["decision_umbral"] == "aceptar"
    assert copia["revision_sugerida"] is False
