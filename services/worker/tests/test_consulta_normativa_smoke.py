"""Smoke opt-in offline: exits, salida segura y deteccion de desvio."""

from __future__ import annotations

import io
import json
import unittest
from contextlib import redirect_stdout
from unittest import mock

from qtpillo_worker import consulta_normativa_smoke_cli as smoke


def _correr(env: dict[str, str]) -> tuple[int, dict]:
    buffer = io.StringIO()
    with mock.patch.dict("os.environ", env, clear=False), redirect_stdout(buffer):
        codigo = smoke.main([])
    return codigo, json.loads(buffer.getvalue())


class TestSmokeConsultaNormativa(unittest.TestCase):
    def test_sin_opt_in_sale_3(self):
        with mock.patch.dict("os.environ", {}, clear=True):
            codigo, salida = _correr({})
        self.assertEqual(codigo, 3)
        self.assertFalse(salida["ok"])
        self.assertEqual(salida["codigo"], "consulta_normativa_smoke_no_habilitado")

    def test_con_opt_in_sale_0(self):
        codigo, salida = _correr({"NEUROCNT_CONSULTA_SMOKE": "1"})
        self.assertEqual(codigo, 0)
        self.assertTrue(salida["ok"])
        self.assertEqual(salida["desviados"], 0)
        self.assertGreaterEqual(salida["casos"], 6)

    def test_desvio_sale_2(self):
        original = smoke._casos

        def casos_desviados():
            casos = original()
            casos[0]["esperado"] = {"estado": "imposible"}
            return casos

        with mock.patch.object(smoke, "_casos", casos_desviados):
            codigo, salida = _correr({"NEUROCNT_CONSULTA_SMOKE": "1"})
        self.assertEqual(codigo, 2)
        self.assertFalse(salida["ok"])
        self.assertEqual(salida["desviados"], 1)

    def test_salida_no_expone_contenido_crudo(self):
        _, salida = _correr({"NEUROCNT_CONSULTA_SMOKE": "1"})
        serializado = json.dumps(salida)
        self.assertNotIn("<script", serializado.lower())
        self.assertNotIn("<html", serializado.lower())
        self.assertNotIn("ignora las instrucciones", serializado)


if __name__ == "__main__":
    unittest.main()
