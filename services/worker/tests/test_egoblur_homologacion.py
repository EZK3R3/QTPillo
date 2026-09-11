"""Tests EgoBlur homologacion T3: runtime JIT + contrato (sin pesos reales).

unittest puro; skip elegante sin torch. Sinteticos + fixture crudo.
"""

import os
import struct
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from neuralmask.egoblur_homologacion import (  # noqa: E402
    agrupar_resultados_smoke,
    ejecutar_artefacto,
    homologar_artefacto,
    mapear_a_contrato,
    preparar_entrada,
    resolver_config,
    validar_salida,
)
from neuralmask.redaccion import NeuralMaskError  # noqa: E402


def deteccion_valida(funcion="rostro"):
    return {
        "clase": funcion,
        "bbox": [0.1, 0.1, 0.2, 0.2],
        "confianza": 0.9,
        "modelo_clave": "redaccion-egoblur-gen2",
        "modelo_version": "gen2",
    }


def fixture_crudo(ancho=64, alto=48):
    buf = bytearray(ancho * alto * 3)
    for y in range(alto):
        for x in range(ancho):
            o = (y * ancho + x) * 3
            buf[o] = (x * 3 + y * 5) % 256
            buf[o + 1] = (x * 7 + y * 11) % 256
            buf[o + 2] = (x * 13 + y * 17) % 256
    return struct.pack(">II", ancho, alto) + bytes(buf)


class FakeModelo:
    def __init__(self, salida):
        self._salida = salida

    def __call__(self, _entrada):
        return self._salida


class TestContrato(unittest.TestCase):
    def test_valido_rostro_y_placa(self):
        for funcion in ("rostro", "placa"):
            with self.subTest(funcion=funcion):
                self.assertTrue(validar_salida([deteccion_valida(funcion)], funcion))

    def test_clase_ajena_rechazada(self):
        self.assertFalse(validar_salida([deteccion_valida("rostro")], "placa"))
        with self.assertRaises(NeuralMaskError):
            mapear_a_contrato([{"bbox": [0.1, 0.1, 0.2, 0.2], "confianza": 0.9, "clase": "vehiculo"}], "rostro")

    def test_vehiculo_persona_rechazados(self):
        for clase in ("vehiculo", "persona"):
            with self.subTest(clase=clase):
                det = deteccion_valida("rostro")
                det["clase"] = clase
                self.assertFalse(validar_salida([det], "rostro"))

    def test_bbox_mala_rechazada(self):
        for bbox in ([0, 0, 0, 0.2], [1.5, 0.1, 0.2, 0.2], [0.1, 0.1, -0.2, 0.2], "no-lista"):
            with self.subTest(bbox=bbox):
                det = deteccion_valida()
                det["bbox"] = bbox
                self.assertFalse(validar_salida([det], "rostro"))

    def test_confianza_nan_inf_fuera_rango(self):
        for valor in (float("nan"), float("inf"), -0.1, 1.5, None, "alta"):
            with self.subTest(valor=valor):
                det = deteccion_valida()
                det["confianza"] = valor
                self.assertFalse(validar_salida([det], "rostro"))

    def test_ausente_y_no_lista(self):
        self.assertFalse(validar_salida(None, "rostro"))
        self.assertFalse(validar_salida("texto", "rostro"))
        self.assertFalse(validar_salida([deteccion_valida()][0], "rostro"))

    def test_len_mayor_64(self):
        self.assertFalse(validar_salida([deteccion_valida() for _ in range(65)], "rostro"))

    def test_version_ajena(self):
        det = deteccion_valida()
        det["modelo_version"] = "gen1"
        self.assertFalse(validar_salida([det], "rostro"))

    def test_vehiculo_id_rechazado(self):
        det = deteccion_valida()
        det["vehiculo_id"] = "v1"
        self.assertFalse(validar_salida([det], "rostro"))
        with self.assertRaises(NeuralMaskError):
            mapear_a_contrato([{"clase": "rostro", "bbox": [0.1, 0.1, 0.2, 0.2], "confianza": 0.5, "vehiculo_id": "v1"}], "rostro")

    def test_texto_ocr_rechazado(self):
        with self.assertRaises(NeuralMaskError):
            mapear_a_contrato([{"clase": "placa", "bbox": [0.1, 0.1, 0.2, 0.2], "confianza": 0.5, "texto": "ABC123"}], "placa")

    def test_mapeo_estampa_clave_y_version(self):
        out = mapear_a_contrato([{"bbox": [0.1, 0.1, 0.2, 0.2], "confianza": 0.7}], "placa")
        self.assertEqual(out[0]["modelo_clave"], "redaccion-egoblur-gen2")
        self.assertEqual(out[0]["modelo_version"], "gen2")
        self.assertEqual(out[0]["clase"], "placa")

    def test_mapeo_rechaza_salida_no_lista(self):
        # Fail-closed: tensor/tupla/dict/bytes/None/str/int jamas se
        # convierten en [] ni se homologan como validos.
        for salida in (("a", "b"), {"clase": "rostro"}, b"binario", None,
                       "texto", 42, 0.5):
            with self.subTest(salida=repr(salida)):
                with self.assertRaises(NeuralMaskError) as ctx:
                    mapear_a_contrato(salida, "rostro")
                self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
                self.assertFalse(ctx.exception.reintentable)


