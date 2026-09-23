"""Tests del retiro de versión: borrado de huérfanos, pendientes, compartidos y CLI."""

from __future__ import annotations

import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

from qtpillo_pixelguard.dataset import RetiroIncompleto
from qtpillo_worker.adaptadores.storage.supabase import AccesoTransitorio
from qtpillo_worker.retiro_version import retirar_version
from qtpillo_worker.retiro_version_cli import main as cli_main

VERSION = "ds-2026-09-v1"
SHA_A = "a" * 64
SHA_B = "b" * 64
SHA_C = "c" * 64


def _analisis(*, huerfanos=(), compartidos=(), desvinculadas=0,
              clave=VERSION, estado_previo="activo"):
    return {
        "version_id": "uuid-v",
        "clave": clave,
        "estado_previo": estado_previo,
        "muestras_desvinculadas": desvinculadas,
        "contenidos_compartidos": len(compartidos),
        "contenidos_huerfanos": len(huerfanos),
        "huerfanos": [{"sha256": sha, "ruta_storage": ruta} for sha, ruta in huerfanos],
        "compartidos": list(compartidos),
    }


class _RepositorioFalso:
    def __init__(self, *, version_id="uuid-v", analisis=None):
        self._version_id = version_id
        self._analisis = analisis or _analisis()
        self.constancias: list[dict] = []

    def version_id_por_clave(self, clave):
        return self._version_id

    def retirar_version(self, version_id):
        return dict(self._analisis)

    def registrar_retiro_version(self, fila):
        self.constancias.append(fila)
        return "retiro-1"


class _StorageFalso:
    def __init__(self, *, fallan=()):
        self.eliminados: list[str] = []
        self._fallan = set(fallan)

    def eliminar_objeto(self, bucket, ruta):
        if ruta in self._fallan:
            raise AccesoTransitorio("Storage no disponible temporalmente")
        self.eliminados.append(ruta)


class TestRetirarVersion(unittest.TestCase):
    def test_todo_borrado(self):
        repo = _RepositorioFalso(analisis=_analisis(
            huerfanos=[(SHA_A, SHA_A)], compartidos=[SHA_B], desvinculadas=2))
        storage = _StorageFalso()

        reporte = retirar_version(VERSION, repositorio=repo, storage=storage, bucket="dataset")

        self.assertEqual(storage.eliminados, [SHA_A])
        self.assertEqual(reporte["borrados"], 1)
        self.assertEqual(reporte["pendientes"], 0)
        self.assertEqual(reporte["contenidos_compartidos"], 1)
        self.assertEqual(reporte["contenidos_huerfanos"], 1)
        self.assertEqual(reporte["estado_previo"], "activo")
        self.assertEqual(reporte["retiro_id"], "retiro-1")
        constancia = repo.constancias[0]
        self.assertEqual(constancia["borrados"], 1)
        self.assertEqual(constancia["pendientes"], 0)
        self.assertEqual(constancia["detalle"]["compartidos"], [SHA_B])

    def test_fallo_individual_queda_pendiente(self):
        repo = _RepositorioFalso(analisis=_analisis(
            huerfanos=[(SHA_A, SHA_A), (SHA_B, SHA_B)], compartidos=[SHA_C]))
        storage = _StorageFalso(fallan={SHA_B})

        reporte = retirar_version(VERSION, repositorio=repo, storage=storage, bucket="dataset")

        self.assertEqual(reporte["borrados"], 1)
        self.assertEqual(reporte["pendientes"], 1)
        self.assertEqual(reporte["contenidos_huerfanos"], 2)
        constancia = repo.constancias[0]
        self.assertEqual(constancia["detalle"]["borrados"], [SHA_A])
        self.assertEqual(constancia["detalle"]["pendientes"], [SHA_B])
        self.assertEqual(constancia["borrados"] + constancia["pendientes"],
                         constancia["contenidos_huerfanos"])

    def test_compartidos_no_se_tocan(self):
        repo = _RepositorioFalso(analisis=_analisis(
            huerfanos=[(SHA_A, SHA_A)], compartidos=[SHA_B, SHA_C]))
        storage = _StorageFalso()

        retirar_version(VERSION, repositorio=repo, storage=storage, bucket="dataset")

        self.assertEqual(storage.eliminados, [SHA_A])
        self.assertNotIn(SHA_B, storage.eliminados)
        self.assertNotIn(SHA_C, storage.eliminados)

    def test_huerfano_sin_ruta_es_pendiente(self):
        repo = _RepositorioFalso(analisis=_analisis(huerfanos=[(SHA_A, None)]))
        storage = _StorageFalso()

        reporte = retirar_version(VERSION, repositorio=repo, storage=storage, bucket="dataset")

        self.assertEqual(storage.eliminados, [])
        self.assertEqual(reporte["borrados"], 0)
        self.assertEqual(reporte["pendientes"], 1)

    def test_reporte_sin_rutas_ni_credenciales(self):
        repo = _RepositorioFalso(analisis=_analisis(
            huerfanos=[(SHA_A, SHA_A)], compartidos=[SHA_B]))
        storage = _StorageFalso()

        reporte = retirar_version(VERSION, repositorio=repo, storage=storage, bucket="dataset")

        dump = json.dumps(reporte)
        self.assertNotIn("/", dump)
        self.assertNotIn("ruta", dump)
        self.assertNotIn("service", dump)

    def test_version_inexistente(self):
        repo = _RepositorioFalso(version_id=None)
        with self.assertRaises(RetiroIncompleto):
            retirar_version(VERSION, repositorio=repo, storage=_StorageFalso(), bucket="dataset")

    def test_clave_vacia(self):
        with self.assertRaises(RetiroIncompleto):
            retirar_version("", repositorio=_RepositorioFalso(),
                            storage=_StorageFalso(), bucket="dataset")


