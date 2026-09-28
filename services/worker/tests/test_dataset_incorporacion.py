"""Tests de la incorporación de muestras y del estado observable del corpus.

Cubren:
- lectura de manifiestos (CSV, JSON)
- cálculo de identidad (sha256 + tamaño)
- validación de filas (categoría, split, sha256, dataset_version)
- incorporación: estado `esperando_corpus` cuando no hay binarios,
  exclusión por binario faltante / sha256 no coincidente / duplicado
- exclusiones con causas canónicas (whitelist)
- `consultar_estado_corpus`: estado observable sin tocar DB
"""

from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from typing import Any

from qtpillo_pixelguard.dataset import (
    DeclaracionMuestra,
    EtiquetasRecaptura,
    EtiquetasSplicing,
    EstadoCorpus,
    METODO_EDICION_SITIO_MANUAL,
    MuestraInvalida,
    ZonaNormalizada,
)
from qtpillo_worker.dataset import (
    CAUSAS_EXCLUSION,
    IncorporadorMuestras,
    calcular_identidad,
    consultar_estado_corpus,
    excluir_muestra,
    incorporar_muestras,
    leer_manifesto,
)

SHA_VALIDO = "a" * 64


def _escribir_manifiesto_csv(tmp: Path) -> Path:
    """Manifiesto con 6 categorías × 1 muestra, con split y dataset_version."""
    filas = [
        ("id", "archivo", "sha256", "categoria_fraude", "fuente", "licencia",
         "ciudad", "fecha_captura", "split", "dataset_version", "notas"),
        ("EJ-001", "EJ-001.jpg", "", "autentica_calle", "pilotointerno", "CC-BY-4.0",
         "Medellin", "2026-01-01", "test", "ds-2026-09-v1", "muestra_de_ejemplo"),
        ("EJ-002", "EJ-002.jpg", "", "recaptura", "pilotointerno", "CC-BY-4.0",
         "Bogota", "2026-01-02", "valid", "ds-2026-09-v1", "captura secundaria"),
        ("EJ-003", "EJ-003.jpg", "", "editada", "pilotointerno", "CC-BY-4.0",
         "Cali", "2026-01-03", "train", "ds-2026-09-v1", "editada leve"),
        ("EJ-004", "EJ-004.jpg", "", "ia_generada", "pilotointerno", "CC-BY-4.0",
         "Medellin", "2026-01-04", "test", "ds-2026-09-v1", "FLUX"),
        ("EJ-005", "EJ-005.jpg", "", "duplicada", "pilotointerno", "CC-BY-4.0",
         "Medellin", "2026-01-05", "train", "ds-2026-09-v1", ""),
        ("EJ-006", "EJ-006.jpg", "", "adversarial", "pilotointerno", "CC-BY-4.0",
         "Medellin", "2026-01-06", "valid", "ds-2026-09-v1", "prompt injection"),
    ]
    ruta = tmp / "manifiesto.csv"
    with open(ruta, "w", encoding="utf-8", newline="") as fh:
        import csv as _csv
        w = _csv.writer(fh)
        for fila in filas:
            w.writerow(fila)
    return ruta


def _escribir_manifiesto_json(tmp: Path) -> Path:
    ruta = tmp / "manifiesto.json"
    payload = [{
        "id": "EJ-001",
        "archivo": "EJ-001.jpg",
        "categoria": "autentica",
        "fuente": "pilotointerno",
        "licencia": "CC-BY-4.0",
        "ciudad": "Medellin",
        "fecha_captura": "2026-01-01",
        "notas": "sin notas",
        "dataset_version": "ds-2026-09-v1",
        "split": "test",
        "etiqueta_fraude": False,
        "etiqueta_plagio": False,
    }]
    ruta.write_text(json.dumps(payload), encoding="utf-8")
    return ruta