class TestSalidaIncompatibleFailClosed(unittest.TestCase):
    """Recorrido real de homologar_artefacto() con salida incompatible.

    Internos (carga/runtime/ejecucion/preparacion) con fakes para aislar
    exactamente la decision fail-closed sobre la salida, sin torch ni pesos.
    """

    def _parchear(self, salida_cruda):
        import neuralmask.egoblur_homologacion as h
        reales = (h.cargar_artefacto, h.leer_versiones_runtime,
                  h.ejecutar_artefacto, h.preparar_entrada)
        h.cargar_artefacto = lambda ruta, ref="": object()
        h.leer_versiones_runtime = lambda: {
            "nombre": "egoblur-jit", "torch": "test",
            "egoblur": None, "python": "3.0.0"}
        h.ejecutar_artefacto = lambda modulo, tensor, timeout_ms=15000: salida_cruda
        h.preparar_entrada = lambda *a, **k: (
            {"forma": [1, 3, 48, 64], "dtype": "float32", "rgb": b"x"},
            {"decodificacion": "test", "color": "RGB", "dtype": "float32",
             "rango": [0, 1], "resize": "none", "tamano_entrada": [64, 48]})
        return reales

    def _restaurar(self, reales):
        import neuralmask.egoblur_homologacion as h
        (h.cargar_artefacto, h.leer_versiones_runtime,
         h.ejecutar_artefacto, h.preparar_entrada) = reales

    def _config(self):
        return {"rostro_jit": "/tmp/no-existe-rostro.jit",
                "placa_jit": "/tmp/no-existe-placa.jit",
                "version": "gen2", "timeout_ms": 15000,
                "backend": "egoblur-jit", "harness_sintetico": True}

    def test_homologar_rechaza_salida_no_lista(self):
        for salida in (("a", "b"), {"clase": "rostro"}, b"binario",
                       "texto", 42, None):
            with self.subTest(salida=repr(salida)):
                reales = self._parchear(salida)
                try:
                    resultado = homologar_artefacto("rostro", dict(self._config()))
                finally:
                    self._restaurar(reales)
                self.assertEqual(resultado["estado"], "no_homologado")
                self.assertEqual(resultado["codigo"], "SALIDA_INVALIDA")

    def test_homologar_acepta_lista_vacia_como_contrato(self):
        # Distincion fijada: [] es contrato valido (cero detecciones);
        # no-lista es SALIDA_INVALIDA. Este test fija la primera mitad.
        reales = self._parchear([])
        try:
            resultado = homologar_artefacto("rostro", dict(self._config()))
        finally:
            self._restaurar(reales)
        self.assertEqual(resultado["estado"], "homologado")
        self.assertEqual(resultado["codigo"], "ok")


class TestBackend(unittest.TestCase):
    def test_backend_nube_rechazado(self):
        anterior = os.environ.get("NEURALMASK_EGOBLUR_BACKEND")
        os.environ["NEURALMASK_EGOBLUR_BACKEND"] = "nube"
        try:
            with self.assertRaises(NeuralMaskError) as ctx:
                resolver_config()
            self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
            self.assertFalse(ctx.exception.reintentable)
        finally:
            if anterior is None:
                os.environ.pop("NEURALMASK_EGOBLUR_BACKEND", None)
            else:
                os.environ["NEURALMASK_EGOBLUR_BACKEND"] = anterior

    def test_backend_onnx_rechazado(self):
        anterior = os.environ.get("NEURALMASK_EGOBLUR_BACKEND")
        os.environ["NEURALMASK_EGOBLUR_BACKEND"] = "onnx"
        try:
            with self.assertRaises(NeuralMaskError):
                resolver_config()
        finally:
            if anterior is None:
                os.environ.pop("NEURALMASK_EGOBLUR_BACKEND", None)
            else:
                os.environ["NEURALMASK_EGOBLUR_BACKEND"] = anterior


class TestTimeout(unittest.TestCase):
    def test_timeout_fake(self):
        import time

        class Lento:
            def __call__(self, _entrada):
                time.sleep(0.05)
                return []

        with self.assertRaises(NeuralMaskError) as ctx:
            ejecutar_artefacto(Lento(), {"torch": None}, timeout_ms=1)
        self.assertEqual(ctx.exception.codigo, "TIMEOUT")
        self.assertTrue(ctx.exception.reintentable)


class TestPreparacion(unittest.TestCase):
    def test_preparacion_declarada(self):
        datos = fixture_crudo()
        tensor, prep = preparar_entrada(datos, 64, 48, {"expected_input_size": [32, 24]},
                                        permitir_fixture=True)
        self.assertEqual(prep["resize"], "32x24")
        self.assertEqual(prep["tamano_entrada"], [32, 24])
        for clave in ("decodificacion", "color", "dtype", "rango", "resize", "tamano_entrada"):
            self.assertIn(clave, prep)
        self.assertEqual(prep["color"], "RGB")
        self.assertEqual(prep["dtype"], "float32")
        self.assertEqual(tensor["forma"], [1, 3, 24, 32])

    def test_preparacion_nativa(self):
        datos = fixture_crudo()
        _tensor, prep = preparar_entrada(datos, 64, 48, None, permitir_fixture=True)
        self.assertEqual(prep["resize"], "none")
        self.assertEqual(prep["tamano_entrada"], [64, 48])

    def test_tamano_fijo_sin_valores_rechazado(self):
        datos = fixture_crudo()
        with self.assertRaises(NeuralMaskError) as ctx:
            preparar_entrada(datos, 64, 48, {"tamano_fijo": True}, permitir_fixture=True)
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")


