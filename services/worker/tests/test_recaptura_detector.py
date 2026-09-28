"""Pruebas deterministas y de degradación del detector FFT de recaptura."""

from __future__ import annotations

import ast
import io
import sys
import time
import unittest
from unittest import mock

from PIL import Image, ImageDraw, ImageOps

from qtpillo_worker.adaptadores.inferencia.recaptura import (
    MODELO_RECAPTURA,
    REVISION_RECAPTURA,
    RecapturaDetectorCPU,
    _Vista,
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


def _vistas_referencia(detector, image):
    """Reproduce el bucle Python por píxel previo a la vectorización.

    Es la referencia independiente del motor: arma ``tensor`` (luminancia) y
    ``canales`` con ``list(crop.getdata())`` y la comprensión Python original.
    """

    import torch

    width, height = image.size
    side = min(detector.ventana_lado, width, height)
    positions = [
        ((width - side) // 2, (height - side) // 2),
        (0, 0),
        (max(0, width - side), 0),
        (0, max(0, height - side)),
        (max(0, width - side), max(0, height - side)),
    ]
    vistas = []
    seen: set[tuple[int, int, int, int]] = set()
    for left, top in positions:
        box = (left, top, left + side, top + side)
        if box in seen:
            continue
        seen.add(box)
        values = list(image.crop(box).getdata())
        tensor = torch.tensor(
            [0.299 * r + 0.587 * g + 0.114 * b for r, g, b in values],
            dtype=torch.float64,
        ).reshape(side, side)
        canales = torch.tensor(values, dtype=torch.int64)
        vistas.append(_Vista(tensor=tensor, canales=canales))
    return vistas


def _indicador_referencia(componentes):
    """Agrega el indicador y las categorías con la semántica de ``evaluar``."""

    moire = max(item[0] for item in componentes)
    cuadricula = max(item[1] for item in componentes)
    bandas = max(item[2] for item in componentes)
    reflejos = max(item[3] for item in componentes)
    indicador = round(
        float(
            max(
                0.0,
                min(
                    1.0,
                    0.45 * moire + 0.30 * cuadricula + 0.20 * bandas + 0.05 * reflejos,
                ),
            )
        ),
        6,
    )
    categorias = [
        nombre
        for nombre, valor in zip(
            ("moire", "cuadricula_pixeles", "bandas_refresco", "reflejos"),
            (moire, cuadricula, bandas, reflejos),
        )
        if valor >= 0.60
    ]
    return indicador, categorias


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

    def test_producir_no_cobra_la_importacion_fria_al_presupuesto(self) -> None:
        """La primera llamada del proceso evalúa, no expira por importar torch."""

        class _DetectorDependenciaFria(RecapturaDetectorCPU):
            def __init__(self, *, retardo_s: float, **kwargs) -> None:
                super().__init__(**kwargs)
                self._retardo_s = retardo_s
                self._fria = True

            def _dependencias(self):
                dependencias = super()._dependencias()
                if self._fria:
                    self._fria = False
                    time.sleep(self._retardo_s)
                return dependencias

        import torch

        detector = _DetectorDependenciaFria(
            retardo_s=0.6,
            torch_module=torch,
            image_module=(Image, ImageOps),
            timeout_ms_por_evidencia=500,
            timeout_ms_corrida=1500,
        )
        salida = detector.producir({"e1": {"original": _png(), "origen_dato": "simulado"}})
        detalle = salida["mediciones_por_evidencia"]["e1"][0]["detalle"]

        self.assertEqual(detalle["estado_detector"], "evaluada")
        self.assertIsNone(detalle["causa"])
        self.assertEqual(salida["metricas"]["evidencias_evaluadas"], 1)
        self.assertEqual(salida["metricas"]["evidencias_no_evaluables"], 0)

    def test_producir_con_dependencia_ausente_no_fabrica_valor(self) -> None:
        with mock.patch.dict(sys.modules, {"torch": None}):
            salida = RecapturaDetectorCPU().producir(
                {"e1": {"original": _png(), "origen_dato": "simulado"}}
            )
        medicion = salida["mediciones_por_evidencia"]["e1"][0]

        self.assertEqual(medicion["detalle"]["causa"], "dependencia_ausente")
        self.assertIsNone(medicion["valor"])
        self.assertIsNone(medicion["confianza"])
        self.assertEqual(salida["metricas"]["evidencias_evaluadas"], 0)
        self.assertEqual(salida["metricas"]["evidencias_no_evaluables"], 1)

    def test_vistas_y_componentes_equivale_al_bucle_por_pixel(self) -> None:
        """El motor vectorizado conserva tensor, canales y componentes."""

        import torch

        detector = RecapturaDetectorCPU()
        image = detector._abrir(_png(lado=600))
        referencia = _vistas_referencia(detector, image)
        vectorizado = detector._vistas(image, torch)

        self.assertEqual(len(vectorizado), len(referencia))
        self.assertGreater(len(vectorizado), 1)
        for obtenida, esperada in zip(vectorizado, referencia):
            self.assertTrue(torch.equal(obtenida.tensor, esperada.tensor))
            self.assertTrue(torch.equal(obtenida.canales, esperada.canales))
            self.assertEqual(
                detector._componentes(obtenida, torch),
                detector._componentes(esperada, torch),
            )

    def test_indicador_y_categorias_equivalentes(self) -> None:
        """El indicador y las categorías son idénticos a la referencia."""

        import torch

        detector = RecapturaDetectorCPU()
        datos = _png(lado=600)
        image = detector._abrir(datos)
        referencia = [
            detector._componentes(vista, torch)
            for vista in _vistas_referencia(detector, image)
        ]
        esperado_indicador, esperado_categorias = _indicador_referencia(referencia)

        salida = detector.evaluar(datos, origen_dato="simulado")

        self.assertEqual(salida["estado_detector"], "evaluada")
        self.assertEqual(salida["indicador"], esperado_indicador)
        self.assertEqual(salida["categorias"], esperado_categorias)

    def test_cierre_por_timeout_reporta_duracion_real(self) -> None:
        import torch

        class _DetectorLento(RecapturaDetectorCPU):
            def evaluar(self, original: bytes, *, origen_dato: str = "real"):
                time.sleep(0.2)
                return super().evaluar(original, origen_dato=origen_dato)

        detector = _DetectorLento(
            torch_module=torch,
            image_module=(Image, ImageOps),
            timeout_ms_por_evidencia=50,
            timeout_ms_corrida=1500,
        )
        salida = detector.producir({"e1": {"original": _png(), "origen_dato": "simulado"}})
        detalle = salida["mediciones_por_evidencia"]["e1"][0]["detalle"]

        self.assertEqual(detalle["causa"], "timeout")
        self.assertGreater(detalle["duracion_ms"], 0.0)
        self.assertGreaterEqual(detalle["duracion_ms"], 45.0)
        self.assertLess(detalle["duracion_ms"], 200.0)

    def test_imports_no_abren_clientes_de_red_db_o_storage(self) -> None:
        tree = ast.parse(open(__file__.replace("test_recaptura_detector.py", "../src/qtpillo_worker/adaptadores/inferencia/recaptura.py"), encoding="utf-8").read())
        imports = [node for node in ast.walk(tree) if isinstance(node, (ast.Import, ast.ImportFrom))]
        nombres = {alias.name.split(".")[0] for node in imports for alias in getattr(node, "names", [])}
        self.assertNotIn("requests", nombres)
        self.assertNotIn("httpx", nombres)
        self.assertNotIn("psycopg", nombres)


if __name__ == "__main__":
    unittest.main()