def _escribir_binarios(tmp: Path, nombres: list[str]) -> Path:
    """Crea `tmp/dataset/<nombre>` con bytes sintéticos para cada nombre."""
    carpeta = tmp / "dataset"
    carpeta.mkdir(parents=True, exist_ok=True)
    for nombre in nombres:
        contenido = b"PIXELGUARD-SINTETICO-" + nombre.encode()
        (carpeta / nombre).write_bytes(contenido)
    return carpeta


class TestLeerManifiesto(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_manifiesto_csv_con_categoria_clave(self) -> None:
        ruta = _escribir_manifiesto_csv(self.tmp)
        filas = leer_manifesto(str(ruta))
        self.assertEqual(len(filas), 6)
        for fila in filas:
            self.assertIsInstance(fila, DeclaracionMuestra)

    def test_manifiesto_json(self) -> None:
        ruta = _escribir_manifiesto_json(self.tmp)
        filas = leer_manifesto(str(ruta))
        self.assertEqual(len(filas), 1)
        self.assertEqual(filas[0].nombre_archivo, "EJ-001.jpg")
        self.assertEqual(filas[0].categoria, "autentica")

    def test_manifiesto_inexistente_rechaza(self) -> None:
        with self.assertRaises(MuestraInvalida):
            leer_manifesto(str(self.tmp / "no.csv"))

    def test_manifiesto_extension_invalida(self) -> None:
        ruta = self.tmp / "manifiesto.xml"
        ruta.write_text("<x/>", encoding="utf-8")
        with self.assertRaises(MuestraInvalida):
            leer_manifesto(str(ruta))

    def test_manifiesto_json_no_lista(self) -> None:
        ruta = self.tmp / "manifiesto.json"
        ruta.write_text('{"objeto": "en lugar de array"}', encoding="utf-8")
        with self.assertRaises(MuestraInvalida):
            leer_manifesto(str(ruta))

    def test_manifiesto_csv_categoria_invalida(self) -> None:
        ruta = self.tmp / "manifiesto.csv"
        import csv as _csv
        with open(ruta, "w", encoding="utf-8", newline="") as fh:
            w = _csv.writer(fh)
            w.writerow(["archivo", "categoria", "split", "dataset_version",
                        "licencia", "etiqueta_fraude"])
            w.writerow(["X.jpg", "fantasma", "test", "ds-2026-09-v1",
                        "CC-BY-4.0", "false"])
        with self.assertRaises(MuestraInvalida):
            leer_manifesto(str(ruta))


class TestCalcularIdentidad(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_sha_y_tamano(self) -> None:
        ruta = self.tmp / "img.bin"
        ruta.write_bytes(b"abcdef")
        sha, meta = calcular_identidad(str(ruta))
        self.assertEqual(hashlib.sha256(b"abcdef").hexdigest(), sha)
        self.assertEqual(meta["tamano_bytes"], 6)

    def test_archivo_no_encontrado(self) -> None:
        with self.assertRaises(MuestraInvalida):
            calcular_identidad(str(self.tmp / "missing.jpg"))

    def test_no_carga_bytes_completos(self) -> None:
        # 256 KiB de bytes; calculamos por chunks > 1 lectura y verificamos
        # que el resultado coincida con sha256 directo.
        ruta = self.tmp / "big.bin"
        contenido = bytes(range(256)) * 1024
        ruta.write_bytes(contenido)
        sha, meta = calcular_identidad(str(ruta))
        self.assertEqual(hashlib.sha256(contenido).hexdigest(), sha)
        self.assertEqual(meta["tamano_bytes"], len(contenido))


class TestIncorporarMuestras(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.privada = _escribir_binarios(self.tmp, [
            "EJ-001.jpg", "EJ-002.jpg", "EJ-003.jpg",
        ])

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_incorporacion_sin_binarios_esperando_corpus(self) -> None:
        # Sin binarios en la ruta: el estado debe ser `esperando_corpus` con
        # encontrado=0 y todas las categorías declaradas incompletas.
        ruta = _escribir_manifiesto_csv(self.tmp)
        estado = incorporar_muestras(
            version_id="ds-2026-09-v1",
            manifiesto_ruta=str(ruta),
            ruta_privada="",  # no se busca ningún binario
        )
        self.assertEqual(estado.estado, "esperando_corpus")
        self.assertEqual(estado.cantidad_encontrada, 0)

    def test_incorporar_una_declaracion_con_y_sin_binario(self) -> None:
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        resultado = inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"),
                                       clave_storage="clave-ej-001")
        self.assertEqual(resultado["estado"], "valida")
        self.assertEqual(len(inc.validas), 1)
        self.assertEqual(resultado["clase"], "nueva")
        self.assertEqual(inc.validas[0]["ruta_storage"], "clave-ej-001")

    def test_binario_no_encontrado_se_excluye(self) -> None:
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        decl = DeclaracionMuestra(
            nombre_archivo="FALTA.jpg", categoria="editada",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="valid",
        )
        resultado = inc.incorporar_una(decl, None)
        self.assertEqual(resultado["estado"], "excluida")
        self.assertEqual(resultado["causa"], "binario_no_encontrado")

    def test_sha256_no_coincidente_se_excluye(self) -> None:
        # Crea un binario, declara sha256 distinto → exclusion
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
            sha256="0" * 64,
        )
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        resultado = inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"))
        self.assertEqual(resultado["estado"], "excluida")
        self.assertEqual(resultado["causa"], "sha256_no_coincide")

    def test_duplicado_exacto_entre_dos_muestras(self) -> None:
        # Dos muestras que apuntan al MISMO binario: la primera debe ser
        # válida, la segunda excluida por `duplicado_exacto`.
        mismo_binario = self.privada / "EJ-001.jpg"
        decl_a = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        decl_b = DeclaracionMuestra(
            nombre_archivo="EJ-001_dup.jpg", categoria="duplicada",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        r_a = inc.incorporar_una(decl_a, str(mismo_binario), clave_storage="clave-a")
        r_b = inc.incorporar_una(decl_b, str(mismo_binario), clave_storage="clave-a")
        self.assertEqual(r_a["estado"], "valida")
        self.assertEqual(r_b["estado"], "excluida")
        self.assertEqual(r_b["causa"], "duplicado_exacto")

    def test_distribucion_se_consolida(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-002.jpg", categoria="recaptura",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="valid",
        )
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        inc.incorporar_una(decl, str(self.privada / "EJ-002.jpg"), clave_storage="clave-ej-002")
        self.assertEqual(inc.distribucion["recaptura"]["valida"], 1)
        self.assertEqual(inc.distribucion["recaptura"]["declarada"], 1)

    def test_exclusion_incrementa_encontrada_invariante(self) -> None:
        """`_excluir` debe contar la declaración en `encontrada`.

        Regresión del defecto que violaba el CHECK
        `dataset_distribucion_cantidades` (33_dataset_gobierno.sql):
        `cantidad_valida + cantidad_excluida <= cantidad_encontrada`. Una
        categoría con exclusiones quedaba con `valida + excluida > encontrada`
        porque el camino de exclusión no incrementaba `encontrada`.
        """
        mismo_binario = self.privada / "EJ-001.jpg"

        def _decl(nombre: str) -> DeclaracionMuestra:
            return DeclaracionMuestra(
                nombre_archivo=nombre, categoria="duplicada",
                etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
                fuente="pilotointerno", origen_captura="live",
                dataset_version="ds-2026-09-v1", split="train",
            )

        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        inc.incorporar_una(_decl("EJ-001.jpg"), str(mismo_binario), clave_storage="clave-dup")   # válida
        inc.incorporar_una(_decl("EJ-001_dup.jpg"), str(mismo_binario), clave_storage="clave-dup")  # duplicado
        inc.incorporar_una(_decl("FALTA.jpg"), None)                 # no encontrado

        contadores = inc.distribucion["duplicada"]
        self.assertEqual(contadores["declarada"], 3)
        self.assertEqual(contadores["encontrada"], 3)
        self.assertEqual(contadores["valida"], 1)
        self.assertEqual(contadores["excluida"], 2)
        # El contador de distribución (el que se consolida en
        # `dataset_distribucion`) satisface la invariante del CHECK.
        self.assertEqual(
            contadores["valida"] + contadores["excluida"],
            contadores["encontrada"],
        )
        # `estado()` sigue contando como `encontrada` solo lo incorporado
        # (válidas), alineado con la RPC `dataset_estado_corpus`.
        estado = inc.estado()
        self.assertEqual(estado.cantidad_encontrada, 1)
        self.assertEqual(estado.cantidad_valida, 1)
        self.assertEqual(estado.cantidad_excluida, 2)

    def test_estado_devuelve_incompleto_con_parciales(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-003.jpg", categoria="editada",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="train",
        )
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        inc.incorporar_una(decl, str(self.privada / "EJ-003.jpg"), clave_storage="clave-ej-003")
        self.assertEqual(inc.estado().estado, "incompleto")

    def test_persistir_callback_recibe_la_fila(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        recibidas: list[dict[str, Any]] = []

        def persistir(fila: dict[str, Any]) -> str:
            recibidas.append(fila)
            return "uuid-generado"

        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6,
                                  persistir=persistir)
        inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"), clave_storage="clave-ej-001")
        self.assertEqual(len(recibidas), 1)
        self.assertIn("sha256", recibidas[0])
        self.assertEqual(recibidas[0].get("muestra_id"), "uuid-generado")

    def test_persistir_callback_conserva_etiquetas_recaptura(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="recaptura",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
            etiquetas_recaptura=EtiquetasRecaptura(
                dispositivo_captura="telefono",
                artefactos=["moire", "reflejo"],
            ),
        )
        recibidas: list[dict[str, Any]] = []
        inc = IncorporadorMuestras(
            version_id="ds-2026-09-v1", cantidad_objetivo=6,
            persistir=recibidas.append,
        )
        inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"), clave_storage="clave-ej-001")
        self.assertEqual(
            recibidas[0]["etiquetas_recaptura"],
            {"dispositivo_captura": "telefono", "artefactos": ["moire", "reflejo"]},
        )

    def test_persistir_callback_conserva_etiquetas_splicing(self) -> None:
        """CA-pixelguard-splicing-benchmark-oficial: la anotación viaja al dict."""
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-003.jpg", categoria="editada",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="train",
            etiquetas_splicing=EtiquetasSplicing(
                tipo="splicing", semilla=0,
                zona=ZonaNormalizada(x=0.1, y=0.2, ancho=0.3, alto=0.4),
                origen_dato="real",
            ),
        )
        recibidas: list[dict[str, Any]] = []
        inc = IncorporadorMuestras(
            version_id="ds-2026-09-v1", cantidad_objetivo=6,
            persistir=recibidas.append,
        )
        inc.incorporar_una(decl, str(self.privada / "EJ-003.jpg"), clave_storage="clave-ej-003")
        etiquetas = recibidas[0]["etiquetas_splicing"]
        self.assertEqual(etiquetas["tipo"], "splicing")
        self.assertEqual(etiquetas["zona"]["ancho"], 0.3)
        self.assertEqual(etiquetas["origen_dato"], "real")

    def test_persistir_callback_conserva_edicion_sitio(self) -> None:
        """La edición en el sitio viaja al dict como categoría propia."""
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-004.jpg", categoria="editada",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="train",
            etiquetas_splicing=EtiquetasSplicing(
                tipo="edicion_sitio", metodo=METODO_EDICION_SITIO_MANUAL, semilla=0,
                zona=ZonaNormalizada(x=0.1, y=0.2, ancho=0.3, alto=0.4),
                variante="sin_variante", origen_dato="real",
            ),
        )
        recibidas: list[dict[str, Any]] = []
        inc = IncorporadorMuestras(
            version_id="ds-2026-09-v1", cantidad_objetivo=6,
            persistir=recibidas.append,
        )
        inc.incorporar_una(decl, str(self.privada / "EJ-003.jpg"), clave_storage="clave-ej-004")
        etiquetas = recibidas[0]["etiquetas_splicing"]
        self.assertEqual(etiquetas["tipo"], "edicion_sitio")
        self.assertEqual(etiquetas["metodo"], METODO_EDICION_SITIO_MANUAL)
        self.assertEqual(etiquetas["origen_dato"], "real")

    def test_sin_etiquetas_splicing_es_none(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        recibidas: list[dict[str, Any]] = []
        inc = IncorporadorMuestras(
            version_id="ds-2026-09-v1", cantidad_objetivo=6,
            persistir=recibidas.append,
        )
        inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"), clave_storage="clave-ej-001")
        self.assertIsNone(recibidas[0]["etiquetas_splicing"])

    def test_actualizar_distribucion_se_llama_en_consolidar(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-002.jpg", categoria="recaptura",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="valid",
        )
        actualizaciones: list[dict[str, Any]] = []

        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6,
                                  actualizar_distribucion=actualizaciones.append)
        inc.incorporar_una(decl, str(self.privada / "EJ-002.jpg"), clave_storage="clave-ej-002")
        inc.consolidar()
        self.assertTrue(len(actualizaciones) >= 1)
        rec = actualizaciones[0]
        self.assertEqual(rec["version_id"], "ds-2026-09-v1")
        self.assertEqual(rec["categoria"], "recaptura")

    def test_sin_clave_storage_se_excluye_binario_no_subido(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        resultado = inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"))
        self.assertEqual(resultado["estado"], "excluida")
        self.assertEqual(resultado["causa"], "binario_no_subido")
        self.assertEqual(inc.validas, [])

    def test_tamano_excede_limite_no_se_incorpora(self) -> None:
        ruta = self.tmp / "grande.jpg"
        ruta.write_bytes(b"x" * 100)
        decl = DeclaracionMuestra(
            nombre_archivo="grande.jpg", categoria="editada",
            etiqueta_fraude=True, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="train",
        )
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6,
                                   limite_bytes=10)
        resultado = inc.incorporar_una(decl, str(ruta), clave_storage="clave-grande")
        self.assertEqual(resultado["estado"], "excluida")
        self.assertEqual(resultado["causa"], "tamano_excede_limite")
        self.assertEqual(inc.validas, [])
        self.assertEqual(inc.excluidas[0].get("tamano_bytes"), 100)

    def test_clase_nueva_sin_reutilizacion(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        inc = IncorporadorMuestras(version_id="ds-2026-09-v1", cantidad_objetivo=6)
        resultado = inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"),
                                       clave_storage="clave")
        self.assertEqual(resultado["clase"], "nueva")

    def test_clase_reutilizada_con_identidad_previa(self) -> None:
        ruta = str(self.privada / "EJ-001.jpg")
        sha = hashlib.sha256(Path(ruta).read_bytes()).hexdigest()
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        inc = IncorporadorMuestras(
            version_id="ds-2026-09-v1", cantidad_objetivo=6,
            identidades_previas={(sha, "autentica", "EJ-001.jpg")})
        resultado = inc.incorporar_una(decl, ruta, clave_storage=sha, reutilizada=True)
        self.assertEqual(resultado["clase"], "reutilizada")

    def test_clase_duplicado_contenido_existente_con_otra_identidad(self) -> None:
        decl = DeclaracionMuestra(
            nombre_archivo="EJ-001.jpg", categoria="autentica",
            etiqueta_fraude=False, etiqueta_plagio=False, licencia="CC-BY-4.0",
            fuente="pilotointerno", origen_captura="live",
            dataset_version="ds-2026-09-v1", split="test",
        )
        inc = IncorporadorMuestras(
            version_id="ds-2026-09-v1", cantidad_objetivo=6,
            identidades_previas={("0" * 64, "autentica", "otro.jpg")})
        resultado = inc.incorporar_una(decl, str(self.privada / "EJ-001.jpg"),
                                       clave_storage="clave", reutilizada=True)
        self.assertEqual(resultado["clase"], "duplicado_contenido_existente")