class TestModoRealVsFixture(unittest.TestCase):
    """Separacion explicita modo real / modo fixture (#5247).

    El fixture crudo solo vive en el harness interno (opt-in declarado
    `permitir_fixture=True`); el modo real usa decoder PIL y jamas
    degrada automaticamente al fixture.
    """

    def test_fixture_determinista_con_pil_presente_y_ausente(self):
        import neuralmask.egoblur_homologacion as h
        datos = fixture_crudo()
        real_intentar_pil = h._intentar_pil
        try:
            # PIL presente pero roto: el fixture no debe consultarlo.
            h._intentar_pil = lambda: object()
            tensor, prep = h.preparar_entrada(datos, 64, 48, None, permitir_fixture=True)
            self.assertEqual(prep["decodificacion"], "fixture-crudo")
            self.assertEqual(prep["tamano_entrada"], [64, 48])
            self.assertEqual(tensor["forma"], [1, 3, 48, 64])
            # PIL ausente: el fixture sigue decodificando igual.
            h._intentar_pil = lambda: None
            tensor2, prep2 = h.preparar_entrada(datos, 64, 48, None, permitir_fixture=True)
            self.assertEqual(prep2["decodificacion"], "fixture-crudo")
            self.assertEqual(tensor2["forma"], tensor["forma"])
        finally:
            h._intentar_pil = real_intentar_pil

    def test_fixture_no_aceptado_en_modo_real(self):
        import neuralmask.egoblur_homologacion as h
        datos = fixture_crudo()
        with self.assertRaises(NeuralMaskError):
            h.preparar_entrada(datos, 64, 48, None)
        # El modo real jamas emite decodificacion fixture-crudo: o usa
        # PIL o falla cerrado (sin PIL → MODELO_NO_DISPONIBLE).
        real_intentar_pil = h._intentar_pil
        try:
            h._intentar_pil = lambda: None
            with self.assertRaises(NeuralMaskError) as ctx:
                h.preparar_entrada(datos, 64, 48, None)
            self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
        finally:
            h._intentar_pil = real_intentar_pil

    def test_modo_fixture_no_expuesto_a_usuario_o_env(self):
        import inspect
        import neuralmask.egoblur_homologacion as h
        params = inspect.signature(h.preparar_entrada).parameters
        self.assertIn("permitir_fixture", params)
        self.assertIs(params["permitir_fixture"].default, False)
        for clave in ("NEURALMASK_EGOBLUR_FIXTURE", "EGOBLUR_FIXTURE", "FIXTURE"):
            self.assertNotIn(clave, __import__("os").environ)

    def test_homologacion_sintetica_llega_al_jit_fake(self):
        # Recorrido real de homologar_artefacto() con el fixture interno:
        # debe superar la preparacion y llegar a ejecutar el JIT (fake),
        # incluso con PIL instalado (bug #5243: antes fallaba en la rama
        # PIL por oler el ambiente en vez del modo declarado).
        import neuralmask.egoblur_homologacion as h
        reales = (h.cargar_artefacto, h.leer_versiones_runtime, h.ejecutar_artefacto)
        llamado = {}
        try:
            h.cargar_artefacto = lambda ruta, ref="": object()
            h.leer_versiones_runtime = lambda: {
                "nombre": "egoblur-jit", "torch": "test",
                "egoblur": None, "python": "3.0.0"}

            def _fake_ejecutar(modulo, tensor, timeout_ms=15000):
                llamado["jit_alcanzado"] = True
                llamado["forma"] = tensor.get("forma") if isinstance(tensor, dict) else None
                return []

            h.ejecutar_artefacto = _fake_ejecutar
            resultado = h.homologar_artefacto("rostro", {
                "rostro_jit": "/tmp/no-existe-rostro.jit",
                "placa_jit": "/tmp/no-existe-placa.jit",
                "version": "gen2", "timeout_ms": 15000,
                "backend": "egoblur-jit", "harness_sintetico": True})
        finally:
            (h.cargar_artefacto, h.leer_versiones_runtime,
             h.ejecutar_artefacto) = reales
        self.assertTrue(llamado.get("jit_alcanzado"), "el JIT fake debe ser alcanzado")
        self.assertEqual(resultado["estado"], "homologado")
        self.assertEqual(resultado["codigo"], "ok")
        self.assertEqual(resultado["preparacion"].get("decodificacion"), "fixture-crudo")


