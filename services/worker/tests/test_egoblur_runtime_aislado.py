"""Tests del runtime aislado EgoBlur Gen2 (T6 del plan).

unittest puro; sys.path.insert(src). Reales (JIT + runtime + manifiesto
operativo + sonda no-sensible) con skip elegante si faltan; negativos
fail-closed sin pesos; sin red; sin PII; sin commitear local ni pesos.

Resolucion de activos reales SOLO por entorno (jamas rutas personales en
el diff): MODELOS_DIR, NEURALMASK_EGOBLUR_MANIFIESTO y EGOBLUR_RUNTIME_DIR.
"""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from neuralmask import egoblur_frontera_aislada as frontera  # noqa: E402
from neuralmask.egoblur_homologacion import (  # noqa: E402
    _sonda_bmp_no_sensible,
    evaluar_gate,
    homologar_artefacto,
    validar_salida,
)
from neuralmask.redaccion import NeuralMaskError  # noqa: E402


def _activos_reales():
    """(modelos_dir, manifiesto, runtime_dir) o None si falta alguno."""
    modelos_dir = os.environ.get("MODELOS_DIR", "./modelos")
    manifiesto = os.environ.get("NEURALMASK_EGOBLUR_MANIFIESTO",
                                os.path.join(modelos_dir, "MANIFIESTO.local.json"))
    runtime_dir = os.environ.get("EGOBLUR_RUNTIME_DIR", "")
    for ruta in (os.path.join(modelos_dir, "egoblur-gen2-rostro.jit"),
                 os.path.join(modelos_dir, "egoblur-gen2-placa.jit"),
                 manifiesto):
        if not os.path.isfile(ruta):
            return None
    if not runtime_dir or not os.path.isfile(os.path.join(runtime_dir, "infer.py")):
        return None
    python_bin = os.environ.get("EGOBLUR_RUNTIME_PYTHON",
                                os.path.join(runtime_dir, ".venv", "bin", "python"))
    if not (os.path.isfile(python_bin) and os.access(python_bin, os.X_OK)):
        return None
    return modelos_dir, manifiesto, runtime_dir


def _manifiesto_tmp(sha_r, tam_r, sha_p, tam_p, version_r="gen2", version_p="gen2",
                    version_conjunto="gen2"):
    def _art(funcion, version, sha, tam):
        return {
            "funcion": funcion, "version": version, "formato": "jit",
            "origen": {"tipo": "oficial", "fuente": "harness",
                       "evidencia": "acta sintetica", "verificada": True},
            "url_directa": "file:///tmp/%s.jit" % funcion,
            "tamano_bytes": tam, "sha256": sha,
            "licencia": {"spdx": "Apache-2.0", "evidencia_url": "LICENSE",
                         "verificada": True},
            "runtime": {"nombre": "egoblur-jit"},
        }

    return {"version_conjunto": version_conjunto,
            "artefactos": [_art("rostro", version_r, sha_r, tam_r),
                           _art("placa", version_p, sha_p, tam_p)]}


class TestSondaNoSensible(unittest.TestCase):
    def test_sonda_bmp_decodificable_y_determinista(self):
        sonda = _sonda_bmp_no_sensible()
        self.assertEqual(sonda[:2], b"BM")
        self.assertEqual(_sonda_bmp_no_sensible(), sonda)
        self.assertGreater(len(sonda), 1000)


