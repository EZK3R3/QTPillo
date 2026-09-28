"""Tests del benchmark gobernado de splicing/copy-move (CA9, Task 4)."""

from __future__ import annotations

from qtpillo_worker.benchmark_splicing import (
    CORTE_EVALUACION_SPLICING,
    ResultadoMuestra,
    construir_reporte,
    es_oficial,
    evaluar_candidato,
    exclusiones,
    iou,
)


def _muestras():
    return [
        ResultadoMuestra("autentica", indicador=0.10, tiene_mapa=True, iou=0.0),
        ResultadoMuestra("autentica", indicador=0.20),
        ResultadoMuestra("splicing", indicador=0.80, tiene_mapa=True, tiene_zona=True, iou=0.9),
        ResultadoMuestra("copy_move", indicador=0.70, tiene_mapa=True, tiene_zona=True, iou=0.7),
        ResultadoMuestra("splicing", indicador=0.30, tiene_mapa=True, tiene_zona=True, iou=0.4),
    ]


class TestEvaluarCandidato:
    def test_matriz_binaria_y_cobertura(self):
        resultado = evaluar_candidato(_muestras(), candidato="splicing-catnet")
        assert resultado["corte_evaluacion"] == CORTE_EVALUACION_SPLICING
        assert resultado["tp"] == 2
        assert resultado["fn"] == 1
        assert resultado["tn"] == 2
        assert resultado["fp"] == 0
        assert resultado["cobertura"] == 1.0
        assert resultado["latencias_ms"]["p50"] <= resultado["latencias_ms"]["p95"]

    def test_categorias_y_variantes(self):
        resultado = evaluar_candidato(
            [ResultadoMuestra("splicing", indicador=0.9, variante="redimensionado_075")],
            candidato="splicing-catnet",
        )
        assert {c["categoria"] for c in resultado["por_categoria"]} == {
            "autentica", "splicing", "copy_move", "edicion_sitio"
        }
        assert resultado["por_variante"][0]["valor"] == "redimensionado_075"

    def test_fila_cero_declara_caso_no_medido(self):
        resultado = evaluar_candidato(
            [ResultadoMuestra("splicing", indicador=0.9)],
            candidato="splicing-catnet",
        )
        por_categoria = {c["categoria"]: c for c in resultado["por_categoria"]}
        assert por_categoria["edicion_sitio"]["muestras"] == 0
        assert por_categoria["edicion_sitio"]["evaluadas"] == 0
        assert por_categoria["copy_move"]["muestras"] == 0

    def test_edicion_sitio_cuenta_como_manipulacion(self):
        resultado = evaluar_candidato(
            [
                ResultadoMuestra("edicion_sitio", indicador=0.9, latencia_ms=5.0),
                ResultadoMuestra("edicion_sitio", indicador=0.1, latencia_ms=15.0),
            ],
            candidato="splicing-catnet",
        )
        assert resultado["tp"] == 1
        assert resultado["fn"] == 1
        por_categoria = {c["categoria"]: c for c in resultado["por_categoria"]}
        assert por_categoria["edicion_sitio"]["muestras"] == 2
        assert por_categoria["edicion_sitio"]["evaluadas"] == 2
        assert por_categoria["edicion_sitio"]["fn"] == 1

    def test_latencias_por_tipo_p50_y_max(self):
        resultado = evaluar_candidato(
            [
                ResultadoMuestra("edicion_sitio", indicador=0.9, latencia_ms=5.0),
                ResultadoMuestra("edicion_sitio", indicador=0.1, latencia_ms=15.0),
                ResultadoMuestra("autentica", indicador=0.1, latencia_ms=9.0),
            ],
            candidato="splicing-catnet",
        )
        latencias = resultado["latencias_ms"]
        assert latencias["p50_edicion_sitio"] == 5.0
        assert latencias["max_edicion_sitio"] == 15.0
        assert latencias["max_autentica"] == 9.0
        assert latencias["max_splicing"] == 0.0

    def test_no_evaluables_no_cuentan(self):
        resultado = evaluar_candidato(
            [ResultadoMuestra("splicing", estado="no_evaluable")],
            candidato="splicing-catnet",
        )
        assert resultado["no_evaluables"] == 1
        assert resultado["cobertura"] == 0.0

    def test_iou(self):
        a = {"x": 0.0, "y": 0.0, "ancho": 0.5, "alto": 0.5}
        b = {"x": 0.0, "y": 0.0, "ancho": 0.5, "alto": 0.5}
        assert iou(a, b) == 1.0
        c = {"x": 0.5, "y": 0.5, "ancho": 0.5, "alto": 0.5}
        assert iou(a, c) == 0.0