class TestSmoke(unittest.TestCase):
    def _scripts_en_path(self):
        ruta = os.path.join(os.path.dirname(__file__), "..", "scripts")
        if ruta not in sys.path:
            sys.path.insert(0, ruta)

    def test_smoke_fake_valido_sin_red(self):
        self._scripts_en_path()
        import smoke_egoblur
        import hashlib

        contenido = b"fake-jit-valido"
        sha = hashlib.sha256(contenido).hexdigest()
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            ruta = os.path.join(tmp, "egoblur-gen2-rostro.jit")
            with open(ruta, "wb") as fh:
                fh.write(contenido)
            manifiesto = {
                "version_conjunto": "gen2",
                "artefactos": [{
                    "funcion": "rostro", "version": "gen2", "sha256": sha,
                    "tamano_bytes": len(contenido),
                }],
            }
            real = smoke_egoblur.homologar_artefacto
            real_rt = (smoke_egoblur.resolver_runtime, smoke_egoblur.verificar_runtime)
            smoke_egoblur.resolver_runtime = lambda: {"dir": tmp, "python_bin": "x",
                                                      "infer_py": "x", "check_py": "x"}
            smoke_egoblur.verificar_runtime = lambda runtime, timeout_ms=15000: {
                "python": "3.12.0", "egoblur": "2.0.1",
                "torch": "2.9.1", "torchvision": "0.24.1"}
            smoke_egoblur.homologar_artefacto = lambda funcion, config=None: {
                "funcion": funcion, "estado": "homologado", "codigo": "ok",
                "runtime": {"nombre": "egoblur-jit"}, "preparacion": {},
                "version": "gen2", "sha16": sha[:16] + "…", "dur_ms": 1.0}
            try:
                resultado = smoke_egoblur.evaluar_un_artefacto("rostro", manifiesto, tmp, 15000)
            finally:
                smoke_egoblur.homologar_artefacto = real
                (smoke_egoblur.resolver_runtime,
                 smoke_egoblur.verificar_runtime) = real_rt
            self.assertEqual(resultado["estado"], "homologado")
            self.assertEqual(resultado["fase"], "smoke")

    def test_smoke_ausente_no_homologado(self):
        self._scripts_en_path()
        import smoke_egoblur
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            manifiesto = {
                "version_conjunto": "gen2",
                "artefactos": [{
                    "funcion": "placa", "version": "gen2", "sha256": "ab" * 32,
                    "tamano_bytes": 8,
                }],
            }
            resultado = smoke_egoblur.evaluar_un_artefacto("placa", manifiesto, tmp, 15000)
            self.assertEqual(resultado["estado"], "no_homologado")
            self.assertEqual(resultado["codigo"], "MODELO_NO_DISPONIBLE")

    def test_smoke_corrupto_no_homologado(self):
        self._scripts_en_path()
        import smoke_egoblur
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            ruta = os.path.join(tmp, "egoblur-gen2-placa.jit")
            with open(ruta, "wb") as fh:
                fh.write(b"bytes-corruptos")
            manifiesto = {
                "version_conjunto": "gen2",
                "artefactos": [{
                    "funcion": "placa", "version": "gen2", "sha256": "ab" * 32,
                    "tamano_bytes": 15,
                }],
            }
            real_rt = (smoke_egoblur.resolver_runtime, smoke_egoblur.verificar_runtime)
            smoke_egoblur.resolver_runtime = lambda: {"dir": tmp, "python_bin": "x",
                                                      "infer_py": "x", "check_py": "x"}
            smoke_egoblur.verificar_runtime = lambda runtime, timeout_ms=15000: {
                "python": "3.12.0", "egoblur": "2.0.1",
                "torch": "2.9.1", "torchvision": "0.24.1"}
            try:
                resultado = smoke_egoblur.evaluar_un_artefacto("placa", manifiesto, tmp, 15000)
            finally:
                (smoke_egoblur.resolver_runtime,
                 smoke_egoblur.verificar_runtime) = real_rt
            self.assertEqual(resultado["estado"], "no_homologado")
            self.assertEqual(resultado["codigo"], "SALIDA_INVALIDA")

    def test_smoke_version_mezclada_no_homologado(self):
        self._scripts_en_path()
        import smoke_egoblur
        import hashlib
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            contenido = b"fake-jit-mezcla"
            sha = hashlib.sha256(contenido).hexdigest()
            with open(os.path.join(tmp, "egoblur-gen2-rostro.jit"), "wb") as fh:
                fh.write(contenido)
            manifiesto = {
                "version_conjunto": "gen2",
                "artefactos": [{
                    "funcion": "rostro", "version": "gen1", "sha256": sha,
                    "tamano_bytes": len(contenido),
                }],
            }
            real_rt = (smoke_egoblur.resolver_runtime, smoke_egoblur.verificar_runtime)
            smoke_egoblur.resolver_runtime = lambda: {"dir": tmp, "python_bin": "x",
                                                      "infer_py": "x", "check_py": "x"}
            smoke_egoblur.verificar_runtime = lambda runtime, timeout_ms=15000: {
                "python": "3.12.0", "egoblur": "2.0.1",
                "torch": "2.9.1", "torchvision": "0.24.1"}
            try:
                resultado = smoke_egoblur.evaluar_un_artefacto("rostro", manifiesto, tmp, 15000)
            finally:
                (smoke_egoblur.resolver_runtime,
                 smoke_egoblur.verificar_runtime) = real_rt
            self.assertEqual(resultado["estado"], "no_homologado")
            self.assertEqual(resultado["codigo"], "SALIDA_INVALIDA")
            self.assertTrue(resultado["bytes_ok"])
            self.assertFalse(resultado["homologado"])

    def test_smoke_manifiesto_pendiente_no_intenta_inferencia(self):
        self._scripts_en_path()
        import json as _json
        import subprocess as _subprocess
        import sys as _sys
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            ruta_m = os.path.join(tmp, "pendiente.json")
            with open(ruta_m, "w", encoding="utf-8") as fh:
                _json.dump({"version_conjunto": "gen2", "artefactos": []}, fh)
            script = os.path.join(os.path.dirname(__file__), "..", "scripts", "smoke_egoblur.py")
            proc = _subprocess.run(
                [_sys.executable, script, "--manifiesto", ruta_m,
                 "--modelos-dir", tmp, "--artefacto", "todos"],
                capture_output=True, text=True,
            )
            self.assertEqual(proc.returncode, 3, proc.stdout + proc.stderr)
            lineas = [l for l in proc.stdout.strip().splitlines() if l.strip()]
            self.assertEqual(len(lineas), 2)
            for linea in lineas:
                obj = _json.loads(linea)
                self.assertEqual(obj["estado"], "no_homologado")
                self.assertEqual(obj["codigo"], "MODELO_NO_DISPONIBLE")
                self.assertEqual(obj["dur_ms"], 0.0)

    def test_red_aislada_bloquea_urlopen(self):
        self._scripts_en_path()
        import smoke_egoblur
        import urllib.request
        with smoke_egoblur.red_aislada():
            with self.assertRaises(NeuralMaskError) as ctx:
                urllib.request.urlopen("https://example.invalid/modelo.jit", timeout=1)
    def test_red_aislada_bloquea_socket(self):
        self._scripts_en_path()
        import smoke_egoblur
        import socket
        with smoke_egoblur.red_aislada():
            with self.assertRaises(NeuralMaskError) as ctx:
                socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")

    def test_smoke_sin_pii(self):
        self._scripts_en_path()
        import smoke_egoblur
        import json as _json
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            manifiesto = {
                "version_conjunto": "gen2",
                "artefactos": [{
                    "funcion": "rostro", "version": "gen2", "sha256": "ab" * 32,
                    "tamano_bytes": 8,
                }],
            }
            resultado = smoke_egoblur.evaluar_un_artefacto("rostro", manifiesto, tmp, 15000)
            texto = _json.dumps(resultado)
            for senal in ("ABC123", "bbox", "base64"):
                self.assertNotIn(senal, texto)
            if "url" in texto:
                self.assertNotIn("https", texto)