class TestFronteraSinRuntime(unittest.TestCase):
    def test_resolver_sin_env(self):
        anterior = os.environ.pop("EGOBLUR_RUNTIME_DIR", None)
        anterior_py = os.environ.pop("EGOBLUR_RUNTIME_PYTHON", None)
        try:
            with self.assertRaises(NeuralMaskError) as ctx:
                frontera.resolver_runtime()
            self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
            self.assertTrue(ctx.exception.reintentable)
        finally:
            if anterior is not None:
                os.environ["EGOBLUR_RUNTIME_DIR"] = anterior
            if anterior_py is not None:
                os.environ["EGOBLUR_RUNTIME_PYTHON"] = anterior_py

    def test_runtime_caido_rapido(self):
        with tempfile.TemporaryDirectory() as tmp:
            anterior = os.environ.get("EGOBLUR_RUNTIME_DIR")
            os.environ["EGOBLUR_RUNTIME_DIR"] = tmp
            try:
                with self.assertRaises(NeuralMaskError) as ctx:
                    frontera.resolver_runtime()
                self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
            finally:
                if anterior is None:
                    os.environ.pop("EGOBLUR_RUNTIME_DIR", None)
                else:
                    os.environ["EGOBLUR_RUNTIME_DIR"] = anterior

    def test_verificar_con_binario_inexistente(self):
        with self.assertRaises(NeuralMaskError) as ctx:
            frontera.verificar_runtime(
                {"dir": "/tmp/no-existe", "python_bin": "/tmp/no-existe/python",
                 "infer_py": "x", "check_py": "/tmp/no-existe/check.py"},
                timeout_ms=5000)
        self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")

    def test_interprete_por_defecto_segun_plataforma(self):
        self.assertEqual(frontera.interprete_por_defecto("rt", "nt"),
                         os.path.join("rt", ".venv", "Scripts", "python.exe"))
        self.assertEqual(frontera.interprete_por_defecto("rt", "posix"),
                         os.path.join("rt", ".venv", "bin", "python"))

    def test_interprete_explicito_fuera_del_runtime(self):
        with tempfile.TemporaryDirectory() as tmp:
            for nombre in ("infer.py", "check.py"):
                with open(os.path.join(tmp, nombre), "w", encoding="utf-8") as fh:
                    fh.write("# entrypoint sintetico\n")
            anterior = dict(os.environ)
            os.environ["EGOBLUR_RUNTIME_DIR"] = tmp
            os.environ["EGOBLUR_RUNTIME_PYTHON"] = sys.executable
            try:
                runtime = frontera.resolver_runtime()
            finally:
                os.environ.clear()
                os.environ.update(anterior)
        self.assertEqual(runtime["python_bin"], sys.executable)
        self.assertEqual(runtime["check_py"], os.path.join(tmp, "check.py"))

    def test_homologar_sin_runtime_retorna_no_homologado(self):
        anterior = dict(os.environ)
        os.environ.pop("EGOBLUR_RUNTIME_DIR", None)
        os.environ.pop("EGOBLUR_RUNTIME_PYTHON", None)
        try:
            resultado = homologar_artefacto("rostro")
        finally:
            os.environ.clear()
            os.environ.update(anterior)
        self.assertEqual(resultado["estado"], "no_homologado")
        self.assertEqual(resultado["codigo"], "MODELO_NO_DISPONIBLE")


_INFORME_CHECK_OK = {"ok": True, "python": "3.12.14", "egoblur": "2.0.1",
                     "torch": "2.9.1", "torchvision": "0.24.1"}


class TestVersionPublicaPEP440(unittest.TestCase):
    """`==` de PEP 440: la etiqueta local (`2.9.1+cpu` en Windows) no cambia la version."""

    def _verificar_con(self, **cambios):
        informe = dict(_INFORME_CHECK_OK, **cambios)

        class _Proc:
            returncode = 0
            stdout = json.dumps(informe) + "\n"
            stderr = ""

        real = subprocess.run
        subprocess.run = lambda *a, **k: _Proc()
        try:
            return frontera.verificar_runtime({"python_bin": "x", "check_py": "x"},
                                              timeout_ms=5000)
        finally:
            subprocess.run = real

    def test_frontera_acepta_etiqueta_local_y_la_informa(self):
        for torch_v in ("2.9.1", "2.9.1+cpu", "2.9.1+cu128"):
            with self.subTest(torch=torch_v):
                self.assertEqual(self._verificar_con(torch=torch_v)["torch"], torch_v)

    def test_frontera_rechaza_otra_version_publica(self):
        for cambios in ({"torch": "2.9.10"}, {"torch": "2.9.1rc1"}, {"torch": "2.9.2+cpu"},
                        {"torch": None}, {"torchvision": "0.24.2+cpu"},
                        {"python": "3.13.1"}):
            with self.subTest(**{k: str(v) for k, v in cambios.items()}):
                with self.assertRaises(NeuralMaskError) as ctx:
                    self._verificar_con(**cambios)
                self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
                self.assertTrue(ctx.exception.reintentable)

    def test_check_py_compara_version_publica(self):
        import importlib.util
        import io
        from contextlib import redirect_stdout

        ruta = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur", "check.py")
        spec = importlib.util.spec_from_file_location("egoblur_check_aislado", ruta)
        check = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(check)
        for torch_v, salida in (("2.9.1+cpu", 0), ("2.9.1", 0), ("2.9.2+cpu", 3), ("2.9.10", 3)):
            with self.subTest(torch=torch_v):
                check._versiones = lambda t=torch_v: {"python": "3.12.14", "egoblur": "2.0.1",
                                                      "torch": t, "torchvision": "0.24.1"}
                buffer = io.StringIO()
                with redirect_stdout(buffer):
                    self.assertEqual(check.main(), salida)
                informe = json.loads(buffer.getvalue().strip())
                self.assertIs(informe["ok"], salida == 0)
                if salida == 0:
                    self.assertEqual(informe["torch"], torch_v)
                else:
                    self.assertEqual(informe["discrepancias"], ["torch"])


