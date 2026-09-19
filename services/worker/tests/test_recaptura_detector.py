"""Pruebas deterministas y de degradación del detector FFT de recaptura."""

from __future__ import annotations

import ast
import io
import unittest

from PIL import Image, ImageDraw

from qtpillo_worker.adaptadores.inferencia.recaptura import (
    MODELO_RECAPTURA,
    REVISION_RECAPTURA,
    RecapturaDetectorCPU,
)


def _png(*, plano: bool = False, lado: int = 128) -> bytes:
    image = Image.new("RGB", (lado, lado), (128, 128, 128))
    if not plano:
        draw = ImageDraw.Draw(image)
        for x in range(0, lado, 8):
            draw.line((x, 0, x, lado), fill=(245, 245, 245), width=1)
        for y in range(0, lado, 8):
            draw.line((0, y, lado, y), fill=(245, 245, 245), width=1)
        draw.rectangle((lado // 3, lado // 3, lado // 2, lado // 2), fill=(250, 250, 250))
    salida = io.BytesIO()
    image.save(salida, format="PNG")
    return salida.getvalue()


class TestRecapturaDetector(unittest.TestCase):
    def test_patron_sintetico_es_serializable_y_shadow(self) -> None:
        detector = RecapturaDetectorCPU()
        salida = detector.evaluar(_png(), origen_dato="simulado")

        self.assertEqual(salida["estado_detector"], "evaluada")
        self.assertEqual(salida["modo"], "shadow")
        self.assertEqual(salida["modelo_clave"], MODELO_RECAPTURA)
        self.assertEqual(salida["revision_modelo"], REVISION_RECAPTURA)
        self.assertGreaterEqual(salida["indicador"], 0.0)
        self.assertLessEqual(salida["indicador"], 1.0)
        self.assertEqual(salida["medicion"]["estado"], "shadow")
        self.assertNotIn("modelo_id", salida["medicion"])
        self.assertEqual(salida["medicion"]["modelo_clave"], MODELO_RECAPTURA)
        self.assertNotIn("modelo_id", salida["medicion"]["detalle"])
        self.assertNotIn("estado_evaluacion", salida["medicion"]["detalle"])
        self.assertNotIn("espectro", repr(salida))

    def test_repetir_mismos_bytes_conserva_estado_valor_y_categorias(self) -> None:
        detector = RecapturaDetectorCPU()
        primera = detector.evaluar(_png())
        for _ in range(4):
            siguiente = detector.evaluar(_png())
            self.assertEqual(siguiente["estado_detector"], primera["estado_detector"])
            self.assertEqual(siguiente["indicador"], primera["indicador"])
            self.assertEqual(siguiente["confianza"], primera["confianza"])
            self.assertEqual(siguiente["categorias"], primera["categorias"])

    def test_ilegible_plana_y_pequena_degradan_sin_cero_fabricado(self) -> None:
        detector = RecapturaDetectorCPU()
        ilegible = detector.evaluar(b"no es una imagen")
        plana = detector.evaluar(_png(plano=True))
        pequena = detector.evaluar(_png(lado=32))

        self.assertEqual(ilegible["causa"], "original_ilegible")
        self.assertIsNone(ilegible["indicador"])
        self.assertEqual(plana["causa"], "contenido_sin_variacion")
        self.assertNotIn("modelo_id", plana["medicion"])
        self.assertNotIn("estado_evaluacion", plana["medicion"])
        self.assertEqual(plana["medicion"]["modelo_clave"], MODELO_RECAPTURA)
        self.assertIsNone(plana["indicador"])
        self.assertEqual(pequena["causa"], "resolucion_insuficiente")
        self.assertIsNone(pequena["confianza"])

    def test_lote_estable_de_una_a_tres_evidencias(self) -> None:
        salida = RecapturaDetectorCPU()({
            "b": {"original": _png(), "origen_dato": "simulado"},
            "a": {"original": _png(plano=True), "origen_dato": "simulado"},
        })
        self.assertEqual(list(salida["mediciones_por_evidencia"]), ["b", "a"])
        self.assertEqual(salida["metricas"]["evidencias_evaluadas"], 1)
        self.assertEqual(salida["metricas"]["evidencias_no_evaluables"], 1)

    def test_imports_no_abren_clientes_de_red_db_o_storage(self) -> None:
        tree = ast.parse(open(__file__.replace("test_recaptura_detector.py", "../src/qtpillo_worker/adaptadores/inferencia/recaptura.py"), encoding="utf-8").read())
        imports = [node for node in ast.walk(tree) if isinstance(node, (ast.Import, ast.ImportFrom))]
        nombres = {alias.name.split(".")[0] for node in imports for alias in getattr(node, "names", [])}
        self.assertNotIn("requests", nombres)
        self.assertNotIn("httpx", nombres)
        self.assertNotIn("psycopg", nombres)


if __name__ == "__main__":
    unittest.main()