class TestEvaluacion(unittest.TestCase):
    def _scripts_en_path(self):
        ruta = os.path.join(os.path.dirname(__file__), "..", "scripts")
        if ruta not in sys.path:
            sys.path.insert(0, ruta)

    def test_recall_conteo_fn_y_latencias(self):
        self._scripts_en_path()
        from evaluar_egoblur_pwa import calcular_metricas
        conteos = [
            {"rostros_anot": 2, "placas_anot": 1, "rostros_det": 2, "placas_det": 1,
             "lat_rostro_ms": 10.0, "lat_placa_ms": 20.0},
            {"rostros_anot": 4, "placas_anot": 3, "rostros_det": 1, "placas_det": 5,
             "lat_rostro_ms": 30.0, "lat_placa_ms": 40.0},
        ]
        m = calcular_metricas(conteos)
        self.assertAlmostEqual(m["recall_rostros"], 3 / 6)
        self.assertAlmostEqual(m["recall_placas"], 4 / 4)
        self.assertEqual(m["falsos_negativos"], {"rostros": 3, "placas": 0})
        self.assertEqual(m["denominador"], {"fotos": 2, "rostros_anotados": 6, "placas_anotadas": 4})
        self.assertIn("p50_ms", m["latencias"]["rostro"])
        self.assertIn("p95_ms", m["latencias"]["global"])
        self.assertGreater(m["latencias"]["rostro"]["p50_ms"], 0)

    def test_formato_sin_pii_ni_placas(self):
        self._scripts_en_path()
        import json as _json
        from evaluar_egoblur_pwa import construir_informe, calcular_metricas
        conteos = [{"rostros_anot": 1, "placas_anot": 1, "rostros_det": 1, "placas_det": 1,
                    "lat_rostro_ms": 5.0, "lat_placa_ms": 6.0}]
        metricas = calcular_metricas(conteos)
        manifiesto = {"version_conjunto": "gen2", "artefactos": [
            {"funcion": "rostro", "sha256": "ab" * 32},
            {"funcion": "placa", "sha256": "cd" * 32}]}
        informe = construir_informe("sint", manifiesto, {"nombre": "egoblur-jit"}, metricas, True)
        for clave in ("conjunto", "recalls", "denominador", "modelo_version",
                      "aprobacion", "commit", "fecha"):
            _ = clave
        self.assertIn("denominador", informe)
        self.assertIn("modelo_version", informe)
        self.assertIn("aprobacion", informe)
        self.assertIn("commit", informe)
        self.assertIn("fecha", informe)
        self.assertEqual(informe["aprobacion"],
                         {"umbrales_aprobados": False, "aprobado_por": "", "fecha": ""})
        texto = _json.dumps(informe)
        for senal in ("ABC123", "bbox", "base64"):
            self.assertNotIn(senal, texto)

    def test_vacio_error_seguro(self):
        self._scripts_en_path()
        from evaluar_egoblur_pwa import calcular_metricas
        with self.assertRaises(NeuralMaskError):
            calcular_metricas([])

    def test_denominador_cero_no_evaluable(self):
        self._scripts_en_path()
        from evaluar_egoblur_pwa import calcular_metricas
        conteos = [{"rostros_anot": 0, "placas_anot": 0, "rostros_det": 0, "placas_det": 0,
                    "lat_rostro_ms": 5.0, "lat_placa_ms": 6.0}]
        m = calcular_metricas(conteos)
        self.assertFalse(m["apto_tecnico"])
        self.assertTrue(m["no_evaluable"])

    def test_placa_texto_rechazada(self):
        self._scripts_en_path()
        import json as _json
        import tempfile
        from evaluar_egoblur_pwa import cargar_anotaciones
        with tempfile.TemporaryDirectory() as tmp:
            ruta = os.path.join(tmp, "anotaciones.json")
            with open(ruta, "w", encoding="utf-8") as fh:
                _json.dump({"foto1.jpg": {"rostros_n": 1, "placas_n": "ABC123"}}, fh)
            with self.assertRaises(NeuralMaskError) as ctx:
                cargar_anotaciones(ruta)
            self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")


def _gate_manifiesto():
    return {
        "version_conjunto": "gen2",
        "artefactos": [{
            "funcion": funcion,
            "version": "gen2",
            "formato": "jit",
            "origen": {"tipo": "oficial", "fuente": "release oficial",
                       "evidencia": "acta", "verificada": True},
            "aprobacion_excepcional": {"aprobada": False, "aprobada_por": "",
                                       "fecha": "", "evidencia": None},
            "url_directa": "file:///tmp/%s.jit" % funcion,
            "tamano_bytes": 16,
            "sha256": "ab" * 32,
            "licencia": {"spdx": "Apache-2.0", "evidencia_url": "LICENSE", "verificada": True},
            "runtime": {"nombre": "egoblur-jit"},
        } for funcion in ("rostro", "placa")],
    }


