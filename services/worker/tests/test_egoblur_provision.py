"""Tests EgoBlur provision T1: manifiesto fail-closed (stdlib + PIL opcional).

Corre con `pytest` o `python3 -m unittest`. Sinteticos + fixture crudo;
fotos reales nunca en repo. Sin red, sin PII.
"""

import copy
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from neuralmask.egoblur_manifiesto import (  # noqa: E402
    cargar_manifiesto,
    validar_manifiesto,
    verificar_bytes,
)


def manifiesto_sintetico_valido():
    sha = "ab" * 32
    base = {
        "version_conjunto": "gen2",
        "artefactos": [],
    }
    for funcion in ("rostro", "placa"):
        base["artefactos"].append({
            "funcion": funcion,
            "version": "gen2",
            "formato": "jit",
            "origen": {
                "tipo": "oficial",
                "fuente": "release oficial atestado por operador",
                "evidencia": "acta de procedencia del operador",
                "verificada": True,
            },
            "aprobacion_excepcional": {
                "aprobada": False, "aprobada_por": "", "fecha": "", "evidencia": None,
            },
            "url_directa": "file:///tmp/%s.jit" % funcion,
            "tamano_bytes": 16,
            "sha256": sha,
            "licencia": {
                "spdx": "Apache-2.0",
                "evidencia_url": "LICENSE del release",
                "verificada": True,
            },
            "runtime": {"nombre": "egoblur-jit"},
        })
    return base


class TestManifiesto(unittest.TestCase):
    def test_valido_sintetico_apto(self):
        apto, fallos = validar_manifiesto(manifiesto_sintetico_valido())
        self.assertTrue(apto)
        self.assertEqual(fallos, [])

    def test_manifiesto_real_inicial_no_apto(self):
        raiz = os.path.join(os.path.dirname(__file__), "..", "..", "..")
        ruta = os.path.normpath(os.path.join(raiz, "modelos", "MANIFIESTO.json"))
        if not os.path.exists(ruta):
            self.skipTest("sin MANIFIESTO.json en el arbol")
        with open(ruta, "r", encoding="utf-8") as fh:
            datos = json.load(fh)
        apto, fallos = validar_manifiesto(datos)
        self.assertFalse(apto)
        campos = {f["campo"] for f in fallos}
        for esperado in ("origen.fuente", "url_directa", "sha256", "tamano_bytes"):
            self.assertIn(esperado, campos)

    def test_cada_pendiente_no_apto(self):
        for campo in ("origen.fuente", "url_directa", "sha256", "tamano_bytes", "licencia.verificada"):
            with self.subTest(campo=campo):
                m = manifiesto_sintetico_valido()
                art = m["artefactos"][0]
                if campo == "origen.fuente":
                    art["origen"]["fuente"] = None
                elif campo == "url_directa":
                    art["url_directa"] = None
                elif campo == "sha256":
                    art["sha256"] = None
                elif campo == "tamano_bytes":
                    art["tamano_bytes"] = None
                elif campo == "licencia.verificada":
                    art["licencia"]["verificada"] = False
                apto, fallos = validar_manifiesto(m)
                self.assertFalse(apto)
                self.assertTrue(any(f["codigo"] == "MODELO_NO_DISPONIBLE" for f in fallos))

    def test_mezcla_versiones_rechaza_par(self):
        m = manifiesto_sintetico_valido()
        m["artefactos"][1]["version"] = "gen1"
        apto, fallos = validar_manifiesto(m)
        self.assertFalse(apto)
        self.assertTrue(any(f["codigo"] == "SALIDA_INVALIDA" for f in fallos))

    def test_excepcional_sin_aprobacion_no_apto(self):
        m = manifiesto_sintetico_valido()
        m["artefactos"][0]["origen"]["tipo"] = "excepcional"
        apto, _ = validar_manifiesto(m)
        self.assertFalse(apto)

    def test_excepcional_con_aprobacion_apto(self):
        m = manifiesto_sintetico_valido()
        m["artefactos"][0]["origen"]["tipo"] = "excepcional"
        m["artefactos"][0]["aprobacion_excepcional"] = {
            "aprobada": True,
            "aprobada_por": "operador",
            "fecha": "2026-09-10",
            "evidencia": "acta firmada",
        }
        apto, fallos = validar_manifiesto(m)
        self.assertTrue(apto, fallos)

    def test_verificar_bytes_ok_y_alterado(self):
        contenido = b"\x00\x01\x02rostro-jit-sintetico"
        sha = hashlib.sha256(contenido).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            ruta = os.path.join(tmp, "artefacto.jit")
            with open(ruta, "wb") as fh:
                fh.write(contenido)
            self.assertTrue(verificar_bytes(ruta, sha, len(contenido)))
            otro_sha = ("0" if sha[0] != "0" else "1") + sha[1:]
            self.assertFalse(verificar_bytes(ruta, otro_sha, len(contenido)))
            self.assertFalse(verificar_bytes(ruta, sha, len(contenido) + 1))

    def test_cargar_manifiesto_ilegible_fail_closed(self):
        from neuralmask.redaccion import NeuralMaskError
        with self.assertRaises(NeuralMaskError):
            cargar_manifiesto("/tmp/no-existe-egoblur-manifiesto.json")

    def test_envelopes_sin_pii(self):
        apto, fallos = validar_manifiesto(manifiesto_sintetico_valido())
        self.assertTrue(apto)
        texto = json.dumps(fallos)
        for senal in ("ABC123", "bbox", "base64"):
            self.assertNotIn(senal, texto)