class TestConsultarEstado(unittest.TestCase):
    def test_sin_datos_devuelve_esperando_corpus(self) -> None:
        estado = consultar_estado_corpus("ds-2026-09-v1", cantidad_objetivo=45)
        self.assertEqual(estado.estado, "esperando_corpus")
        self.assertEqual(estado.cantidad_esperada, 45)

    def test_con_muestras_reparte_categorias(self) -> None:
        muestras = [
            {"categoria": "autentica", "split": "test"},
            {"categoria": "editada", "split": "train"},
        ]
        estado = consultar_estado_corpus(
            "ds-2026-09-v1", cantidad_objetivo=6, muestras=muestras
        )
        self.assertEqual(estado.cantidad_encontrada, 2)
        self.assertEqual(estado.estado, "incompleto")

    def test_valida_todas_las_6_categorias_y_objetivo(self) -> None:
        muestras = []
        for cat in ("autentica", "recaptura", "editada", "ia_generada",
                    "duplicada", "adversarial"):
            # 8 muestras por cat para alcanzar 48 ≥ 45
            for split in ("train", "valid", "test"):
                muestras.append({"categoria": cat, "split": split})
        estado = consultar_estado_corpus(
            "ds-2026-09-v1", cantidad_objetivo=6, muestras=muestras
        )
        self.assertEqual(estado.estado, "listo")
        self.assertEqual(estado.categorias_incompletas, [])
        self.assertEqual(estado.particiones_incompletas, [])