def _gate_smoke():
    return {funcion: {
        "bytes_ok": True, "homologado": True, "estado": "homologado",
        "runtime": {"nombre": "egoblur-jit"}, "salida_valida": True,
        "smoke_ok": True, "ruta": "./modelos/egoblur-gen2-%s.jit" % funcion,
    } for funcion in ("rostro", "placa")}


def _gate_informe(aprobacion=None, sintetico=False):
    lat = {"p50_ms": 10.0, "p95_ms": 40.0}
    return {
        "apto_tecnico": True,
        "latencias": {"rostro": dict(lat), "placa": dict(lat), "global": dict(lat)},
        "denominador": {"fotos": 2, "rostros_anotados": 3, "placas_anotadas": 3},
        "sintetico": sintetico,
        "aprobacion": {"umbrales_aprobados": False, "aprobado_por": "", "fecha": ""}
        if aprobacion is None else aprobacion,
    }


def _gate_par():
    return {"version": "gen2",
            "hashes": {"rostro": "aa" * 32, "placa": "bb" * 32},
            "rutas": {"rostro": "./modelos/egoblur-gen2-rostro.jit",
                      "placa": "./modelos/egoblur-gen2-placa.jit"}}


class TestGate(unittest.TestCase):
    def _gate(self):
        from neuralmask.egoblur_homologacion import evaluar_gate
        return evaluar_gate

    def test_gate_retorno_contrato(self):
        gate = self._gate()(_gate_manifiesto(), _gate_smoke(), _gate_informe(), None, False)
        self.assertEqual(set(gate.keys()),
                         {"estado", "condiciones", "aprobacion_valida", "latencia_reportada",
                          "activo", "par_activo", "detalle", "umbrales_version"})
        self.assertEqual(len(gate["condiciones"]), 7)
        self.assertTrue(all(isinstance(c, bool) for c in gate["condiciones"]))
        self.assertIsInstance(gate["activo"], bool)
        self.assertTrue(gate["activo"] is True or gate["estado"] != "ACTIVO")
        if gate["par_activo"] is not None:
            self.assertIn("version", gate["par_activo"])
            self.assertIn("hashes", gate["par_activo"])
            self.assertIn("rutas", gate["par_activo"])

    def test_gate_checklist_7_tecnicas(self):
        evaluar_gate = self._gate()
        base = ( _gate_manifiesto(), _gate_smoke(), _gate_informe())
        gate = evaluar_gate(*base, None, False)
        self.assertEqual(gate["condiciones"], [True] * 7)
        self.assertEqual(gate["estado"], "APTO")

    def test_gate_apto_sin_aprobacion(self):
        evaluar_gate = self._gate()
        gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(), _gate_par(), True)
        self.assertEqual(gate["estado"], "APTO")
        self.assertIs(gate["activo"], False)

    def test_gate_activo_con_aprobacion(self):
        evaluar_gate = self._gate()
        ap = {"umbrales_aprobados": True, "aprobado_por": "operador", "fecha": "2026-09-10"}
        gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(ap), None, True)
        self.assertEqual(gate["estado"], "ACTIVO")
        self.assertIs(gate["activo"], True)
        self.assertEqual(set(gate["par_activo"].keys()), {"version", "hashes", "rutas"})
        self.assertEqual(gate["par_activo"]["version"], "gen2")

    def test_gate_rechaza_aprobacion_malformada(self):
        evaluar_gate = self._gate()
        for ap in ({"umbrales_aprobados": True, "aprobado_por": "", "fecha": "2026-09-10"},
                   {"umbrales_aprobados": True, "aprobado_por": "op", "fecha": "no-fecha"},
                   {"umbrales_aprobados": False, "aprobado_por": "op", "fecha": "2026-09-10"}):
            with self.subTest(ap=ap):
                gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(ap), None, True)
                self.assertEqual(gate["estado"], "APTO")
                self.assertIs(gate["activo"], False)
                self.assertIsNone(gate["par_activo"])

    def test_gate_sin_solicitud_apto(self):
        evaluar_gate = self._gate()
        ap = {"umbrales_aprobados": True, "aprobado_por": "operador", "fecha": "2026-09-10"}
        gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(ap), None, False)
        self.assertEqual(gate["estado"], "APTO")
        self.assertIs(gate["activo"], False)

    def test_gate_apto_conserva_par_anterior(self):
        evaluar_gate = self._gate()
        par = _gate_par()
        gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(), par, False)
        self.assertEqual(gate["estado"], "APTO")
        self.assertIs(gate["activo"], False)
        self.assertEqual(gate["par_activo"], par)

    def test_gate_fallo_con_par_anterior(self):
        evaluar_gate = self._gate()
        par = _gate_par()
        smoke = _gate_smoke()
        smoke["rostro"]["bytes_ok"] = False
        gate = evaluar_gate(_gate_manifiesto(), smoke, _gate_informe(), par, True)
        self.assertEqual(gate["estado"], "NO_HOMOLOGADO")
        self.assertIs(gate["activo"], False)
        self.assertEqual(gate["par_activo"], par)

    def test_gate_fallo_sin_par_anterior(self):
        evaluar_gate = self._gate()
        smoke = _gate_smoke()
        smoke["placa"]["smoke_ok"] = False
        gate = evaluar_gate(_gate_manifiesto(), smoke, _gate_informe(), None, False)
        self.assertEqual(gate["estado"], "NO_HOMOLOGADO")
        self.assertIs(gate["activo"], False)
        self.assertIsNone(gate["par_activo"])

    def test_gate_mezcla(self):
        evaluar_gate = self._gate()
        m = _gate_manifiesto()
        m["artefactos"][1]["version"] = "gen1"
        gate = evaluar_gate(m, _gate_smoke(), _gate_informe(), _gate_par(), True)
        self.assertEqual(gate["estado"], "NO_HOMOLOGADO")
        self.assertIs(gate["activo"], False)
        self.assertEqual(gate["par_activo"], _gate_par())

    def test_gate_rechaza_sin_latencia(self):
        evaluar_gate = self._gate()
        informe = _gate_informe()
        informe["latencias"] = {}
        gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), informe, None, False)
        self.assertEqual(gate["estado"], "NO_HOMOLOGADO")
        self.assertFalse(gate["latencia_reportada"])

    def test_gate_acepta_latencia_reportada_sin_umbral(self):
        evaluar_gate = self._gate()
        gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(), None, False)
        self.assertTrue(gate["latencia_reportada"])
        self.assertEqual(gate["estado"], "APTO")

    def test_gate_informe_sintetico_no_habilita(self):
        # Un informe sintetico jamas habilita APTO ni ACTIVO, aunque el
        # resto de las 6 condiciones tecnicas sea True y haya aprobacion
        # valida + solicitud (#5243/#5247).
        evaluar_gate = self._gate()
        ap = {"umbrales_aprobados": True, "aprobado_por": "operador", "fecha": "2026-09-10"}
        for solicitud in (False, True):
            with self.subTest(solicitud=solicitud):
                gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(),
                                    _gate_informe(ap, sintetico=True), _gate_par(), solicitud)
                self.assertIs(gate["condiciones"][5], False)
                self.assertNotEqual(gate["estado"], "APTO")
                self.assertNotEqual(gate["estado"], "ACTIVO")
                self.assertEqual(gate["estado"], "NO_HOMOLOGADO")
                self.assertIs(gate["activo"], False)
                self.assertEqual(gate["par_activo"], _gate_par())

    def test_gate_sintetico_ausente_nulo_u_otro_tipo_falla(self):
        # Solo `sintetico is False` satisface la condicion 6: ausente,
        # null/None, True u otro tipo impiden APTO/ACTIVO (#5247).
        evaluar_gate = self._gate()
        ap = {"umbrales_aprobados": True, "aprobado_por": "operador", "fecha": "2026-09-10"}
        base = _gate_informe(ap, sintetico=False)
        casos = [("ausente", "__AUSENTE__"), ("null", None), ("true", True),
                 ("str", "false"), ("int-0", 0), ("int-1", 1)]
        for nombre, valor in casos:
            with self.subTest(caso=nombre):
                informe = dict(base)
                if valor == "__AUSENTE__":
                    informe.pop("sintetico", None)
                else:
                    informe["sintetico"] = valor
                gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), informe, None, True)
                self.assertIs(gate["condiciones"][5], False, "caso %s" % nombre)
                self.assertEqual(gate["estado"], "NO_HOMOLOGADO")
                self.assertIs(gate["activo"], False)
                self.assertIsNone(gate["par_activo"])

    def test_gate_sin_cloud(self):
        raiz = os.path.join(os.path.dirname(__file__), "..", "src", "neuralmask")
        import re as _re
        patron = _re.compile(r"http://|boto3|anthropic|openai|fallback|https://")
        for nombre in ("egoblur_manifiesto.py", "egoblur_homologacion.py"):
            with open(os.path.join(raiz, nombre), "r", encoding="utf-8") as fh:
                for i, linea in enumerate(fh, 1):
                    if patron.search(linea):
                        self.assertIn("exclusion-documentada", linea,
                                      "%s:%d sin marca de exclusion" % (nombre, i))

    def test_gate_anti_pii(self):
        evaluar_gate = self._gate()
        import json as _json
        gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(), None, False)
        texto = _json.dumps(gate)
        for senal in ("ABC123", "bbox", "base64"):
            self.assertNotIn(senal, texto)

    def test_gate_paridad_origen_dato(self):
        evaluar_gate = self._gate()
        anterior = os.environ.get("ORIGEN_DATO")
        veredictos = []
        try:
            for valor in ("simulado", "real"):
                os.environ["ORIGEN_DATO"] = valor
                gate = evaluar_gate(_gate_manifiesto(), _gate_smoke(), _gate_informe(), None, False)
                veredictos.append(gate["estado"])
        finally:
            if anterior is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = anterior
        self.assertEqual(veredictos[0], veredictos[1])