class TestReporteYExclusiones:
    def _reporte(self, **overrides):
        resultado = evaluar_candidato(_muestras(), candidato="splicing-catnet")
        params = dict(
            revision="331b8059c3f55efec1d9075de79dd153413f2061",
            revision_pesos_sha256="a" * 64,
            origen_dato="simulado",
            resultados=[resultado],
            variantes=resultado["por_variante"],
            localizacion=resultado["localizacion"],
            candidatos_excluidos=exclusiones(
                turbolens_causa="autorizacion_ausente",
                trufor_causa="licencia_no_aprobada",
            ),
            catalogo_completo=False,
            dataset_listo=True,
            dataset_activo=True,
            hash_coincide=True,
            particion="test",
            transferencias_cerradas=True,
        )
        params.update(overrides)
        return construir_reporte(**params)

    def test_simulado_no_es_oficial(self):
        reporte = self._reporte()
        assert reporte["oficialidad"] == "no_oficial"
        assert "origen_no_real" in reporte["causas_no_oficialidad"]
        # La exclusión de gobernanza queda visible pero NO agrega causa.
        assert "candidato_excluido" not in reporte["causas_no_oficialidad"]
        assert len(reporte["candidatos_excluidos"]) == 2
        assert reporte["corte_evaluacion"] == 0.5

    def test_exclusion_gobernanza_no_bloquea_al_principal(self):
        """Criterio #2/#7: exclusión por licencia/gobernanza no frena al principal."""
        reporte = self._reporte(
            origen_dato="real", catalogo_completo=True,
            candidatos_excluidos=exclusiones(
                turbolens_causa="autorizacion_ausente",
                trufor_causa="licencia_no_aprobada",
            ),
        )
        assert reporte["oficialidad"] == "oficial"
        assert reporte["causas_no_oficialidad"] == []

    def test_exclusion_operativa_bloquea(self):
        reporte = self._reporte(
            origen_dato="real", catalogo_completo=True,
            candidatos_excluidos=[{"candidato": "turbolens", "causa": "adaptador_no_disponible"}],
        )
        assert reporte["oficialidad"] == "no_oficial"
        assert "candidato_excluido" in reporte["causas_no_oficialidad"]

    def test_sin_ninguna_medicion_es_resultado_ausente(self):
        sin_universo = evaluar_candidato(
            [ResultadoMuestra("splicing", estado="no_evaluable")],
            candidato="splicing-catnet",
        )
        reporte = self._reporte(
            origen_dato="real", catalogo_completo=True, candidatos_excluidos=[],
            resultados=[sin_universo], variantes=sin_universo["por_variante"],
            localizacion=sin_universo["localizacion"],
        )
        assert "resultado_obligatorio_ausente" in reporte["causas_no_oficialidad"]
        assert reporte["oficialidad"] == "no_oficial"

    def test_no_evaluable_por_muestra_no_vuelve_incompleta_la_corrida(self):
        """Criterio #12: un no_evaluable por muestra baja cobertura, no la oficialidad."""
        muestras = _muestras() + [ResultadoMuestra("splicing", estado="no_evaluable")]
        resultado = evaluar_candidato(muestras, candidato="splicing-catnet")
        reporte = self._reporte(
            origen_dato="real", catalogo_completo=True, candidatos_excluidos=[],
            resultados=[resultado], variantes=resultado["por_variante"],
            localizacion=resultado["localizacion"],
        )
        assert resultado["no_evaluables"] == 1
        assert "resultado_obligatorio_ausente" not in reporte["causas_no_oficialidad"]
        assert reporte["oficialidad"] == "oficial"

    def test_transferencia_no_cerrada_es_causa(self):
        reporte = self._reporte(
            origen_dato="real", catalogo_completo=True, candidatos_excluidos=[],
            transferencias_cerradas=False,
        )
        assert "transferencia_no_cerrada" in reporte["causas_no_oficialidad"]

    def test_real_completo_es_oficial(self):
        reporte = self._reporte(
            origen_dato="real", catalogo_completo=True, candidatos_excluidos=[],
        )
        assert reporte["oficialidad"] == "oficial"
        assert reporte["causas_no_oficialidad"] == []

    def test_exclusion_causa_desconocida_falla(self):
        import pytest

        with pytest.raises(ValueError):
            exclusiones(turbolens_causa="otra")

    def test_es_oficial_exige_todo(self):
        assert not es_oficial(
            dataset_listo=True, dataset_activo=True, hash_coincide=True,
            particion="test", origen_dato="simulado", catalogo_completo=True,
            transferencias_cerradas=True,
        )
        assert es_oficial(
            dataset_listo=True, dataset_activo=True, hash_coincide=True,
            particion="test", origen_dato="real", catalogo_completo=True,
            transferencias_cerradas=True,
        )