class TestVerificarArtefactos(unittest.TestCase):
    def _par(self, contenido_r=b"jit-rostro", contenido_p=b"jit-placa",
             version_r="gen2", version_p="gen2"):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        ruta_r = os.path.join(tmp.name, "r.jit")
        ruta_p = os.path.join(tmp.name, "p.jit")
        with open(ruta_r, "wb") as fh:
            fh.write(contenido_r)
        with open(ruta_p, "wb") as fh:
            fh.write(contenido_p)
        man = _manifiesto_tmp(hashlib.sha256(contenido_r).hexdigest(), len(contenido_r),
                              hashlib.sha256(contenido_p).hexdigest(), len(contenido_p),
                              version_r, version_p)
        ruta_m = os.path.join(tmp.name, "m.json")
        with open(ruta_m, "w", encoding="utf-8") as fh:
            json.dump(man, fh)
        return ruta_r, ruta_p, ruta_m

    def test_par_ok(self):
        ruta_r, ruta_p, ruta_m = self._par()
        info = frontera.verificar_artefactos(ruta_r, ruta_p, ruta_m)
        self.assertEqual(info["version"], "gen2")

    def test_ausente(self):
        with self.assertRaises(NeuralMaskError) as ctx:
            frontera.verificar_artefactos("/tmp/no-r.jit", "/tmp/no-p.jit", "/tmp/no-m.json")
        self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
        self.assertTrue(ctx.exception.reintentable)

    def test_alterado(self):
        ruta_r, ruta_p, ruta_m = self._par()
        with open(ruta_r, "r+b") as fh:
            fh.seek(0)
            fh.write(b"X")
        with self.assertRaises(NeuralMaskError) as ctx:
            frontera.verificar_artefactos(ruta_r, ruta_p, ruta_m)
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        self.assertFalse(ctx.exception.reintentable)

    def test_mezcla_versiones(self):
        ruta_r, ruta_p, ruta_m = self._par(version_p="gen1")
        with self.assertRaises(NeuralMaskError) as ctx:
            frontera.verificar_artefactos(ruta_r, ruta_p, ruta_m)
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        self.assertFalse(ctx.exception.reintentable)


class TestValidacionFrontera(unittest.TestCase):
    def test_item_valido(self):
        out = frontera._validar_deteccion_aislada(
            {"clase": "rostro", "bbox_0_1": [0.1, 0.1, 0.2, 0.2], "confianza": 0.9},
            "gen2")
        self.assertEqual(out["modelo_clave"], "redaccion-egoblur-gen2")
        self.assertEqual(out["modelo_version"], "gen2")

    def test_rechazos(self):
        malos = [
            ("a", "b"), {"clase": "rostro"}, b"binario", None, "texto", 42,
            {"clase": "vehiculo", "bbox_0_1": [0.1, 0.1, 0.2, 0.2], "confianza": 0.9},
            {"clase": "rostro", "bbox_0_1": [0.1, 0.1, 0.2, 0.2], "confianza": 0.9,
             "texto_placa": "ABC123"},
            {"clase": "placa", "bbox_0_1": [0.1, 0.1, 0.2, 0.2], "confianza": 0.5,
             "texto": "ABC123"},
            {"clase": "rostro", "bbox_0_1": [0.1, 0.1, 0.2, 0.2], "confianza": 0.5,
             "vehiculo_id": "v1"},
            {"clase": "rostro", "bbox_0_1": [0.1, 0.1, 0, 0.2], "confianza": 0.9},
            {"clase": "rostro", "bbox_0_1": [0.1, 0.1, 0.2, 0.2],
             "confianza": float("nan")},
            {"clase": "rostro", "bbox_0_1": [0.1, 0.1, 0.2, 0.2], "confianza": 1.5},
        ]
        for malo in malos:
            with self.subTest(malo=repr(malo)[:40]):
                with self.assertRaises(NeuralMaskError) as ctx:
                    frontera._validar_deteccion_aislada(malo, "gen2")
                self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
                self.assertFalse(ctx.exception.reintentable)


