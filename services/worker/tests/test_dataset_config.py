"""Tests de la configuración del dataset y de las plantillas de manifiesto."""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

from qtpillo_worker.config import (
    ConfiguracionDataset,
    ConfiguracionInvalida,
    cargar_configuracion_dataset,
)


class TestCargarConfiguracionDataset(unittest.TestCase):
    def setUp(self) -> None:
        self.env = {
            "DATASET_BUCKET": "pixelguard-dataset",
            "DATASET_VERSION_INICIAL": "esperando_corpus",
            "DATASET_RETENCION_DIAS": "90",
            "DATASET_BENCHMARK_PRECISION_MIN": "0.85",
            "DATASET_BENCHMARK_RECALL_MIN": "0.80",
            "DATASET_MAX_IMAGENES": "75",
        }

    def test_config_valido(self) -> None:
        cfg = cargar_configuracion_dataset(self.env)
        self.assertIsInstance(cfg, ConfiguracionDataset)
        self.assertEqual(cfg.dataset_bucket, "pixelguard-dataset")
        self.assertEqual(cfg.dataset_version_inicial, "esperando_corpus")
        self.assertEqual(cfg.retencion_dias, 90)
        self.assertAlmostEqual(cfg.benchmark_precision_min, 0.85)
        self.assertAlmostEqual(cfg.benchmark_recall_min, 0.80)
        self.assertEqual(cfg.max_imagenes, 75)

    def test_config_sin_bucket(self) -> None:
        sin_bucket = {k: v for k, v in self.env.items() if k != "DATASET_BUCKET"}
        with self.assertRaises(ConfiguracionInvalida) as ctx:
            cargar_configuracion_dataset(sin_bucket)
        self.assertIn("DATASET_BUCKET requerido", str(ctx.exception))

    def test_config_bucket_vacio(self) -> None:
        env = dict(self.env, DATASET_BUCKET="   ")
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion_dataset(env)

    def test_config_retencion_invalida(self) -> None:
        env = dict(self.env, DATASET_RETENCION_DIAS="0")
        with self.assertRaises(ConfiguracionInvalida) as ctx:
            cargar_configuracion_dataset(env)
        self.assertIn("DATASET_RETENCION_DIAS debe ser positivo", str(ctx.exception))

    def test_config_max_imagenes_fuera_rango_menor(self) -> None:
        env = dict(self.env, DATASET_MAX_IMAGENES="30")
        with self.assertRaises(ConfiguracionInvalida) as ctx:
            cargar_configuracion_dataset(env)
        self.assertIn("DATASET_MAX_IMAGENES debe estar entre 45 y 75", str(ctx.exception))

    def test_config_max_imagenes_fuera_rango_mayor(self) -> None:
        env = dict(self.env, DATASET_MAX_IMAGENES="100")
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion_dataset(env)

    def test_config_precision_fuera_de_rango(self) -> None:
        env = dict(self.env, DATASET_BENCHMARK_PRECISION_MIN="1.5")
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion_dataset(env)

    def test_config_recall_negativo(self) -> None:
        env = dict(self.env, DATASET_BENCHMARK_RECALL_MIN="-0.1")
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion_dataset(env)

    def test_config_max_imagenes_no_numerico(self) -> None:
        env = dict(self.env, DATASET_MAX_IMAGENES="setenta-y-cinco")
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion_dataset(env)

    def test_repr_no_expone_bucket(self) -> None:
        cfg = cargar_configuracion_dataset(self.env)
        s = repr(cfg)
        self.assertNotIn("pixelguard-dataset", s)


class TestPlantillaManifiestoCSV(unittest.TestCase):
    EXPECTED_HEADER = ("id,nombre_archivo,categoria,etiqueta_fraude,etiqueta_plagio,"
                       "licencia,fuente,origen_captura,dataset_version,split,sha256,"
                       "variantes,notas")

    def test_header_plantilla_csv(self) -> None:
        ruta = Path(__file__).resolve().parents[3] / "datasets" / "manifiestos" / "plantilla.csv"
        with open(ruta, encoding="utf-8") as fh:
            primera_linea = fh.readline().rstrip("\n")
        self.assertEqual(primera_linea, self.EXPECTED_HEADER)


class TestPlantillaGroundTruthCSV(unittest.TestCase):
    EXPECTED_HEADER = "id,codigo_esperado,literal,es_fraude,placa_esperada,observaciones"

    def test_header_plantilla_csv(self) -> None:
        ruta = Path(__file__).resolve().parents[3] / "datasets" / "ground-truth" / "plantilla.csv"
        with open(ruta, encoding="utf-8") as fh:
            primera_linea = fh.readline().rstrip("\n")
        self.assertEqual(primera_linea, self.EXPECTED_HEADER)


class TestPlantillaManifiestoJSON(unittest.TestCase):
    EXPECTED_KEYS = {"id", "nombre_archivo", "categoria", "etiqueta_fraude",
                     "etiqueta_plagio", "licencia", "fuente", "origen_captura",
                     "dataset_version", "split", "sha256", "variantes", "notas"}

    def test_plantilla_json_valida(self) -> None:
        ruta = Path(__file__).resolve().parents[3] / "datasets" / "manifiestos" / "plantilla.json"
        with open(ruta, encoding="utf-8") as fh:
            data = json.load(fh)
        self.assertIsInstance(data, list)
        self.assertGreaterEqual(len(data), 1)
        self.assertEqual(set(data[0].keys()), self.EXPECTED_KEYS)


if __name__ == "__main__":
    unittest.main()