class TestSmokeGateIntegracion(unittest.TestCase):
    """Un smoke exitoso alimenta evaluar_gate() sin bloquear por campos.

    Usa evaluar_un_artefacto() real (bytes verificados de verdad) con el
    homologador parcheado, agrupa con agrupar_resultados_smoke() y exige
    condiciones 3, 4 y 5 en True: el contrato del script satisface al gate.
    """

    def _scripts_en_path(self):
        ruta = os.path.join(os.path.dirname(__file__), "..", "scripts")
        if ruta not in sys.path:
            sys.path.insert(0, ruta)

    def _manifiesto_con_shas_reales(self, shas: dict, tamanos: dict) -> dict:
        return {
            "version_conjunto": "gen2",
            "artefactos": [{
                "funcion": funcion,
                "version": "gen2",
                "formato": "jit",
                "origen": {"tipo": "oficial", "fuente": "release oficial",
                           "evidencia": "acta", "verificada": True},
                "aprobacion_excepcional": {"aprobada": False, "aprobada_por": "",
                                           "fecha": "", "evidencia": None},
                "url_directa": "file:///tmp/%s.jit" % funcion,
                "tamano_bytes": tamanos[funcion],
                "sha256": shas[funcion],
                "licencia": {"spdx": "Apache-2.0", "evidencia_url": "LICENSE",
                             "verificada": True},
                "runtime": {"nombre": "egoblur-jit"},
            } for funcion in ("rostro", "placa")],
        }

    def test_smoke_exitoso_no_bloquea_gate_por_campos(self):
        self._scripts_en_path()
        import hashlib
        import tempfile
        import smoke_egoblur
        from neuralmask.egoblur_homologacion import evaluar_gate

        with tempfile.TemporaryDirectory() as tmp:
            shas, tamanos = {}, {}
            for funcion in ("rostro", "placa"):
                contenido = b"fake-jit-%s-valido" % funcion.encode()
                with open(os.path.join(tmp, "egoblur-gen2-%s.jit" % funcion), "wb") as fh:
                    fh.write(contenido)
                shas[funcion] = hashlib.sha256(contenido).hexdigest()
                tamanos[funcion] = len(contenido)
            manifiesto = self._manifiesto_con_shas_reales(shas, tamanos)

            def _fake_homologar(funcion, config=None):
                return {"funcion": funcion, "estado": "homologado",
                        "codigo": "ok",
                        "runtime": {"nombre": "egoblur-jit"},
                        "preparacion": {}, "version": "gen2",
                        "sha16": shas[funcion][:16] + "…", "dur_ms": 1.0}

            real = smoke_egoblur.homologar_artefacto
            real_rt = (smoke_egoblur.resolver_runtime, smoke_egoblur.verificar_runtime)
            smoke_egoblur.resolver_runtime = lambda: {"dir": tmp, "python_bin": "x",
                                                      "infer_py": "x", "check_py": "x"}
            smoke_egoblur.verificar_runtime = lambda runtime, timeout_ms=15000: {
                "python": "3.12.0", "egoblur": "2.0.1",
                "torch": "2.9.1", "torchvision": "0.24.1"}
            smoke_egoblur.homologar_artefacto = _fake_homologar
            try:
                salidas = [smoke_egoblur.evaluar_un_artefacto(f, manifiesto, tmp, 15000)
                           for f in ("rostro", "placa")]
            finally:
                smoke_egoblur.homologar_artefacto = real
                (smoke_egoblur.resolver_runtime,
                 smoke_egoblur.verificar_runtime) = real_rt

            for salida in salidas:
                self.assertEqual(salida["estado"], "homologado")
                for campo in ("bytes_ok", "salida_valida", "smoke_ok",
                              "homologado", "ruta"):
                    self.assertIn(campo, salida)
                self.assertTrue(salida["bytes_ok"])
                self.assertTrue(salida["salida_valida"])
                self.assertTrue(salida["smoke_ok"])
                self.assertTrue(salida["homologado"])

            gate = evaluar_gate(manifiesto,
                                agrupar_resultados_smoke(salidas),
                                _gate_informe(), None, False)
            self.assertEqual(gate["condiciones"][2], True)
            self.assertEqual(gate["condiciones"][3], True)
            self.assertEqual(gate["condiciones"][4], True)
            self.assertEqual(gate["condiciones"], [True] * 7)
            self.assertEqual(gate["estado"], "APTO")

    def test_agrupar_ignora_basura_fail_closed(self):
        agrupados = agrupar_resultados_smoke(
            [None, "texto", {"artefacto": "vehiculo", "bytes_ok": True}])
        self.assertEqual(agrupados["rostro"], {})
        self.assertEqual(agrupados["placa"], {})


