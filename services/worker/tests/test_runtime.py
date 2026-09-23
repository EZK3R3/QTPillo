import logging
import os
import subprocess
import sys
import unittest
from pathlib import Path

from qtpillo_worker.config import ConfiguracionWorker
from qtpillo_worker.runtime import WorkerRuntime


class TestRuntime(unittest.TestCase):
    def cfg(self):
        return ConfiguracionWorker("w", "db", "url", "key", poll_interval_s=0.001)

    def test_cola_vacia_es_saludable(self):
        runtime = WorkerRuntime(self.cfg(), {"tomar_analisis": lambda: None})
        result = runtime.run_once()
        self.assertEqual(result.codigo, "cola_vacia")
        self.assertTrue(runtime.health())
        self.assertTrue(runtime.readiness())

    def test_shutdown_no_adquiere(self):
        called = []
        runtime = WorkerRuntime(self.cfg(), {"tomar_analisis": lambda: called.append(1)})
        runtime.solicitar_apagado()
        self.assertIsNone(runtime.run_once())
        self.assertEqual(called, [])

    def test_dependencia_caida_no_listo(self):
        runtime = WorkerRuntime(self.cfg(), {"comprobar_dependencias": lambda: False})
        self.assertFalse(runtime.run_once())
        self.assertFalse(runtime.readiness())

    def test_no_listo_loguea_las_dependencias_caidas(self):
        runtime = WorkerRuntime(self.cfg(), {
            "comprobar_postgres": lambda: False,
            "comprobar_storage": lambda: True,
        })
        with self.assertLogs("qtpillo_worker.runtime", level="WARNING") as captura:
            self.assertIsNone(runtime.run_once())
        self.assertFalse(runtime.readiness())
        self.assertEqual(len(captura.records), 1)
        self.assertEqual(captura.records[0].levelno, logging.WARNING)
        mensaje = captura.records[0].getMessage()
        self.assertIn("postgres", mensaje)
        self.assertNotIn("storage", mensaje)

    def test_transicion_de_readiness_loguea_una_sola_vez(self):
        runtime = WorkerRuntime(self.cfg(), {"comprobar_postgres": lambda: False})
        with self.assertLogs("qtpillo_worker.runtime", level="INFO") as captura:
            self.assertFalse(runtime.comprobar_dependencias())
            self.assertFalse(runtime.comprobar_dependencias())
        self.assertEqual(len(captura.records), 1)
        self.assertEqual(captura.records[0].levelno, logging.WARNING)

    def test_agregado_sin_sondas_conserva_comportamiento(self):
        runtime = WorkerRuntime(self.cfg(), {"comprobar_dependencias": lambda: False})
        with self.assertNoLogs("qtpillo_worker.runtime", level="INFO"):
            self.assertFalse(runtime.comprobar_dependencias())
        self.assertFalse(runtime.readiness())

    def test_comando_dinov2_documentado_funciona_sin_pythonpath_manual(self):
        """The documented clean-environment command reaches the real gate."""
        root = Path(__file__).resolve().parents[3]
        env = {"PATH": os.environ["PATH"], "HOME": os.environ.get("HOME", "")}
        result = subprocess.run(
            ["uv", "run", "--frozen", "--directory", "services/worker", "python",
             "scripts/descargar_dinov2.py", "--check-only",
             "--model-dir", str(root / ".tmp-missing-dinov2")],
            cwd=root,
            env=env,
            text=True,
            capture_output=True,
            check=False,
        )
        self.assertEqual(result.returncode, 1)
        self.assertNotIn("ModuleNotFoundError", result.stderr + result.stdout)
        self.assertNotIn("PYTHONPATH", result.stderr + result.stdout)