class TestInferirParMapeo(unittest.TestCase):
    """Cableado parse/validacion de inferir_par con subprocess simulado."""

    def _parchear(self, stdout, returncode=0):
        reales = (frontera.resolver_runtime, frontera.verificar_runtime,
                  frontera.verificar_artefactos, subprocess.run)

        class _Proc:
            def __init__(self):
                self.returncode = returncode
                self.stdout = stdout
                self.stderr = ""

        frontera.resolver_runtime = lambda: {"dir": "x", "python_bin": "x",
                                             "infer_py": "x", "check_py": "x"}
        frontera.verificar_runtime = lambda runtime, timeout_ms=15000: {
            "python": "3.12.0", "torch": "2.9.1",
            "torchvision": "0.24.1", "egoblur": "2.0.1"}
        frontera.verificar_artefactos = lambda r, p, m: {"version": "gen2"}
        subprocess.run = lambda *a, **k: _Proc()
        return reales

    def _restaurar(self, reales):
        (frontera.resolver_runtime, frontera.verificar_runtime,
         frontera.verificar_artefactos, subprocess.run) = reales

    def test_salida_valida(self):
        respuesta = json.dumps({
            "ok": True,
            "detecciones": [
                {"clase": "rostro", "bbox_0_1": [0.1, 0.1, 0.2, 0.2],
                 "confianza": 0.9},
                {"clase": "placa", "bbox_0_1": [0.5, 0.5, 0.2, 0.1],
                 "confianza": 0.8}],
            "runtime": {}})
        reales = self._parchear(respuesta + "\n")
        try:
            out = frontera.inferir_par(b"imagen", rostro_jit="r", placa_jit="p",
                                       manifiesto="m", timeout_ms=15000)
        finally:
            self._restaurar(reales)
        self.assertEqual(len(out), 2)
        self.assertTrue(validar_salida([d for d in out if d["clase"] == "rostro"],
                                       "rostro"))

    def test_salida_malformada(self):
        for stdout in ("no-json\n",
                       json.dumps({"ok": False, "codigo": "X"}) + "\n",
                       json.dumps({"ok": True, "detecciones": {"a": 1}}) + "\n",
                       json.dumps({"ok": True, "detecciones": [
                           {"clase": "vehiculo", "bbox_0_1": [0.1, 0.1, 0.2, 0.2],
                            "confianza": 0.9}]}) + "\n"):
            with self.subTest(stdout=stdout[:30]):
                reales = self._parchear(stdout)
                try:
                    with self.assertRaises(NeuralMaskError) as ctx:
                        frontera.inferir_par(b"imagen", rostro_jit="r", placa_jit="p",
                                             manifiesto="m", timeout_ms=15000)
                finally:
                    self._restaurar(reales)
                self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")

    def test_timeout_y_caida(self):
        reales = (frontera.resolver_runtime, frontera.verificar_runtime,
                  frontera.verificar_artefactos, subprocess.run)
        frontera.resolver_runtime = lambda: {"dir": "x", "python_bin": "x",
                                             "infer_py": "x", "check_py": "x"}
        frontera.verificar_runtime = lambda runtime, timeout_ms=15000: {}
        frontera.verificar_artefactos = lambda r, p, m: {"version": "gen2"}
        try:
            subprocess.run = lambda *a, **k: (_ for _ in ()).throw(
                subprocess.TimeoutExpired(cmd="x", timeout=1))
            with self.assertRaises(NeuralMaskError) as ctx:
                frontera.inferir_par(b"imagen", rostro_jit="r", placa_jit="p",
                                     manifiesto="m", timeout_ms=1000)
            self.assertEqual(ctx.exception.codigo, "TIMEOUT")
            self.assertTrue(ctx.exception.reintentable)

            class _Caido:
                returncode = 3
                stdout = ""
                stderr = ""

            subprocess.run = lambda *a, **k: _Caido()
            with self.assertRaises(NeuralMaskError) as ctx:
                frontera.inferir_par(b"imagen", rostro_jit="r", placa_jit="p",
                                     manifiesto="m", timeout_ms=15000)
                self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
        finally:
            (frontera.resolver_runtime, frontera.verificar_runtime,
             frontera.verificar_artefactos, subprocess.run) = reales


