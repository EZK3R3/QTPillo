import unittest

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