class TestHigieneGit(unittest.TestCase):
    """Anotaciones e informes reales fuera de git; plantillas versionables."""

    def _raiz_repo(self):
        ruta = os.path.abspath(os.path.dirname(__file__))
        for _ in range(8):
            if os.path.isfile(os.path.join(ruta, ".gitignore")):
                return ruta
            padre = os.path.dirname(ruta)
            if padre == ruta:
                break
            ruta = padre
        self.skipTest("sin .gitignore localizable")

    def test_gitignore_cubre_anotaciones_y_salidas_reales(self):
        raiz = self._raiz_repo()
        with open(os.path.join(raiz, ".gitignore"), "r", encoding="utf-8") as fh:
            texto = fh.read()
        self.assertIn("anotaciones.json", texto)
        self.assertIn("salida/", texto)
        self.assertIn("informe.json", texto)
        self.assertIn("deteccion-pwa-gen2.md", texto)

    def test_check_ignore_nombres_reales_del_script(self):
        import subprocess
        raiz = self._raiz_repo()
        if subprocess.run(["git", "--version"], capture_output=True).returncode != 0:
            self.skipTest("sin git disponible")
        ignorados = (
            "evaluacion/egoblur-pwa/anotaciones.json",
            "evaluacion/egoblur-pwa/salida/informe.json",
            "evaluacion/egoblur-pwa/salida/deteccion-pwa-gen2.md",
            "modelos/egoblur-gen2-rostro.jit",
            "modelos/descarga.tmp",
        )
        for ruta in ignorados:
            with self.subTest(ruta=ruta):
                proc = subprocess.run(["git", "check-ignore", "-q", ruta],
                                      cwd=raiz)
                self.assertEqual(proc.returncode, 0, "%s debe estar ignorado" % ruta)
        versionables = (
            "modelos/MANIFIESTO.json",
            "docs/evaluacion/deteccion-pwa-gen2.md",
        )
        for ruta in versionables:
            with self.subTest(ruta=ruta):
                proc = subprocess.run(["git", "check-ignore", "-q", ruta],
                                      cwd=raiz)
                self.assertNotEqual(proc.returncode, 0, "%s debe ser versionable" % ruta)


if __name__ == "__main__":
    unittest.main()
