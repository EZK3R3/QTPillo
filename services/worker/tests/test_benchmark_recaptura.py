"""Pruebas del benchmark binario gobernado de recaptura."""

from __future__ import annotations

import unittest

from qtpillo_worker.benchmark_recaptura import (
    CORTES_REPORTE,
    agregar_benchmark_recaptura,
    ejecutar_benchmark_recaptura,
)


def _muestras() -> list[dict]:
    return [
        {"categoria": "recaptura", "split": "test", "etiquetas_recaptura": {"tipo_pantalla": "lcd", "artefactos": ["moire", "reflejo"]}},
        {"categoria": "autentica", "split": "test", "etiquetas_recaptura": {"tipo_pantalla": "lcd"}},
        {"categoria": "editada", "split": "test", "etiquetas_recaptura": {"variante": "edicion", "artefactos": ["moire"]}},
    ]


class TestBenchmarkRecaptura(unittest.TestCase):
    def test_curva_binaria_excluye_otras_categorias_y_segmenta_presentes(self) -> None:
        resultados = [
            {"estado_detector": "evaluada", "indicador": 0.9, "duracion_ms": 4.0},
            {"estado_detector": "evaluada", "indicador": 0.1, "duracion_ms": 5.0},
            {"estado_detector": "evaluada", "indicador": 0.9, "duracion_ms": 5.0},
        ]
        reporte = agregar_benchmark_recaptura(
            resultados,
            _muestras(),
            dataset_estado={"estado": "listo", "activo": True},
            dataset_hash="a" * 64,
            hash_esperado="a" * 64,
        )

        self.assertEqual(len(reporte.cortes), len(CORTES_REPORTE))
        corte = next(c for c in reporte.cortes if c.corte == 0.5)
        self.assertEqual((corte.tp, corte.tn, corte.fp, corte.fn), (1, 1, 0, 0))
        self.assertEqual(corte.abstenciones, 0)
        self.assertEqual(reporte.muestras_esperadas, 2)
        self.assertEqual({segmento.eje for segmento in reporte.segmentos}, {"tipo_pantalla", "variante", "artefactos"})
        artefactos = {(segmento.valor, segmento.muestras) for segmento in reporte.segmentos if segmento.eje == "artefactos"}
        self.assertEqual(artefactos, {("moire", 2), ("reflejo", 1)})

    def test_abstencion_fallo_y_no_evaluable_reducen_cobertura(self) -> None:
        muestras = _muestras()[:2]
        resultados = [
            {"estado_detector": "abstencion", "indicador": None},
            {"estado_detector": "fallida", "indicador": None},
        ]
        reporte = agregar_benchmark_recaptura(resultados, muestras, origen_dato="simulado")
        corte = reporte.cortes[0]
        self.assertEqual(corte.abstenciones, 1)
        self.assertEqual(corte.fallos, 1)
        self.assertEqual(corte.tp + corte.fp + corte.fn + corte.tn, 0)
        self.assertEqual(reporte.oficialidad, "no_oficial")
        self.assertIn("origen_no_real", reporte.causas_no_oficialidad)

    def test_fixture_incompleta_no_es_oficial_aunque_acierte(self) -> None:
        def detector(_bytes: bytes, _muestra: dict) -> dict:
            return {"estado_detector": "evaluada", "indicador": 0.9, "duracion_ms": 1.0}

        reporte = ejecutar_benchmark_recaptura(
            "ds-2026-09-v1",
            detector,
            muestras=_muestras(),
            dataset_estado={"estado": "listo", "activo": True},
            dataset_hash="b" * 64,
            hash_esperado="b" * 64,
            origen_dato="simulado",
        )
        self.assertEqual(reporte.estado, "incompleto")
        self.assertIsNotNone(reporte.recaptura_shadow)
        self.assertEqual(reporte.recaptura_shadow.oficialidad, "no_oficial")
        self.assertNotIn("bytes_binario", reporte.model_dump_json())

    def test_oficialidad_exige_actividad_positiva(self) -> None:
        reporte = agregar_benchmark_recaptura(
            [
                {"estado_detector": "evaluada", "indicador": 0.9},
                {"estado_detector": "evaluada", "indicador": 0.1},
            ],
            _muestras()[:2],
            dataset_estado={"estado": "listo"},
            dataset_hash="a" * 64,
            hash_esperado="a" * 64,
        )
        self.assertEqual(reporte.oficialidad, "no_oficial")
        self.assertIn("dataset_no_activo", reporte.causas_no_oficialidad)

    def test_ejecucion_reporta_latencias_de_lotes_uno_dos_y_tres(self) -> None:
        def detector(_bytes: bytes, _muestra: dict) -> dict:
            return {"estado_detector": "evaluada", "indicador": 0.9, "duracion_ms": 1.0}

        reporte = ejecutar_benchmark_recaptura(
            "ds-2026-09-v1",
            detector,
            muestras=_muestras(),
            dataset_estado={"estado": "listo", "activo": True},
            dataset_hash="a" * 64,
            hash_esperado="a" * 64,
        )
        latencias = reporte.recaptura_shadow.latencias_ms
        for tamano in (1, 2, 3):
            self.assertIn(f"lote_{tamano}_p50", latencias)
            self.assertIn(f"lote_{tamano}_p95", latencias)
            self.assertIn(f"lote_{tamano}_max", latencias)


if __name__ == "__main__":
    unittest.main()
