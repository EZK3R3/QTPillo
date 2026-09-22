"""Tests del driver de incorporación, su CLI y la descarga del benchmark.

Cubren los cuatro cambios del HF:
- `incorporar_una` persiste la clave de Storage en `ruta_storage`.
- El driver une corpus local + mapeo + manifiesto y persiste (con dobles).
- El CLI exige `QTPILLO_DATABASE_URL` y resume el estado.
- Los CLI de benchmark descargan con `descargar_objeto` (clave de corpus, no uuid).
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from qtpillo_pixelguard.dataset import DeclaracionMuestra
from qtpillo_worker.adaptadores.storage.supabase import SupabaseStorage
from qtpillo_worker.carga_dataset import cargar_dataset, leer_mapeo
from qtpillo_worker.carga_dataset_cli import main as cli_main
from qtpillo_worker.dataset import IncorporadorMuestras

VERSION = "ds-2026-09-v1"


def _escribir(base: Path, relativa: str, contenido: bytes = b"binario") -> Path:
    destino = base / relativa
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(contenido)
    return destino


def _escribir_manifiesto(tmp: Path, filas: list[tuple[str, str, str]]) -> Path:
    """`filas` = (nombre_archivo, categoria, split)."""
    ruta = tmp / "manifiesto.csv"
    lineas = ["archivo,categoria,split,dataset_version,licencia"]
    for nombre, categoria, split in filas:
        lineas.append(f"{nombre},{categoria},{split},{VERSION},CC-BY-4.0")
    ruta.write_text("\n".join(lineas) + "\n", encoding="utf-8")
    return ruta


def _escribir_mapeo(tmp: Path, entradas: list[dict[str, object]]) -> Path:
    ruta = tmp / "mapeo-corpus.json"
    ruta.write_text(json.dumps({"muestras": entradas, "resumen": {}}), encoding="utf-8")
    return ruta


class _RepositorioFalso:
    """Repositorio en memoria que registra INSERTs y UPSERTs."""

    def __init__(self) -> None:
        self.muestras: list[dict[str, object]] = []
        self.distribuciones: list[dict[str, object]] = []

    def insertar_muestra_dataset(self, fila: dict[str, object]) -> str:
        self.muestras.append(fila)
        return f"uuid-{len(self.muestras)}"

    def actualizar_distribucion_dataset(self, fila: dict[str, object]) -> None:
        # Modela el CHECK `dataset_distribucion_cantidades` de la migración 33:
        # cantidad_valida + cantidad_excluida <= cantidad_encontrada.
        valida = int(fila["valida"])
        excluida = int(fila["excluida"])
        encontrada = int(fila["encontrada"])
        if valida + excluida > encontrada:
            raise AssertionError(
                "CHECK dataset_distribucion_cantidades violado en "
                f"{fila['categoria']}: valida({valida}) + excluida({excluida}) "
                f"> encontrada({encontrada})"
            )
        self.distribuciones.append(fila)


class _Respuesta:
    def __init__(self, contenido: bytes) -> None:
        self._contenido = contenido

    def read(self) -> bytes:
        return self._contenido


class TestIncorporarUnaClaveStorage(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.binario = _escribir(self.tmp, "autentica/a-001.jpeg", b"contenido")

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _declaracion(self) -> DeclaracionMuestra:
        return DeclaracionMuestra(
            nombre_archivo="a-001.jpeg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version=VERSION, split="test",
        )

    def test_con_clave_storage_persiste_la_clave(self) -> None:
        recibidas: list[dict[str, object]] = []
        inc = IncorporadorMuestras(version_id=VERSION, cantidad_objetivo=6,
                                   persistir=lambda fila: recibidas.append(fila) or "uuid")
        clave = "ds-2026-09-v1/autentica/a-001.jpeg"

        resultado = inc.incorporar_una(self._declaracion(), str(self.binario),
                                       clave_storage=clave)

        self.assertEqual(resultado["estado"], "valida")
        self.assertEqual(recibidas[0]["ruta_storage"], clave)

    def test_sin_clave_storage_conserva_la_ruta_local(self) -> None:
        recibidas: list[dict[str, object]] = []
        inc = IncorporadorMuestras(version_id=VERSION, cantidad_objetivo=6,
                                   persistir=lambda fila: recibidas.append(fila) or "uuid")

        inc.incorporar_una(self._declaracion(), str(self.binario))

        self.assertEqual(recibidas[0]["ruta_storage"], str(self.binario))


class TestLeerMapeo(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_ignora_entradas_en_error_y_sin_clave(self) -> None:
        ruta = _escribir_mapeo(self.tmp, [
            {"categoria": "autentica", "nombre_archivo": "a-001.jpeg",
             "ruta_storage": f"{VERSION}/autentica/a-001.jpeg", "estado": "subida"},
            {"categoria": "recaptura", "nombre_archivo": "r-001.jpeg",
             "ruta_storage": f"{VERSION}/recaptura/r-001.jpeg", "estado": "ya_existe"},
            {"categoria": "editada", "nombre_archivo": "e-001.jpeg",
             "ruta_storage": f"{VERSION}/editada/e-001.jpeg", "estado": "error"},
        ])

        claves = leer_mapeo(str(ruta))

        self.assertEqual(
            claves,
            {
                ("autentica", "a-001.jpeg"): f"{VERSION}/autentica/a-001.jpeg",
                ("recaptura", "r-001.jpeg"): f"{VERSION}/recaptura/r-001.jpeg",
            },
        )

    def test_mapeo_inexistente_falla(self) -> None:
        from qtpillo_pixelguard.dataset import MuestraInvalida

        with self.assertRaises(MuestraInvalida):
            leer_mapeo(str(self.tmp / "no-existe.json"))


class TestCargarDataset(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.corpus = self.tmp / "corpus"
        _escribir(self.corpus, "autentica/sub/a-001.jpeg", b"autentica")
        _escribir(self.corpus, "recaptura/r-001.jpeg", b"recaptura")
        self.manifiesto = _escribir_manifiesto(self.tmp, [
            ("a-001.jpeg", "autentica", "test"),
            ("r-001.jpeg", "recaptura", "valid"),
            ("e-001.jpeg", "editada", "train"),
        ])
        self.mapeo = _escribir_mapeo(self.tmp, [
            {"categoria": "autentica", "nombre_archivo": "a-001.jpeg",
             "ruta_storage": f"{VERSION}/autentica/a-001.jpeg", "estado": "subida"},
            {"categoria": "recaptura", "nombre_archivo": "r-001.jpeg",
             "ruta_storage": f"{VERSION}/recaptura/r-001.jpeg", "estado": "ya_existe"},
            {"categoria": "editada", "nombre_archivo": "e-001.jpeg",
             "ruta_storage": f"{VERSION}/editada/e-001.jpeg", "estado": "subida"},
        ])
        self.repositorio = _RepositorioFalso()

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _cargar(self):
        return cargar_dataset(
            VERSION, origen=str(self.corpus), mapeo_ruta=str(self.mapeo),
            manifiesto_ruta=str(self.manifiesto), cantidad_objetivo=6,
            repositorio=self.repositorio,
        )

    def test_persiste_clave_de_storage_y_excluye_ausente(self) -> None:
        estado = self._cargar()

        self.assertEqual(estado.cantidad_encontrada, 2)
        self.assertEqual(estado.cantidad_valida, 2)
        self.assertEqual(estado.cantidad_excluida, 1)
        self.assertIn("editada", estado.categorias_incompletas)

        por_nombre = {fila["nombre_archivo"]: fila for fila in self.repositorio.muestras}
        self.assertEqual(
            por_nombre["a-001.jpeg"]["ruta_storage"],
            f"{VERSION}/autentica/a-001.jpeg",
        )
        self.assertEqual(
            por_nombre["r-001.jpeg"]["ruta_storage"],
            f"{VERSION}/recaptura/r-001.jpeg",
        )
        # La muestra ausente no se persiste.
        self.assertNotIn("e-001.jpeg", por_nombre)

    def test_muestra_ausente_usa_causa_del_whitelist(self) -> None:
        inc = IncorporadorMuestras(version_id=VERSION, cantidad_objetivo=6)
        decl = DeclaracionMuestra(
            nombre_archivo="e-001.jpeg", categoria="editada",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            dataset_version=VERSION, split="train",
        )

        resultado = inc.incorporar_una(decl, None)

        self.assertEqual(resultado["estado"], "excluida")
        self.assertIn(resultado["causa"], (
            "binario_no_encontrado", "binario_ilegible", "sha256_no_coincide",
            "categoria_invalida", "split_invalido", "sin_categoria",
            "duplicado_exacto", "dataset_version_distinta",
        ))

    def test_consolida_distribucion_por_categoria(self) -> None:
        self._cargar()

        categorias = {fila["categoria"] for fila in self.repositorio.distribuciones}
        self.assertTrue({"autentica", "recaptura", "editada"} <= categorias)
        recaptura = next(
            fila for fila in self.repositorio.distribuciones
            if fila["categoria"] == "recaptura"
        )
        self.assertEqual(recaptura["version_id"], VERSION)
        self.assertEqual(recaptura["valida"], 1)

    def test_distribucion_consolidada_cumple_el_check(self) -> None:
        """Toda fila de distribución respeta `valida + excluida <= encontrada`.

        Regresión: `_excluir` no incrementaba `encontrada`, de modo que una
        categoría con exclusiones (aquí `editada`, con binario ausente) quedaba
        con `valida + excluida > encontrada` y el INSERT real era rechazado por
        el CHECK `dataset_distribucion_cantidades`.
        """
        self._cargar()

        for fila in self.repositorio.distribuciones:
            self.assertLessEqual(
                int(fila["valida"]) + int(fila["excluida"]),
                int(fila["encontrada"]),
            )

        editada = next(
            fila for fila in self.repositorio.distribuciones
            if fila["categoria"] == "editada"
        )
        self.assertEqual(editada["encontrada"], 1)
        self.assertEqual(editada["valida"], 0)
        self.assertEqual(editada["excluida"], 1)


class TestCargaDatasetCli(unittest.TestCase):
    def _env(self) -> dict[str, str]:
        return {"QTPILLO_DATABASE_URL": "postgres://worker@example/db"}

    def test_sin_database_url_falla_claro(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            rc = cli_main(["--version", VERSION, "--mapeo", "m.json",
                           "--manifiesto", "m.csv"])
        self.assertNotEqual(rc, 0)

    def test_version_invalida_falla(self) -> None:
        with patch.dict(os.environ, self._env(), clear=True):
            rc = cli_main(["--version", "no-valida", "--mapeo", "m.json",
                           "--manifiesto", "m.csv"])
        self.assertNotEqual(rc, 0)

    def test_exit_cero_con_resumen(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            corpus = base / "corpus"
            _escribir(corpus, "autentica/a-001.jpeg", b"autentica")
            manifiesto = _escribir_manifiesto(base, [("a-001.jpeg", "autentica", "test")])
            mapeo = _escribir_mapeo(base, [
                {"categoria": "autentica", "nombre_archivo": "a-001.jpeg",
                 "ruta_storage": f"{VERSION}/autentica/a-001.jpeg", "estado": "subida"},
            ])
            repositorio = _RepositorioFalso()
            salida = io.StringIO()
            with patch.dict(os.environ, self._env(), clear=True), \
                    patch("qtpillo_worker.carga_dataset_cli.PostgresRepositorio",
                          return_value=repositorio), \
                    contextlib.redirect_stdout(salida):
                rc = cli_main(["--version", VERSION, "--origen", str(corpus),
                               "--mapeo", str(mapeo), "--manifiesto", str(manifiesto),
                               "--cantidad-objetivo", "6"])

            self.assertEqual(rc, 0)
            payload = json.loads(salida.getvalue())
            self.assertEqual(payload["cantidad_valida"], 1)
            self.assertEqual(payload["cantidad_excluida"], 0)
            # El resumen no filtra rutas locales.
            self.assertNotIn(str(base), salida.getvalue())


class TestDescargarObjeto(unittest.TestCase):
    def test_descargar_objeto_acepta_clave_de_corpus(self) -> None:
        storage = SupabaseStorage(
            "https://example.supabase.co", "key",
            request=lambda req, timeout=None: _Respuesta(b"bytes"),
        )

        contenido = storage.descargar_objeto(
            "dataset", f"{VERSION}/autentica/a-001.jpeg")

        self.assertEqual(contenido, b"bytes")

    def test_descargar_origen_sigue_validando_la_ruta(self) -> None:
        storage = SupabaseStorage(
            "https://example.supabase.co", "key",
            request=lambda req, timeout=None: _Respuesta(b"bytes"),
        )

        with self.assertRaises(ValueError):
            storage.descargar_origen("dataset", f"{VERSION}/autentica/a-001.jpeg")


if __name__ == "__main__":
    unittest.main()