def _escribir_manifiesto_provision(tmp, contenido_por_funcion):
    m = manifiesto_sintetico_valido()
    for art in m["artefactos"]:
        funcion = art["funcion"]
        datos, _sha = contenido_por_funcion[funcion]
        ruta_fuente = os.path.join(tmp, "fuente-%s.jit" % funcion)
        with open(ruta_fuente, "wb") as fh:
            fh.write(datos)
        sha = hashlib.sha256(datos).hexdigest()
        art["url_directa"] = "file://%s" % ruta_fuente
        art["tamano_bytes"] = len(datos)
        art["sha256"] = sha
    ruta_m = os.path.join(tmp, "m.json")
    with open(ruta_m, "w", encoding="utf-8") as fh:
        json.dump(m, fh)
    return ruta_m, m


class TestProvision(unittest.TestCase):
    def _script(self):
        return os.path.join(os.path.dirname(__file__), "..", "scripts", "descargar_egoblur.py")

    def test_check_only_pendiente_exit_2(self):
        raiz = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
        manifiesto = os.path.join(raiz, "modelos", "MANIFIESTO.json")
        if not os.path.exists(manifiesto):
            self.skipTest("sin MANIFIESTO.json en el arbol")
        proc = subprocess.run(
            [sys.executable, self._script(), "--check-only", "--manifiesto", manifiesto],
            capture_output=True, text=True,
        )
        self.assertEqual(proc.returncode, 2)

    def test_provision_file_sintetico_ok_e_idempotente(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "out")
            ruta_m, _m = _escribir_manifiesto_provision(
                tmp, {"rostro": (b"rostro-jit-1", None), "placa": (b"placa-jit-1", None)})
            p1 = subprocess.run(
                [sys.executable, self._script(), "--provision", "--artefacto", "rostro",
                 "--manifiesto", ruta_m, "--out-dir", out],
                capture_output=True, text=True,
            )
            self.assertEqual(p1.returncode, 0, p1.stdout + p1.stderr)
            destino = os.path.join(out, "egoblur-gen2-rostro.jit")
            self.assertTrue(os.path.exists(destino))
            p2 = subprocess.run(
                [sys.executable, self._script(), "--provision", "--artefacto", "rostro",
                 "--manifiesto", ruta_m, "--out-dir", out],
                capture_output=True, text=True,
            )
            self.assertEqual(p2.returncode, 0, p2.stdout + p2.stderr)
            self.assertIn("reutilizado", p2.stdout)
            self.assertIn("true", p2.stdout)

    def test_provision_hash_alterado_rechaza_y_limpia(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = os.path.join(tmp, "out")
            os.makedirs(out, exist_ok=True)
            previo = os.path.join(out, "egoblur-gen2-rostro.jit")
            with open(previo, "wb") as fh:
                fh.write(b"previo-intacto")
            ruta_m, m = _escribir_manifiesto_provision(
                tmp, {"rostro": (b"rostro-jit-1", None), "placa": (b"placa-jit-1", None)})
            m["artefactos"][0]["sha256"] = ("0" if m["artefactos"][0]["sha256"][0] != "0" else "1") + m["artefactos"][0]["sha256"][1:]
            with open(ruta_m, "w", encoding="utf-8") as fh:
                json.dump(m, fh)
            proc = subprocess.run(
                [sys.executable, self._script(), "--provision", "--artefacto", "rostro",
                 "--manifiesto", ruta_m, "--out-dir", out],
                capture_output=True, text=True,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("MODELO_NO_DISPONIBLE", proc.stdout + proc.stderr)
            self.assertFalse(os.path.exists(previo + ".tmp"))
            with open(previo, "rb") as fh:
                self.assertEqual(fh.read(), b"previo-intacto")


if __name__ == "__main__":
    unittest.main()
