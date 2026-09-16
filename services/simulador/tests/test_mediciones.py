"""Mediciones sintéticas: determinismo, zonas por escenario y coherencia con PixelGuard."""

from __future__ import annotations

import pytest
from dobles_simulador import ANALISIS_ID, EVIDENCIA_IDS
from qtpillo_pixelguard.contratos import validar_forma_resultado
from qtpillo_pixelguard.pipeline import componer_corrida

from qtpillo_simulador.mediciones import ESCENARIOS, EscenarioInvalido, generar_mediciones, zona_puntaje
from qtpillo_simulador.perfil import preparar_perfil


def _componer(perfil_sim, mediciones, valores):
    return componer_corrida(perfil_sim.perfil, mediciones,
                            ejecutores={e: (lambda: {}) for e in perfil_sim.perfil.pipeline_etapas},
                            origen_dato="simulado", valores_para_compuertas=valores)


def test_determinista_por_semilla(perfil_sim):
    a = generar_mediciones(perfil_sim, ANALISIS_ID, [EVIDENCIA_IDS[0]], escenario="revisar", semilla=7)
    b = generar_mediciones(perfil_sim, ANALISIS_ID, [EVIDENCIA_IDS[0]], escenario="revisar", semilla=7)
    c = generar_mediciones(perfil_sim, ANALISIS_ID, [EVIDENCIA_IDS[0]], escenario="revisar", semilla=8)
    assert a == b
    assert a != c


def test_una_medicion_por_senal_del_perfil_y_evidencia(perfil_sim):
    mediciones, _, _ = generar_mediciones(perfil_sim, ANALISIS_ID, list(EVIDENCIA_IDS), escenario="revisar", semilla=1)
    for eid in EVIDENCIA_IDS:
        claves = sorted(m["clave"] for m in mediciones[eid])
        assert claves == sorted(perfil_sim.perfil.umbrales)
        for m in mediciones[eid]:
            senal = perfil_sim.catalogo[m["clave"]]
            if m["estado"] != "evaluada":
                continue
            assert m["confianza"] == 0.90
            if senal.tipo_valor == "booleano":
                assert isinstance(m["valor_bool"], bool) and m["valor"] is None
            else:
                assert isinstance(m["valor"], float) and m["valor_bool"] is None
            assert (m["modelo_id"] is not None) == senal.requiere_modelo
            assert m["familia"] == perfil_sim.perfil.umbrales[m["clave"]]["familia"]


def test_senales_de_ambito_reporte_se_replican(perfil_sim):
    mediciones, _, _ = generar_mediciones(perfil_sim, ANALISIS_ID, list(EVIDENCIA_IDS), escenario="aceptar", semilla=3)
    por_evidencia = [{m["clave"]: (m["valor"], m["valor_bool"]) for m in mediciones[eid]} for eid in EVIDENCIA_IDS]
    for clave, senal in perfil_sim.catalogo.items():
        valores = {pe[clave] for pe in por_evidencia}
        if senal.ambito == "reporte":
            assert len(valores) == 1, f"{clave} es de ámbito reporte y debe ser igual en todas las evidencias"


@pytest.mark.parametrize("escenario", ESCENARIOS)
@pytest.mark.parametrize("n_evidencias", [1, 2, 3])
def test_banda_por_escenario_con_perfil_seed(perfil_sim, escenario, n_evidencias):
    evidencias = list(EVIDENCIA_IDS[:n_evidencias])
    for semilla in range(6):
        mediciones, valores, _ = generar_mediciones(perfil_sim, ANALISIS_ID, evidencias, escenario=escenario, semilla=semilla)
        resultado = _componer(perfil_sim, mediciones, valores)
        assert isinstance(resultado, dict), "una corrida sintética nunca es incompleta"
        validar_forma_resultado(resultado)
        assert resultado["decision_umbral"] == escenario
        assert resultado["origen_dato"] == "simulado"
        for ev in resultado["evidencias"]:
            assert ev["vetos_aplicados"] == [], "la zona mala se construye sin disparar vetos"
            assert ev["senales_evaluadas"] >= perfil_sim.perfil.minimo_senales


@pytest.mark.parametrize("escenario", ESCENARIOS)
def test_banda_por_escenario_con_perfil_de_pixelguard(perfil_pixelguard_fila, catalogo_seed, escenario):
    perfil_sim = preparar_perfil(perfil_pixelguard_fila, catalogo_seed)
    mediciones, valores, _ = generar_mediciones(perfil_sim, ANALISIS_ID, list(EVIDENCIA_IDS[:2]), escenario=escenario, semilla=11)
    resultado = _componer(perfil_sim, mediciones, valores)
    assert isinstance(resultado, dict)
    validar_forma_resultado(resultado)
    assert resultado["decision_umbral"] == escenario


def test_compuerta_cerrada_deja_las_senales_de_la_etapa_omitidas(perfil_sim):
    mediciones, valores, omitidas = generar_mediciones(perfil_sim, ANALISIS_ID, [EVIDENCIA_IDS[0]], escenario="aceptar", semilla=5)
    assert "splicing" in omitidas, "en la zona buena la compuerta del perfil para splicing queda cerrada"
    for med in mediciones[EVIDENCIA_IDS[0]]:
        if med["clave"] in omitidas["splicing"]:
            assert med["estado"] == "omitida" and med["motivo_omision"] == "sin_sospecha_previa"
            assert med["valor"] is None and med["modelo_id"] is None
    resultado = _componer(perfil_sim, mediciones, valores)
    etapa = next(e for e in resultado["etapas"] if e["etapa"] == "splicing")
    assert etapa["estado"] == "omitida" and etapa["motivo_omision"] == "sin_sospecha_previa"


def test_compuerta_abierta_en_la_zona_mala(perfil_sim):
    _, valores, omitidas = generar_mediciones(perfil_sim, ANALISIS_ID, [EVIDENCIA_IDS[0]], escenario="descartar", semilla=5)
    assert omitidas == {}
    assert valores["ia_generada_prob"] >= 0.40 or valores["moire_fft"] >= 0.40


def test_zona_puntaje_relativa_a_las_bandas():
    assert zona_puntaje("descartar", 40, 70) == (4.0, 30.0)
    assert zona_puntaje("revisar", 40, 70) == (44.5, 65.5)
    assert zona_puntaje("aceptar", 40, 70) == (85.0, 100.0)
    with pytest.raises(EscenarioInvalido):
        zona_puntaje("aprobar", 40, 70)


def test_precision_persistida_del_peso(perfil_sim):
    """La base recomputa round(puntaje x peso(4 dec), 2); la suma debe quedar dentro de 0,05 del bruto."""
    for escenario in ESCENARIOS:
        for semilla in range(10):
            mediciones, valores, _ = generar_mediciones(perfil_sim, ANALISIS_ID, list(EVIDENCIA_IDS), escenario=escenario, semilla=semilla)
            resultado = _componer(perfil_sim, mediciones, valores)
            for ev in resultado["evidencias"]:
                suma = sum(round(s["puntaje"] * round(s["peso"], 4), 2) for s in ev["senales"] if s["estado_evaluacion"] == "evaluada")
                assert abs(suma - ev["score_bruto"]) <= 0.05
                assert abs(sum(round(s["peso"], 4) for s in ev["senales"] if s["estado_evaluacion"] == "evaluada") - 1) <= 0.001
