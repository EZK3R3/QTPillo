"""Tests del driver de incorporación, su CLI y la descarga del benchmark.

Cubren:
- `incorporar_una` persiste la clave de CONTENIDO en `ruta_storage` y sin clave excluye
  `binario_no_subido` (ya no se persiste la ruta local).
- El driver une corpus local + mapeo + manifiesto y devuelve un reporte por clases.
- El CLI exige `QTPILLO_DATABASE_URL` e imprime `{version, estado, incorporacion}`.
- Los CLI de benchmark descargan con `descargar_objeto` (clave de corpus, no uuid).
"""

from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from qtpillo_pixelguard.dataset import DeclaracionMuestra
from qtpillo_worker.adaptadores.storage.supabase import SupabaseStorage
from qtpillo_worker.carga_dataset import ResultadoCarga, cargar_dataset, leer_mapeo
from qtpillo_worker.carga_dataset_cli import main as cli_main
from qtpillo_worker.dataset import IncorporadorMuestras

VERSION = "ds-2026-09-v1"


def _sha(contenido: bytes) -> str:
    return hashlib.sha256(contenido).hexdigest()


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

    def __init__(self, *, limite: int | None = None,
                 identidades: set[tuple[str, str, str]] | None = None) -> None:
        self.muestras: list[dict[str, object]] = []
        self.distribuciones: list[dict[str, object]] = []
        self._limite = limite
        self._identidades = set(identidades or ())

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

    def identidades_contenido(self) -> set[tuple[str, str, str]]:
        return set(self._identidades)

    def limite_dataset_bytes(self) -> int | None:
        return self._limite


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
        clave = _sha(b"contenido")

        resultado = inc.incorporar_una(self._declaracion(), str(self.binario),
                                       clave_storage=clave)

        self.assertEqual(resultado["estado"], "valida")
        self.assertEqual(resultado["clase"], "nueva")
        self.assertEqual(recibidas[0]["ruta_storage"], clave)

    def test_sin_clave_storage_excluye_binario_no_subido(self) -> None:
        recibidas: list[dict[str, object]] = []
        inc = IncorporadorMuestras(version_id=VERSION, cantidad_objetivo=6,
                                   persistir=lambda fila: recibidas.append(fila) or "uuid")

        resultado = inc.incorporar_una(self._declaracion(), str(self.binario))

        self.assertEqual(resultado["estado"], "excluida")
        self.assertEqual(resultado["causa"], "binario_no_subido")
        self.assertEqual(recibidas, [])


