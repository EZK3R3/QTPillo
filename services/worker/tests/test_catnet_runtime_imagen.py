"""Higiene del runtime de CAT-Net dentro de la imagen de producción del worker.

La imagen (infra/contenedores/worker.Dockerfile) lleva el runtime aprobado (Python 3.6, torch 1.1.0,
torchvision 0.3.0, CPU) como un sistema de archivos python:3.6-slim-buster que catnet-python.sh ejecuta con su
propio cargador. Estas pruebas atan la imagen a las versiones que exige check.py y fijan lo que el envoltorio
Docker hacía y el intérprete debe seguir haciendo.
"""
import os
import re
import unittest

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))


def _leer(*partes):
    with open(os.path.join(RAIZ, *partes), encoding="utf-8") as fh:
        return fh.read()


class TestRuntimeCatnetEnImagen(unittest.TestCase):
    def setUp(self):
        self.dockerfile = _leer("infra", "contenedores", "worker.Dockerfile")
        self.interprete = _leer("infra", "contenedores", "catnet-python.sh")
        self.check = _leer("services", "worker", "runtime-catnet", "check.py")

    def test_versiones_de_la_imagen_son_las_de_check(self):
        python = re.search(r'PYTHON_ESPERADO = "([0-9.]+)"', self.check).group(1).rstrip(".")
        torch = re.search(r'TORCH_ESPERADO = "([0-9.]+)"', self.check).group(1)
        vision = re.search(r'TORCHVISION_ESPERADO = "([0-9.]+)"', self.check).group(1)
        self.assertIn("FROM python:%s-slim-buster AS catnet-runtime" % python, self.dockerfile)
        self.assertIn("torch-%s-cp36-cp36m-linux_x86_64.whl" % torch, self.dockerfile)
        self.assertIn("torchvision-%s-cp36-cp36m-linux_x86_64.whl" % vision, self.dockerfile)
        self.assertIn("/whl/cpu/", self.dockerfile)

    def test_la_imagen_instala_el_interprete_y_verifica_con_check(self):
        self.assertIn("COPY --from=catnet-runtime / /opt/catnet/root", self.dockerfile)
        self.assertIn("COPY infra/contenedores/catnet-python.sh /opt/catnet/python", self.dockerfile)
        self.assertIn("CATNET_RUNTIME_PYTHON=/opt/catnet/python", self.dockerfile)
        self.assertIn("CATNET_RUNTIME_DIR=/app/services/worker/runtime-catnet", self.dockerfile)
        self.assertIn("/opt/catnet/python services/worker/runtime-catnet/check.py", self.dockerfile)

    def test_interprete_entra_en_el_checkout_y_aisla_sus_bibliotecas(self):
        # El upstream resuelve experiments/CAT_full.yaml relativo al directorio de trabajo.
        self.assertIn('cd "$CATNET_SOURCE_DIR"', self.interprete)
        # Las bibliotecas de buster solo para este proceso: los hijos usan las del worker.
        self.assertIn("--library-path", self.interprete)
        self.assertNotIn("LD_LIBRARY_PATH", self.interprete)
        self.assertIn("ld-2.28.so", self.interprete)
        self.assertIn("PYTHONDONTWRITEBYTECODE=1", self.interprete)
        self.assertIn("MPLCONFIGDIR=/tmp/", self.interprete)
        self.assertTrue(self.interprete.startswith("#!/bin/sh"))


if __name__ == "__main__":
    unittest.main()
