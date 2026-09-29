"""Matriz de confirmación y freno de recaptura (`recaptura_freno.py`).

Costura productiva (heurística #6571): la señal se arma con la forma real de la
medición shadow que persiste `score.py` (QTP-2026-001430: confianza 0.96 +
categorías compatibles), no con arreglos aislados.
"""

from types import SimpleNamespace

import pytest

from qtpillo_pixelguard.recaptura_freno import (
    CATEGORIAS_RECAPTURA_CONFIRMABLES,
    CONFIANZA_MINIMA_RECAPTURA,
    REVISION_DETECTORA_AUTORIZADA,
    aplicar_freno_evidencia,
    foto_confirmada,
    revision_con_freno,
    tope_revision,
)
from qtpillo_pixelguard.score import banda_score


def _perfil(umbral_alto: float = 70, umbral_bajo: float = 40) -> SimpleNamespace:
    """Perfil v13 (doble): bandas 40/70, pipeline v10."""
    return SimpleNamespace(umbral_alto=umbral_alto, umbral_bajo=umbral_bajo)


def _senal(**parcial):
    """Señal `moire_fft` con la forma real de la medición shadow."""
    base = {
        "clave": "moire_fft",
        "familia": "recaptura",
        "estado_evaluacion": "shadow",
        "motivo_omision": None,
        "valor": 0.96,
        "valor_bool": None,
        "confianza": 0.96,
        "detalle": {
            "estado_detector": "evaluada",
            "causa": None,
            "categorias": ["moire"],
            "revision_modelo": "recaptura_fft_cpu.v1",
            "origen_dato": "real",
            "modo": "shadow",
            "pipeline": "v10",
            "productor_id": "recaptura_pantalla_shadow",
            "duracion_ms": 1.0,
            "vistas_validas": 5,
        },
    }
    if "detalle" in parcial:
        override = parcial.pop("detalle")
        base["detalle"] = (
            {**base["detalle"], **override}
            if isinstance(override, dict)
            else override
        )
    base.update(parcial)
    return base


def test_constantes_del_contrato():
    assert CONFIANZA_MINIMA_RECAPTURA == 0.90
    assert REVISION_DETECTORA_AUTORIZADA == "recaptura_fft_cpu.v1"
    assert CATEGORIAS_RECAPTURA_CONFIRMABLES == frozenset(
        {"moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"}
    )


def test_qtp_2026_001430_confirma():
    assert foto_confirmada(_senal(), "real") is True


def test_origen_dato_real_a_nivel_detalle_confirma():
    assert foto_confirmada(_senal(detalle={"origen_dato": "real"}), "real") is True


@pytest.mark.parametrize(
    "senal,origen",
    [
        # confianza por debajo del mínimo
        (_senal(confianza=0.89), "real"),
        # sin categorías
        (_senal(detalle={"categorias": []}), "real"),
        # categoría fuera del vocabulario cerrado
        (_senal(detalle={"categorias": ["otra_categoria"]}), "real"),
        # no evaluable (timeout)
        (_senal(detalle={"estado_detector": "no_evaluable", "causa": "timeout", "categorias": []}), "real"),
        # abstención
        (_senal(detalle={"estado_detector": "abstencion", "categorias": []}), "real"),
        # desactivada
        (_senal(detalle={"estado_detector": "desactivada", "categorias": []}), "real"),
        # fallida a nivel detector
        (_senal(detalle={"estado_detector": "fallida", "categorias": []}), "real"),
        # señal omitida
        (_senal(estado_evaluacion="omitida"), "real"),
        # señal fallida
        (_senal(estado_evaluacion="fallida"), "real"),
        # corrida simulada
        (_senal(), "simulado"),
        # origen_dato simulado a nivel detalle
        (_senal(detalle={"origen_dato": "simulado"}), "real"),
        # confianza ausente
        (_senal(confianza=None), "real"),
        # confianza no numérica
        (_senal(confianza="alta"), "real"),
    ],
)
def test_no_confirman(senal, origen):
    assert foto_confirmada(senal, origen) is False


def test_senal_ausente_o_mal_formada_no_confirma():
    assert foto_confirmada(None, "real") is False
    assert foto_confirmada({}, "real") is False
    assert foto_confirmada({"familia": "otra"}, "real") is False
    assert foto_confirmada(_senal(detalle=None), "real") is False


def test_indicador_numerico_no_influye():
    """El indicador `valor` no se lee: `valor=1.0` y `None` dan el mismo veredicto."""
    con_valor = foto_confirmada(_senal(valor=1.0), "real")
    sin_valor = foto_confirmada(_senal(valor=None), "real")
    assert con_valor is True
    assert sin_valor is True
    assert con_valor == sin_valor


def test_tope_revision_derivado_y_banda():
    perfil = _perfil()
    assert tope_revision(perfil) == 69
    assert banda_score(tope_revision(perfil), perfil.umbral_bajo, perfil.umbral_alto) == "revisar"


def test_aplicar_freno_evidencia():
    perfil = _perfil()
    # confirmada: baja al tope
    assert aplicar_freno_evidencia(92.0, True, perfil) == 69
    # confirmada pero ya por debajo: no rescata
    assert aplicar_freno_evidencia(30.0, True, perfil) == 30
    # confirmada y ya en revisión: no cambia
    assert aplicar_freno_evidencia(55.0, True, perfil) == 55
    # no confirmada: intacta
    assert aplicar_freno_evidencia(92.0, False, perfil) == 92


def test_revision_con_freno_or():
    assert revision_con_freno(False, [True]) is True
    assert revision_con_freno(False, [False, True, False]) is True
    assert revision_con_freno(True, [False]) is True
    assert revision_con_freno(False, [False]) is False
    assert revision_con_freno(False, []) is False


# ── Matriz cruzada py/ts (D16) ────────────────────────────────────────────────
# La MISMA tabla de 10 casos vive en `recaptura.logica.spec.ts`
# (`matriz cruzada py/ts`). Divergencia esperada: cero.
MATRIZ_CRUZADA = [
    ("confirma", _senal(), "real", True),
    ("confianza_baja", _senal(confianza=0.89), "real", False),
    ("sin_categorias", _senal(detalle={"categorias": []}), "real", False),
    ("origen_simulado", _senal(detalle={"origen_dato": "simulado"}), "real", False),
    ("no_evaluable_timeout", _senal(detalle={"estado_detector": "no_evaluable", "causa": "timeout", "categorias": []}), "real", False),
    ("abstencion", _senal(detalle={"estado_detector": "abstencion", "categorias": []}), "real", False),
    ("omitida", _senal(estado_evaluacion="omitida"), "real", False),
    ("fallida", _senal(estado_evaluacion="fallida"), "real", False),
    ("confianza_ausente", _senal(confianza=None), "real", False),
    ("categoria_rara", _senal(detalle={"categorias": ["otra_categoria"]}), "real", False),
]


def test_matriz_cruzada_cubre_diez_casos():
    assert len(MATRIZ_CRUZADA) == 10


@pytest.mark.parametrize("caso,senal,origen,esperado", MATRIZ_CRUZADA)
def test_matriz_cruzada_py(caso, senal, origen, esperado):
    assert foto_confirmada(senal, origen) is esperado