class TestLeerMapeo(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_ignora_entradas_en_error_y_sin_clave(self) -> None:
        ruta = _escribir_mapeo(self.tmp, [
            {"categoria": "autentica", "nombre_archivo": "a-001.jpeg",
             "ruta_storage": "sha-a", "estado": "subida"},
            {"categoria": "recaptura", "nombre_archivo": "r-001.jpeg",
             "ruta_storage": "sha-r", "estado": "ya_existe"},
            {"categoria": "editada", "nombre_archivo": "e-001.jpeg",
             "ruta_storage": "sha-e", "estado": "error"},
        ])

        entradas = leer_mapeo(str(ruta))

        self.assertEqual(
            entradas,
            {
                ("autentica", "a-001.jpeg"): {"ruta_storage": "sha-a", "estado": "subida"},
                ("recaptura", "r-001.jpeg"): {"ruta_storage": "sha-r", "estado": "ya_existe"},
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
        self.contenido_a = b"autentica"
        self.contenido_r = b"recaptura"
        _escribir(self.corpus, "autentica/sub/a-001.jpeg", self.contenido_a)
        _escribir(self.corpus, "recaptura/r-001.jpeg", self.contenido_r)
        self.manifiesto = _escribir_manifiesto(self.tmp, [
            ("a-001.jpeg", "autentica", "test"),
            ("r-001.jpeg", "recaptura", "valid"),
            ("e-001.jpeg", "editada", "train"),
        ])
        self.mapeo = _escribir_mapeo(self.tmp, [
            {"categoria": "autentica", "nombre_archivo": "a-001.jpeg",
             "ruta_storage": _sha(self.contenido_a), "estado": "subida"},
            {"categoria": "recaptura", "nombre_archivo": "r-001.jpeg",
             "ruta_storage": _sha(self.contenido_r), "estado": "ya_existe"},
            {"categoria": "editada", "nombre_archivo": "e-001.jpeg",
             "ruta_storage": _sha(b"ausente"), "estado": "subida"},
        ])
        self.repositorio = _RepositorioFalso()

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def _cargar(self, *, repositorio=None) -> ResultadoCarga:
        return cargar_dataset(
            VERSION, origen=str(self.corpus), mapeo_ruta=str(self.mapeo),
            manifiesto_ruta=str(self.manifiesto), cantidad_objetivo=6,
            repositorio=repositorio or self.repositorio,
        )

    def test_persiste_clave_de_storage_y_excluye_ausente(self) -> None:
        resultado = self._cargar()

        self.assertEqual(resultado.estado.cantidad_encontrada, 2)
        self.assertEqual(resultado.estado.cantidad_valida, 2)
        self.assertEqual(resultado.estado.cantidad_excluida, 1)
        self.assertIn("editada", resultado.estado.categorias_incompletas)

        por_nombre = {fila["nombre_archivo"]: fila for fila in self.repositorio.muestras}
        self.assertEqual(por_nombre["a-001.jpeg"]["ruta_storage"], _sha(self.contenido_a))
        self.assertEqual(por_nombre["r-001.jpeg"]["ruta_storage"], _sha(self.contenido_r))
        self.assertEqual(por_nombre["a-001.jpeg"]["clase"], "nueva")
        # La muestra ausente no se persiste.
        self.assertNotIn("e-001.jpeg", por_nombre)

    def test_manifiesto_anotado_llega_al_persistir(self) -> None:
        """La anotación `etiquetas_splicing` del manifiesto no se pierde al incorporar."""
        _escribir(self.corpus, "editada/e-001.jpeg", b"editada")
        manifiesto = self.tmp / "manifiesto-splicing.json"
        manifiesto.write_text(json.dumps([{
            "archivo": "e-001.jpeg", "categoria": "editada",
            "split": "train", "dataset_version": VERSION, "licencia": "CC-BY-4.0",
            "etiqueta_fraude": True,
            "etiquetas_splicing": {
                "tipo": "copy_move", "semilla": 0,
                "zona": {"x": 0.1, "y": 0.1, "ancho": 0.2, "alto": 0.2},
                "origen_dato": "real",
            },
        }]), encoding="utf-8")
        mapeo = _escribir_mapeo(self.tmp, [
            {"categoria": "editada", "nombre_archivo": "e-001.jpeg",
             "ruta_storage": _sha(b"editada"), "estado": "subida"},
        ])

        resultado = cargar_dataset(
            VERSION, origen=str(self.corpus), mapeo_ruta=str(mapeo),
            manifiesto_ruta=str(manifiesto), cantidad_objetivo=6,
            repositorio=self.repositorio,
        )

        self.assertEqual(resultado.estado.cantidad_valida, 1)
        fila = next(
            f for f in self.repositorio.muestras if f["nombre_archivo"] == "e-001.jpeg"
        )
        self.assertEqual(fila["etiquetas_splicing"]["tipo"], "copy_move")
        self.assertEqual(fila["etiquetas_splicing"]["origen_dato"], "real")

    def test_reporte_distingue_las_tres_clases(self) -> None:
        repositorio = _RepositorioFalso(identidades={(_sha(self.contenido_r), "recaptura", "r-001.jpeg")})
        resultado = self._cargar(repositorio=repositorio)

        incorporacion = resultado.incorporacion()
        self.assertEqual(incorporacion["nuevas"], 1)
        self.assertEqual(incorporacion["reutilizadas"], 1)
        self.assertEqual(incorporacion["duplicadas_contenido_existente"], 0)
        self.assertEqual(incorporacion["excluidas_por_causa"], {"binario_no_encontrado": 1})
        self.assertNotIn(str(self.tmp), json.dumps(incorporacion))

    def test_duplicado_contenido_existente_sin_identidad_previa(self) -> None:
        resultado = self._cargar()
        self.assertEqual(resultado.duplicadas_contenido_existente, 1)
        self.assertEqual(resultado.reutilizadas, 0)

    def test_limite_del_repositorio_excluye(self) -> None:
        repositorio = _RepositorioFalso(limite=1)
        resultado = self._cargar(repositorio=repositorio)

        self.assertEqual(resultado.nuevas, 0)
        self.assertEqual(resultado.reutilizadas, 0)
        self.assertEqual(resultado.excluidas_por_causa.get("tamano_excede_limite"), 2)
        self.assertEqual(resultado.excluidas_por_causa.get("binario_no_encontrado"), 1)
        self.assertEqual(repositorio.muestras, [])

    def test_sin_clave_en_mapeo_excluye_binario_no_subido(self) -> None:
        mapeo = _escribir_mapeo(self.tmp, [
            {"categoria": "autentica", "nombre_archivo": "a-001.jpeg",
             "ruta_storage": _sha(self.contenido_a), "estado": "subida"},
            {"categoria": "editada", "nombre_archivo": "e-001.jpeg",
             "ruta_storage": _sha(b"ausente"), "estado": "subida"},
        ])
        resultado = cargar_dataset(
            VERSION, origen=str(self.corpus), mapeo_ruta=str(mapeo),
            manifiesto_ruta=str(self.manifiesto), cantidad_objetivo=6,
            repositorio=self.repositorio,
        )
        self.assertEqual(resultado.excluidas_por_causa.get("binario_no_subido"), 1)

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
            "tamano_excede_limite", "binario_no_subido",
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
        """Toda fila de distribución respeta `valida + excluida <= encontrada`."""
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
                 "ruta_storage": _sha(b"autentica"), "estado": "subida"},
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
            self.assertEqual(payload["version"], VERSION)
            self.assertEqual(payload["estado"]["cantidad_valida"], 1)
            self.assertEqual(payload["estado"]["cantidad_excluida"], 0)
            self.assertEqual(payload["incorporacion"]["nuevas"], 1)
            # El resumen no filtra rutas locales.
            self.assertNotIn(str(base), salida.getvalue())


class TestDescargarObjeto(unittest.TestCase):
    def test_descargar_objeto_acepta_clave_de_corpus(self) -> None:
        storage = SupabaseStorage(
            "https://example.supabase.co", "key",
            request=lambda req, timeout=None: _Respuesta(b"bytes"),
        )

        contenido = storage.descargar_objeto("dataset", _sha(b"x"))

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