class TestRetiroVersionCli(unittest.TestCase):
    def _env(self) -> dict[str, str]:
        return {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SERVICE_ROLE_KEY": "service-role",
            "QTPILLO_DATABASE_URL": "postgres://worker@example/db",
            "DATASET_BUCKET": "dataset",
        }

    def test_sin_credenciales_falla_claro(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            rc = cli_main(["--version", VERSION])
        self.assertEqual(rc, 2)

    def test_version_invalida_falla(self) -> None:
        with patch.dict(os.environ, self._env(), clear=True):
            rc = cli_main(["--version", "no-valida"])
        self.assertEqual(rc, 2)

    def test_exit_cero_sin_pendientes(self) -> None:
        repo = _RepositorioFalso(analisis=_analisis(huerfanos=[(SHA_A, SHA_A)]))
        salida = io.StringIO()
        with patch.dict(os.environ, self._env(), clear=True), \
                patch("qtpillo_worker.retiro_version_cli.construir_repositorio",
                      return_value=repo), \
                patch("qtpillo_worker.retiro_version_cli.construir_storage",
                      return_value=_StorageFalso()), \
                redirect_stdout(salida):
            rc = cli_main(["--version", VERSION])
        self.assertEqual(rc, 0)
        payload = json.loads(salida.getvalue())
        self.assertEqual(payload["borrados"], 1)
        self.assertNotIn(str(tempfile.gettempdir()), salida.getvalue())

    def test_exit_uno_con_pendientes(self) -> None:
        repo = _RepositorioFalso(analisis=_analisis(huerfanos=[(SHA_A, SHA_A)]))
        salida = io.StringIO()
        with patch.dict(os.environ, self._env(), clear=True), \
                patch("qtpillo_worker.retiro_version_cli.construir_repositorio",
                      return_value=repo), \
                patch("qtpillo_worker.retiro_version_cli.construir_storage",
                      return_value=_StorageFalso(fallan={SHA_A})), \
                redirect_stdout(salida):
            rc = cli_main(["--version", VERSION])
        self.assertEqual(rc, 1)
        self.assertEqual(json.loads(salida.getvalue())["pendientes"], 1)

    def test_version_inexistente_exit_dos(self) -> None:
        repo = _RepositorioFalso(version_id=None)
        with patch.dict(os.environ, self._env(), clear=True), \
                patch("qtpillo_worker.retiro_version_cli.construir_repositorio",
                      return_value=repo), \
                patch("qtpillo_worker.retiro_version_cli.construir_storage",
                      return_value=_StorageFalso()):
            rc = cli_main(["--version", VERSION])
        self.assertEqual(rc, 2)


if __name__ == "__main__":
    unittest.main()