class TestParseoSalidaOficial(unittest.TestCase):
    def test_deteccion_no_vacia_xyxy_y_score_separado(self):
        """La salida oficial usa cajas XYXY y scores en campos separados."""
        import importlib.util

        ruta = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur", "infer.py")
        spec = importlib.util.spec_from_file_location("egoblur_infer_test", ruta)
        modulo = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(modulo)

        salida = modulo._adaptar_salida_oficial(
            [[120.0, 240.0, 600.0, 840.0]], [0.91], "rostro", 1200, 1200
        )
        self.assertEqual(len(salida), 1)
        self.assertEqual(salida[0]["clase"], "rostro")
        self.assertEqual(salida[0]["bbox_0_1"], [0.1, 0.2, 0.4, 0.5])
        self.assertAlmostEqual(salida[0]["confianza"], 0.91)


class TestRedEnProcesoHijo(unittest.TestCase):
    def test_intento_de_red_del_hijo_es_bloqueado(self):
        ruta = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur", "infer.py")
        entorno = dict(os.environ, NEURALMASK_EGOBLUR_TEST_RED="1")
        proceso = subprocess.run(
            [sys.executable, ruta],
            input=json.dumps({"imagen_b64": "AA==", "rostro_jit": "r", "placa_jit": "p"}) + "\n",
            capture_output=True, text=True, env=entorno, timeout=5,
        )
        self.assertEqual(proceso.returncode, 3)
        respuesta = json.loads(proceso.stdout.strip())
        self.assertEqual(respuesta["codigo"], "SALIDA_INVALIDA")


def _imagen_real(ancho, alto):
    """PNG real (la detección decodifica con Pillow, que el workspace instala)."""
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (ancho, alto)).save(buffer, format="PNG")
    return buffer.getvalue()


