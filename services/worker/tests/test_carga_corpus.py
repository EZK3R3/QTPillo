"""Tests de la carga del corpus privado y de su CLI, con storage falso."""

from __future__ import annotations

import hashlib
import io
import json
import os
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

from qtpillo_pixelguard.dataset import MuestraInvalida
from qtpillo_worker.adaptadores.storage.supabase import AccesoTransitorio, SupabaseStorage
from qtpillo_worker.carga_corpus import clave_destino, descubrir_muestras, subir_corpus
from qtpillo_worker.carga_corpus_cli import main as cli_main

VERSION = "ds-2026-09-v1"


def _sha(contenido: bytes) -> str:
    return hashlib.sha256(contenido).hexdigest()


class _StorageFalso:
    """Storage en memoria content-addressed: registra subidas y permite forzar fallos."""

    def __init__(self, *, fallo_por_ruta: dict[str, Exception] | None = None,
                 existentes: set[str] | None = None) -> None:
        self.subidas: list[dict[str, object]] = []
        self._fallo_por_ruta = fallo_por_ruta or {}
        self._existentes = set(existentes or ())

    def subir_objeto(self, bucket: str, ruta: str, contenido: bytes, mime: str, *,
                     sobrescribir: bool = False) -> None:
        fallo = self._fallo_por_ruta.get(ruta)
        if fallo is not None:
            raise fallo
        if ruta in self._existentes and not sobrescribir:
            conflicto = AccesoTransitorio("objeto ya existe")
            conflicto.causa = "objeto_ya_existe"
            raise conflicto
        self._existentes.add(ruta)
        self.subidas.append({
            "bucket": bucket, "ruta": ruta, "contenido": contenido,
            "mime": mime, "sobrescribir": sobrescribir,
        })


class _RepositorioFalso:
    """Repositorio de solo lectura con el límite y los contenidos previos."""

    def __init__(self, *, limite: int | None = None,
                 previos: dict[str, str] | None = None) -> None:
        self._limite = limite
        self._previos = previos or {}
        self.consultas = 0

    def limite_dataset_bytes(self) -> int | None:
        self.consultas += 1
        return self._limite

    def contenidos_por_sha(self) -> dict[str, str]:
        return dict(self._previos)


def _escribir(base: Path, relativa: str, contenido: bytes = b"binario") -> Path:
    destino = base / relativa
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(contenido)
    return destino