class TestExcluirMuestra(unittest.TestCase):
    def test_causa_normalizada(self) -> None:
        excluciones: dict[str, str] = {}
        r = excluir_muestra("m1", "binario_no_encontrado", excluciones)
        self.assertEqual(r["causa"], "binario_no_encontrado")
        self.assertEqual(excluciones["m1"], "binario_no_encontrado")

    def test_causa_fuera_de_whitelist_a_excluida(self) -> None:
        r = excluir_muestra("m1", "una_causa_desconocida")
        self.assertEqual(r["causa"], "excluida")

    def test_whitelist_cubre_las_causas_canónicas(self) -> None:
        # Estas son las invariantes que el flujo de retención puede mostrar en
        # cualquier reporte. Si una causa falta, la búsqueda por esa causa
        # silenciosamente devuelve 0: el contrato se rompe sin ruido.
        self.assertIn("duplicado_exacto", CAUSAS_EXCLUSION)
        self.assertIn("binario_no_encontrado", CAUSAS_EXCLUSION)
        self.assertIn("sha256_no_coincide", CAUSAS_EXCLUSION)
        self.assertIn("tamano_excede_limite", CAUSAS_EXCLUSION)
        self.assertIn("binario_no_subido", CAUSAS_EXCLUSION)


if __name__ == "__main__":
    unittest.main()


class TestVariantesIAGenerada(unittest.TestCase):
    """CA8: `variantes` es un campo opcional y cerrado del manifiesto."""

    def _manifesto(self, tmp: Path, variantes: str) -> Path:
        ruta = tmp / "manifiesto.csv"
        ruta.write_text(
            "id,archivo,sha256,categoria_fraude,fuente,licencia,ciudad,fecha_captura,"
            "split,dataset_version,variantes,notas\n"
            f"IA-1,ia1.jpg,{SHA_VALIDO},generada_ia,pilotointerno,CC-BY-4.0,Bogota,"
            f"2026-01-01,test,ds-2026-09-v1,{variantes},muestra ia\n",
            encoding="utf-8",
        )
        return ruta

    def test_variantes_se_parsean(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            declaraciones = leer_manifesto(str(self._manifesto(Path(tmp), "recompresion|recaptura")))
        self.assertEqual(declaraciones[0].variantes, ["recompresion", "recaptura"])

    def test_variante_desconocida_rechaza(self) -> None:
        from pydantic import ValidationError as PydanticValidationError

        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises((MuestraInvalida, PydanticValidationError)):
                leer_manifesto(str(self._manifesto(Path(tmp), "inventada")))