class TestDeteccionViaFrontera(unittest.TestCase):
    def test_runtime_caido_modelo_no_disponible_rapido(self):
        import time

        import neuralmask.deteccion as det

        anterior = dict(os.environ)
        rutas = []
        try:
            for _ in range(2):
                with tempfile.NamedTemporaryFile(delete=False) as tmp:
                    tmp.write(b"peso-sintetico")
                    rutas.append(tmp.name)
            man = _manifiesto_tmp("ab" * 32, 15, "cd" * 32, 15)
            with tempfile.NamedTemporaryFile("w", suffix=".json",
                                             delete=False) as tmp:
                json.dump(man, tmp)
                ruta_manifiesto = tmp.name
            rutas.append(ruta_manifiesto)
            os.environ["NEURALMASK_EGOBLUR_ROSTRO_JIT"] = rutas[0]
            os.environ["NEURALMASK_EGOBLUR_PLACA_JIT"] = rutas[1]
            os.environ["NEURALMASK_EGOBLUR_MANIFIESTO"] = ruta_manifiesto
            os.environ.pop("EGOBLUR_RUNTIME_DIR", None)
            os.environ.pop("EGOBLUR_RUNTIME_PYTHON", None)
            fixture = _imagen_real(16, 12)
            inicio = time.perf_counter()
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det.detectar(fixture, ref_ejecucion="ref-frontera-caida")
            dur = time.perf_counter() - inicio
            self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
            self.assertLess(dur, 17.0)
        finally:
            os.environ.clear()
            os.environ.update(anterior)
            for ruta in rutas:
                try:
                    os.unlink(ruta)
                except OSError:
                    pass

    def test_texto_placa_simulado_rechazado(self):
        import neuralmask.deteccion as det

        real = det._ejecutar_modelos
        # Simula una frontera que deja pasar texto: el validador la cierra.
        det._ejecutar_modelos = lambda a, h, r, c, ref: det._interpretar_salida(
            [{"clase": "placa", "bbox": [0.1, 0.1, 0.2, 0.2],
              "confianza": 0.9, "texto_placa": "ABC123"}], ref)
        anterior = dict(os.environ)
        rutas = []
        try:
            for _ in range(2):
                with tempfile.NamedTemporaryFile(delete=False) as tmp:
                    tmp.write(b"peso-sintetico")
                    rutas.append(tmp.name)
            man = _manifiesto_tmp("ab" * 32, 15, "cd" * 32, 15)
            with tempfile.NamedTemporaryFile("w", suffix=".json",
                                             delete=False) as tmp:
                json.dump(man, tmp)
                ruta_manifiesto = tmp.name
            rutas.append(ruta_manifiesto)
            os.environ["NEURALMASK_EGOBLUR_ROSTRO_JIT"] = rutas[0]
            os.environ["NEURALMASK_EGOBLUR_PLACA_JIT"] = rutas[1]
            os.environ["NEURALMASK_EGOBLUR_MANIFIESTO"] = ruta_manifiesto
            fixture = _imagen_real(16, 12)
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det.detectar(fixture, ref_ejecucion="ref-texto")
            self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
            self.assertFalse(ctx.exception.reintentable)
        finally:
            det._ejecutar_modelos = real
            os.environ.clear()
            os.environ.update(anterior)
            for ruta in rutas:
                try:
                    os.unlink(ruta)
                except OSError:
                    pass


class TestSinRedEstatico(unittest.TestCase):
    def test_frontera_e_infer_sin_red(self):
        import re

        patron = re.compile(r"import socket|import urllib|urlopen|requests|boto3")
        for nombre in ("egoblur_frontera_aislada.py",):
            ruta = os.path.join(os.path.dirname(__file__), "..", "src",
                                "neuralmask", nombre)
            with open(ruta, encoding="utf-8") as fh:
                for i, linea in enumerate(fh, 1):
                    self.assertIsNone(patron.search(linea), "%s:%d" % (nombre, i))
        ruta = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur",
                            "infer.py")
        patron_hijo = re.compile(r"requests|boto3")
        with open(ruta, encoding="utf-8") as fh:
            for i, linea in enumerate(fh, 1):
                self.assertIsNone(patron_hijo.search(linea), "infer.py:%d" % i)


class TestManifiestoDual(unittest.TestCase):
    def test_canonico_no_habilita_gate(self):
        ruta = os.path.normpath(os.path.join(
            os.path.dirname(__file__), "..", "..", "..", "modelos", "MANIFIESTO.json"))
        if not os.path.exists(ruta):
            self.skipTest("sin MANIFIESTO.json en el arbol")
        from neuralmask.egoblur_manifiesto import cargar_manifiesto, validar_manifiesto

        man = cargar_manifiesto(ruta)
        apto, _fallos = validar_manifiesto(man)
        self.assertFalse(apto)
        gate = evaluar_gate(man, {"rostro": {}, "placa": {}},
                            {"apto_tecnico": False}, None, False)
        self.assertEqual(gate["estado"], "NO_HOMOLOGADO")

    def test_operativo_requiere_activos_reales(self):
        activos = _activos_reales()
        if activos is None:
            self.skipTest("sin par real + runtime aislado (solo entorno operativo)")
        modelos_dir, manifiesto, _runtime = activos
        for funcion in ("rostro", "placa"):
            with self.subTest(funcion=funcion):
                resultado = homologar_artefacto(
                    funcion,
                    {"rostro_jit": os.path.join(modelos_dir, "egoblur-gen2-rostro.jit"),
                     "placa_jit": os.path.join(modelos_dir, "egoblur-gen2-placa.jit"),
                     "version": "gen2", "manifiesto": manifiesto,
                     "timeout_ms": 15000, "backend": "egoblur-jit"})
                self.assertEqual(resultado["estado"], "homologado")
                self.assertEqual(resultado["codigo"], "ok")