class TestDescubrirMuestras(unittest.TestCase):
    def test_excluye_descartadas_y_archivos_sueltos(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            _escribir(base, "autentica/c24-moto-sin-casco/001.jpg")
            _escribir(base, "_descartadas/x.jpg")
            _escribir(base, "evaluacion/pool/y.jpg")
            _escribir(base, "suelto.jpg")

            muestras = descubrir_muestras(tmp)

            self.assertEqual(len(muestras), 1)
            self.assertEqual(muestras[0]["categoria"], "autentica")
            self.assertEqual(muestras[0]["nombre_archivo"], "001.jpg")

    def test_basename_duplicado_en_misma_categoria_falla(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            _escribir(base, "autentica/a/001.jpg")
            _escribir(base, "autentica/b/001.jpg")
            with self.assertRaises(MuestraInvalida):
                descubrir_muestras(tmp)

    def test_origen_inexistente_falla(self) -> None:
        with self.assertRaises(MuestraInvalida):
            descubrir_muestras("/tmp/qtpillo-corpus-inexistente-xyz")

    def test_clave_destino_es_el_sha256(self) -> None:
        sha = _sha(b"contenido")
        self.assertEqual(clave_destino(sha), sha)
        self.assertEqual(clave_destino(sha.upper()), sha)

    def test_clave_destino_invalida_falla(self) -> None:
        for clave in ("", "no-hex", "a" * 63):
            with self.subTest(clave=clave), self.assertRaises(MuestraInvalida):
                clave_destino(clave)


class TestSubirCorpus(unittest.TestCase):
    def test_sube_con_clave_de_contenido_y_mime(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.jpg", b"jpeg-bytes")
            storage = _StorageFalso()

            resultado = subir_corpus(tmp, VERSION, storage, "dataset")

            self.assertEqual(resultado["version"], VERSION)
            self.assertEqual(resultado["resumen"],
                             {"total": 1, "subidas": 1, "ya_existen": 0, "errores": 0})
            self.assertEqual(len(storage.subidas), 1)
            subida = storage.subidas[0]
            self.assertEqual(subida["bucket"], "dataset")
            self.assertEqual(subida["ruta"], _sha(b"jpeg-bytes"))
            self.assertEqual(subida["mime"], "image/jpeg")
            self.assertFalse(subida["sobrescribir"])
            self.assertEqual(resultado["muestras"][0]["estado"], "subida")
            self.assertEqual(resultado["muestras"][0]["ruta_storage"], _sha(b"jpeg-bytes"))
            self.assertRegex(resultado["muestras"][0]["sha256"], r"^[0-9a-f]{64}$")

    def test_dos_nombres_con_el_mismo_contenido_es_una_sola_subida(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/a.jpg", b"identico")
            _escribir(Path(tmp), "editada/b.jpg", b"identico")
            storage = _StorageFalso()

            resultado = subir_corpus(tmp, VERSION, storage, "dataset")

            self.assertEqual(resultado["resumen"],
                             {"total": 2, "subidas": 1, "ya_existen": 1, "errores": 0})
            self.assertEqual(len(storage.subidas), 1)
            self.assertEqual(storage.subidas[0]["ruta"], _sha(b"identico"))

    def test_contenido_previo_no_se_sube(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.jpg", b"previo")
            storage = _StorageFalso()
            previos = {_sha(b"previo"): "ruta-existente"}

            resultado = subir_corpus(tmp, VERSION, storage, "dataset",
                                     contenidos_previos=previos)

            self.assertEqual(resultado["resumen"],
                             {"total": 1, "subidas": 0, "ya_existen": 1, "errores": 0})
            self.assertEqual(storage.subidas, [])
            self.assertEqual(resultado["muestras"][0]["estado"], "ya_existe")
            self.assertEqual(resultado["muestras"][0]["ruta_storage"], "ruta-existente")

    def test_objeto_existente_se_reporta_sin_abortar(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.jpg", b"uno")
            _escribir(Path(tmp), "recaptura/002.png", b"dos")
            conflicto = AccesoTransitorio("objeto ya existe")
            conflicto.causa = "objeto_ya_existe"
            storage = _StorageFalso(fallo_por_ruta={_sha(b"uno"): conflicto})

            resultado = subir_corpus(tmp, VERSION, storage, "dataset")

            self.assertEqual(resultado["resumen"],
                             {"total": 2, "subidas": 1, "ya_existen": 1, "errores": 0})
            estados = {m["nombre_archivo"]: m["estado"] for m in resultado["muestras"]}
            self.assertEqual(estados["001.jpg"], "ya_existe")
            self.assertEqual(estados["002.png"], "subida")

    def test_excedido_no_se_sube(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.jpg", b"x" * 100)
            storage = _StorageFalso()

            resultado = subir_corpus(tmp, VERSION, storage, "dataset", limite_bytes=10)

            self.assertEqual(resultado["resumen"],
                             {"total": 1, "subidas": 0, "ya_existen": 0, "errores": 1})
            self.assertEqual(storage.subidas, [])
            self.assertEqual(resultado["muestras"][0]["causa"], "tamano_excede_limite")

    def test_fallo_individual_no_aborta_el_lote(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.jpg", b"uno")
            _escribir(Path(tmp), "recaptura/002.jpg", b"dos")
            caida = AccesoTransitorio("Storage no disponible temporalmente")
            storage = _StorageFalso(fallo_por_ruta={_sha(b"uno"): caida})

            resultado = subir_corpus(tmp, VERSION, storage, "dataset")

            self.assertEqual(resultado["resumen"]["errores"], 1)
            self.assertEqual(resultado["resumen"]["subidas"], 1)
            errores = [m for m in resultado["muestras"] if m["estado"] == "error"]
            self.assertEqual(errores[0]["causa"], "storage_no_disponible")

    def test_extension_no_soportada_es_error_sin_subir(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.txt")
            storage = _StorageFalso()

            resultado = subir_corpus(tmp, VERSION, storage, "dataset")

            self.assertEqual(resultado["resumen"]["errores"], 1)
            self.assertEqual(storage.subidas, [])
            self.assertEqual(resultado["muestras"][0]["causa"], "extension_no_soportada")

    def test_rechazo_de_storage_es_error_no_ya_existe(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            contenido = b"heic-bytes"
            _escribir(Path(tmp), "autentica/001.heic", contenido)
            rechazo = AccesoTransitorio("Storage rechazó el objeto (415)")
            rechazo.causa = "objeto_rechazado"
            storage = _StorageFalso(fallo_por_ruta={_sha(contenido): rechazo})

            resultado = subir_corpus(tmp, VERSION, storage, "dataset")

            self.assertEqual(resultado["resumen"],
                             {"total": 1, "subidas": 0, "ya_existen": 0, "errores": 1})
            self.assertEqual(resultado["muestras"][0]["causa"], "objeto_rechazado")

    def test_resultado_no_expone_rutas_locales(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.jpg")
            resultado = subir_corpus(tmp, VERSION, _StorageFalso(), "dataset")
            self.assertNotIn(tmp, json.dumps(resultado))


class TestSubirObjetoSupabase(unittest.TestCase):
    """Storage responde HTTP 400 a todo error de cliente; el código real va en el cuerpo."""

    def _storage(self, *, codigo_http: int | None = None, cuerpo: dict | None = None):
        peticiones: list[urllib.request.Request] = []

        def request(req, timeout):
            peticiones.append(req)
            if codigo_http is None:
                return io.BytesIO(b"{}")
            raise urllib.error.HTTPError(
                req.full_url, codigo_http, "error", {},
                io.BytesIO(json.dumps(cuerpo or {}).encode()))

        return SupabaseStorage("https://example.supabase.co", "service-role", request=request), peticiones

    def _causa(self, codigo_http: int, cuerpo: dict | None = None, *,
               sobrescribir: bool = False) -> str | None:
        storage, _ = self._storage(codigo_http=codigo_http, cuerpo=cuerpo)
        with self.assertRaises(AccesoTransitorio) as ctx:
            storage.subir_objeto("dataset", "a" * 64, b"x",
                                 "image/jpeg", sobrescribir=sobrescribir)
        return ctx.exception.causa

    def test_duplicado_en_el_cuerpo_es_objeto_ya_existe(self) -> None:
        cuerpo = {"statusCode": "409", "error": "Duplicate"}
        self.assertEqual(self._causa(400, cuerpo), "objeto_ya_existe")
        self.assertEqual(self._causa(409), "objeto_ya_existe")

    def test_otros_400_son_rechazo_no_ya_existe(self) -> None:
        for cuerpo in ({"statusCode": "404", "error": "Bucket not found"},
                       {"statusCode": "400", "error": "InvalidKey"},
                       {"statusCode": "415", "error": "invalid_mime_type"},
                       {"statusCode": "413", "error": "Payload too large"},
                       {"statusCode": "403", "error": "Unauthorized"},
                       {}):
            with self.subTest(cuerpo=cuerpo):
                self.assertEqual(self._causa(400, cuerpo), "objeto_rechazado")

    def test_caida_y_limite_de_tasa_siguen_transitorios(self) -> None:
        self.assertIsNone(self._causa(503))
        self.assertIsNone(self._causa(400, {"statusCode": "429"}))

    def test_clave_codificada_en_la_url(self) -> None:
        storage, peticiones = self._storage()
        storage.subir_objeto("dataset", "foto 1#a?.jpg", b"x", "image/jpeg")
        self.assertTrue(peticiones[0].full_url.endswith(
            "/storage/v1/object/dataset/foto%201%23a%3F.jpg"))

    def test_clave_con_segmentos_relativos_se_rechaza(self) -> None:
        storage, peticiones = self._storage()
        for clave in ("", "../evidencias/x.jpg", "/x.jpg", "a//b.jpg"):
            with self.subTest(clave=clave), self.assertRaises(ValueError):
                storage.descargar_objeto("dataset", clave)
        self.assertEqual(peticiones, [])


class TestEliminarObjetoSupabase(unittest.TestCase):
    """DELETE idempotente: 200 y 404 no son error; un 4xx definitivo es objeto_rechazado."""

    def _storage(self, *, codigo_http: int | None = None, cuerpo: dict | None = None):
        peticiones: list[urllib.request.Request] = []

        def request(req, timeout):
            peticiones.append(req)
            if codigo_http is None:
                return io.BytesIO(b"{}")
            raise urllib.error.HTTPError(
                req.full_url, codigo_http, "error", {},
                io.BytesIO(json.dumps(cuerpo or {}).encode()))

        return SupabaseStorage("https://example.supabase.co", "service-role", request=request), peticiones

    def test_200_no_levanta_y_usa_delete(self) -> None:
        storage, peticiones = self._storage()
        storage.eliminar_objeto("dataset", "a" * 64)
        self.assertEqual(len(peticiones), 1)
        self.assertEqual(peticiones[0].get_method(), "DELETE")

    def test_404_es_idempotente(self) -> None:
        for codigo, cuerpo in ((404, None), (400, {"statusCode": "404", "error": "not found"})):
            with self.subTest(codigo=codigo, cuerpo=cuerpo):
                storage, _ = self._storage(codigo_http=codigo, cuerpo=cuerpo)
                storage.eliminar_objeto("dataset", "a" * 64)  # no levanta

    def test_caida_es_transitoria_sin_causa(self) -> None:
        storage, _ = self._storage(codigo_http=503)
        with self.assertRaises(AccesoTransitorio) as ctx:
            storage.eliminar_objeto("dataset", "a" * 64)
        self.assertIsNone(ctx.exception.causa)

    def test_403_es_objeto_rechazado(self) -> None:
        storage, _ = self._storage(codigo_http=403)
        with self.assertRaises(AccesoTransitorio) as ctx:
            storage.eliminar_objeto("dataset", "a" * 64)
        self.assertEqual(ctx.exception.causa, "objeto_rechazado")

    def test_clave_codificada_en_la_url(self) -> None:
        storage, peticiones = self._storage()
        storage.eliminar_objeto("dataset", "foto 1#a?.jpg")
        self.assertTrue(peticiones[0].full_url.endswith("/storage/v1/object/dataset/foto%201%23a%3F.jpg"))


class TestCargaCorpusCli(unittest.TestCase):
    def _env(self) -> dict[str, str]:
        return {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SERVICE_ROLE_KEY": "service-role",
            "QTPILLO_DATABASE_URL": "postgres://worker@example/db",
            "DATASET_BUCKET": "dataset",
        }

    def test_sin_credenciales_falla_claro(self) -> None:
        env = {k: v for k, v in self._env().items()
               if k != "SUPABASE_SERVICE_ROLE_KEY"}
        with patch.dict(os.environ, env, clear=True):
            rc = cli_main(["--version", VERSION, "--origen", "/tmp/vacio"])
        self.assertNotEqual(rc, 0)

    def test_sin_bucket_falla_claro(self) -> None:
        env = {k: v for k, v in self._env().items() if k != "DATASET_BUCKET"}
        with patch.dict(os.environ, env, clear=True):
            rc = cli_main(["--version", VERSION, "--origen", "/tmp/vacio"])
        self.assertNotEqual(rc, 0)

    def test_sin_database_url_falla_claro(self) -> None:
        env = {k: v for k, v in self._env().items() if k != "QTPILLO_DATABASE_URL"}
        with patch.dict(os.environ, env, clear=True):
            rc = cli_main(["--version", VERSION, "--origen", "/tmp/vacio"])
        self.assertNotEqual(rc, 0)

    def test_version_invalida_falla(self) -> None:
        with patch.dict(os.environ, self._env(), clear=True):
            rc = cli_main(["--version", "no-valida", "--origen", "/tmp/vacio"])
        self.assertNotEqual(rc, 0)

    def test_origen_vacio_total_cero_exit_cero(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            salida = Path(tmp) / "mapeo.json"
            with patch.dict(os.environ, self._env(), clear=True), \
                    patch("qtpillo_worker.carga_corpus_cli.construir_repositorio",
                          return_value=_RepositorioFalso()), \
                    patch("qtpillo_worker.carga_corpus_cli.construir_storage",
                          return_value=_StorageFalso()):
                rc = cli_main(["--version", VERSION, "--origen", tmp,
                               "--out", str(salida)])
            self.assertEqual(rc, 0)
            payload = json.loads(salida.read_text(encoding="utf-8"))
            self.assertEqual(payload["version"], VERSION)
            self.assertEqual(payload["resumen"]["total"], 0)

    def test_escribe_out_y_errores_dan_exit_uno(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            _escribir(Path(tmp), "autentica/001.jpg", b"uno")
            salida = Path(tmp) / "mapeo.json"
            caida = AccesoTransitorio("Storage no disponible temporalmente")
            storage = _StorageFalso(fallo_por_ruta={_sha(b"uno"): caida})
            with patch.dict(os.environ, self._env(), clear=True), \
                    patch("qtpillo_worker.carga_corpus_cli.construir_repositorio",
                          return_value=_RepositorioFalso()), \
                    patch("qtpillo_worker.carga_corpus_cli.construir_storage",
                          return_value=storage):
                rc = cli_main(["--version", VERSION, "--origen", tmp,
                               "--out", str(salida)])
            self.assertEqual(rc, 1)
            payload = json.loads(salida.read_text(encoding="utf-8"))
            self.assertEqual(payload["resumen"]["errores"], 1)
            self.assertEqual(payload["muestras"][0]["ruta_storage"], _sha(b"uno"))


if __name__ == "__main__":
    unittest.main()