class TestReproducibilidad(unittest.TestCase):
    def test_mismo_veredicto_con_dir_copiado(self):
        activos = _activos_reales()
        if activos is None:
            self.skipTest("sin par real + runtime aislado (solo entorno operativo)")
        import shutil

        modelos_dir, manifiesto, _runtime = activos
        with tempfile.TemporaryDirectory() as tmp:
            for nombre in ("egoblur-gen2-rostro.jit", "egoblur-gen2-placa.jit"):
                os.symlink(os.path.join(modelos_dir, nombre),
                           os.path.join(tmp, nombre))
            manifiesto_copia = os.path.join(tmp, "MANIFIESTO.local.json")
            shutil.copy(manifiesto, manifiesto_copia)
            base = {"version": "gen2", "timeout_ms": 15000, "backend": "egoblur-jit"}
            for funcion in ("rostro", "placa"):
                cfg_a = dict(base, rostro_jit=os.path.join(
                    modelos_dir, "egoblur-gen2-rostro.jit"),
                    placa_jit=os.path.join(modelos_dir, "egoblur-gen2-placa.jit"),
                    manifiesto=manifiesto)
                cfg_b = dict(base, rostro_jit=os.path.join(tmp, "egoblur-gen2-rostro.jit"),
                             placa_jit=os.path.join(tmp, "egoblur-gen2-placa.jit"),
                             manifiesto=manifiesto_copia)
                res_a = homologar_artefacto(funcion, cfg_a)
                res_b = homologar_artefacto(funcion, cfg_b)
                self.assertEqual(res_a["estado"], res_b["estado"])
                self.assertEqual(res_a["codigo"], res_b["codigo"])


class TestHigieneLockAislado(unittest.TestCase):
    def test_pins_y_hashes_propios(self):
        base = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur")
        with open(os.path.join(base, "pyproject.toml"), encoding="utf-8") as fh:
            texto = fh.read()
        for pin in ("egoblur==2.0.1", "torch==2.9.1", "torchvision==0.24.1",
                    ">=3.12,<3.13"):
            self.assertIn(pin, texto)
        with open(os.path.join(base, "requirements.lock"), encoding="utf-8") as fh:
            lock = fh.read()
        for pin in ("egoblur==2.0.1", "torch==2.9.1", "torchvision==0.24.1"):
            self.assertIn(pin, lock)
        self.assertIn("--hash=sha256:", lock)

    def test_lock_linux_cpu_mismas_versiones_sin_cuda(self):
        # En Linux x86_64 la rueda de torch de PyPI declara los paquetes nvidia-* de CUDA, que
        # requirements.lock no fija: `--require-hashes` la rechaza. El lock CPU fija las mismas
        # versiones con la etiqueta local +cpu (PEP 440; check.py la descarta) y sin CUDA.
        base = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur")
        with open(os.path.join(base, "requirements.linux-cpu.lock"), encoding="utf-8") as fh:
            lock = fh.read()
        for pin in ("egoblur==2.0.1", "torch==2.9.1+cpu", "torchvision==0.24.1+cpu"):
            self.assertIn(pin, lock)
        self.assertIn("--torch-backend cpu", lock)
        self.assertIn("--hash=sha256:", lock)
        self.assertNotRegex(lock, r"(?m)^(nvidia-|triton==)")

    def test_bootstrap_usa_el_lock_cpu_en_linux(self):
        base = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur")
        with open(os.path.join(base, "bootstrap.sh"), encoding="utf-8") as fh:
            script = fh.read()
        self.assertIn("requirements.linux-cpu.lock", script)
        self.assertIn("--torch-backend cpu", script)
        self.assertIn("--require-hashes", script)

    def test_workspace_intacto(self):
        with open(os.path.join(os.path.dirname(__file__), "..", "pyproject.toml"),
                  encoding="utf-8") as fh:
            texto = fh.read()
        self.assertIn(">=3.13", texto)
        self.assertIn("torch==2.8.0", texto)
        self.assertNotIn("2.9.1", texto)


if __name__ == "__main__":
    unittest.main()
