"""Tests del motor de benchmark y generador de reportes de PixelGuard."""

from __future__ import annotations

import unittest

from qtpillo_pixelguard.dataset import (
    CorpusNoAccesible,
    DatasetError,
    sanear_reporte_benchmark,
)
from qtpillo_worker.benchmark import (
    TIPOS_VARIANTE,
    ejecutar_benchmark,
    evaluar_candidato,
    generar_reporte,
    limpiar_copias_temporales,
    verificar_corpus_accesible,
)


# Candidato sintético que acierta siempre con la categoría real.
def _candidato_perfecto(nombre: str = "perfecto") -> dict:
    def procesar(binario: bytes, muestra: dict) -> dict:
        # Acierta prediciendo la categoría real siempre.
        return {
            "categoria_predicha": muestra.get("categoria", "autentica"),
            "confianza": 0.97,
            "costo_usd": 0.0,
        }
    return {"nombre": nombre, "tipo": "local", "procesar": procesar}


def _candidato_abstencion(nombre: str = "abstencion") -> dict:
    def procesar(binario: bytes, muestra: dict) -> dict:
        return {"categoria_predicha": "", "confianza": 0.0}
    return {"nombre": nombre, "tipo": "local", "procesar": procesar}


def _candidato_error(nombre: str = "errores") -> dict:
    def procesar(binario: bytes, muestra: dict) -> dict:
        raise RuntimeError("fallo controlado")
    return {"nombre": nombre, "tipo": "local", "procesar": procesar}


def _candidato_falso_negativo(nombre: str = "falso_negativo") -> dict:
    def procesar(binario: bytes, muestra: dict) -> dict:
        # Siempre predice autentica: en categorias fraudulentas = falso negativo
        return {"categoria_predicha": "autentica", "confianza": 0.5}
    return {"nombre": nombre, "tipo": "local", "procesar": procesar}


def _muestra(cid: str, categoria: str, split: str = "test",
              evidencia_id: str = "f00d", ruta_storage: str = "privada/privada.jpg") -> dict:
    return {
        "id": cid,
        "categoria": categoria,
        "split": split,
        "dataset_version": "ds-2026-09-v1",
        "evidencia_id": evidencia_id,
        "ruta_storage": ruta_storage,
        "placa_esperada": "ABC123",
        "coordenadas": [4.5, -74.1],
        "bytes_binario": b"\xff\xd8\x00\x00",
    }


class _StorageMock:
    """Storage mock mínimo para las pruebas con bucket privado."""

    def __init__(self, *, disponible: bool = True, eliminar_ok: bool = True) -> None:
        self.disponible = disponible
        self.eliminar_ok = eliminar_ok
        self.eliminaciones: list[dict[str, str]] = []
        self.verificaciones: list[dict[str, str]] = []

    def comprobar_disponibilidad(self) -> bool:
        return self.disponible

    def eliminar_copia_temporal(self, muestra_id: str, bucket: str) -> bool:
        self.eliminaciones.append({"muestra_id": muestra_id, "bucket": bucket})
        if not self.eliminar_ok:
            return False
        self.verificaciones.append({"muestra_id": muestra_id, "bucket": bucket})
        return True

    def verificar_autorizacion(self, _proveedor_id: str) -> object:
        # Sin proveedor configurado: el candidato remoto queda en abstención.
        return None


class TestEvaluarCandidato(unittest.TestCase):
    def test_acierto_categoria_real(self) -> None:
        muestra = _muestra("m1", "autentica")
        candidato = _candidato_perfecto("c1")
        r = evaluar_candidato(candidato, muestra, b"\xff\xd8\xff")
        self.assertEqual(r.decision, "acierto")
        self.assertAlmostEqual(r.confianza, 0.97)

    def test_falso_negativo_predice_autentica_en_recaptura(self) -> None:
        muestra = _muestra("m1", "recaptura")
        candidato = _candidato_falso_negativo()
        r = evaluar_candidato(candidato, muestra, b"")
        self.assertEqual(r.decision, "falso_negativo")

    def test_falso_positivo_predice_fraude_en_autentica(self) -> None:
        muestra = _muestra("m1", "autentica")
        def procesar(b, m):
            return {"categoria_predicha": "editada", "confianza": 0.5}
        c = {"nombre": "c", "tipo": "local", "procesar": procesar}
        r = evaluar_candidato(c, muestra, b"")
        self.assertEqual(r.decision, "falso_positivo")

    def test_abstencion_sin_prediccion(self) -> None:
        muestra = _muestra("m1", "autentica")
        candidato = _candidato_abstencion()
        r = evaluar_candidato(candidato, muestra, b"")
        self.assertEqual(r.decision, "abstencion")

    def test_error_no_explota(self) -> None:
        muestra = _muestra("m1", "autentica")
        candidato = _candidato_error()
        r = evaluar_candidato(candidato, muestra, b"")
        self.assertEqual(r.decision, "error")

    def test_sin_callable_abstencion(self) -> None:
        muestra = _muestra("m1", "autentica")
        c = {"nombre": "fantasma", "tipo": "local"}
        r = evaluar_candidato(c, muestra, b"")
        self.assertEqual(r.decision, "abstencion")


class TestVerificarCorpus(unittest.TestCase):
    def test_corpus_sin_muestras_rechaza(self) -> None:
        with self.assertRaises(CorpusNoAccesible):
            verificar_corpus_accesible("ds-2026-09-v1")

    def test_corpus_sin_version_relacionada_rechaza(self) -> None:
        with self.assertRaises(CorpusNoAccesible):
            verificar_corpus_accesible(
                "ds-2026-09-v1",
                muestras=[{"dataset_version": "ds-anterior", "split": "test"}])

    def test_corpus_accesible_con_muestras(self) -> None:
        ok = verificar_corpus_accesible(
            "ds-2026-09-v1",
            muestras=[{"dataset_version": "ds-2026-09-v1", "split": "test"}])
        self.assertTrue(ok)

    def test_storage_no_disponible_rechaza(self) -> None:
        storage = _StorageMock(disponible=False)
        with self.assertRaises(CorpusNoAccesible):
            verificar_corpus_accesible(
                "ds-2026-09-v1", storage=storage,
                muestras=[{"dataset_version": "ds-2026-09-v1", "split": "test"}])


class TestGenerarReporte(unittest.TestCase):
    def test_sin_resultados_estado_incompleto(self) -> None:
        candidatos = [_candidato_perfecto()]
        r = generar_reporte(
            version_id="ds-2026-09-v1",
            resultados=[],
            candidatos=candidatos,
            particion="test",
            semilla=42,
        )
        self.assertEqual(r.estado, "incompleto")
        self.assertEqual(r.candidatos[0].muestras_procesadas, 0)

    def test_precision_recall_calculados(self) -> None:
        from qtpillo_worker.benchmark import ResultadoMuestra
        resultados = [
            ResultadoMuestra(
                candidato="p", muestra_id="m1",
                decision="acierto", confianza=0.9,
                tiempo_ms=10.0, categoria_real="autentica",
                categoria_predicha="autentica"),
            ResultadoMuestra(
                candidato="p", muestra_id="m2",
                decision="falso_positivo", confianza=0.6,
                tiempo_ms=10.0, categoria_real="autentica",
                categoria_predicha="recaptura"),
        ]
        candidatos = [{
            "nombre": "p", "tipo": "local",
            "procesar": lambda b, m: {
                "categoria_predicha": m.get("categoria"),
                "confianza": 0.5,
            },
        }]
        r = generar_reporte(
            version_id="ds-2026-09-v1",
            resultados=resultados,
            candidatos=candidatos,
            particion="test",
            semilla=42,
        )
        m = r.candidatos[0]
        self.assertEqual(m.aciertos, 1)
        self.assertEqual(m.falsos_positivos, 1)
        # precision = 1 / (1 + 1) = 0.5
        self.assertAlmostEqual(m.precision, 0.5)
        # recall sin falsos negativos = 1 / 1 = 1
        self.assertAlmostEqual(m.recall, 1.0)


class TestEjecutarBenchmark(unittest.TestCase):
    def test_ejecucion_con_corporus_sintetico(self) -> None:
        muestras = [
            _muestra("m1", "autentica", "test"),
            _muestra("m2", "recaptura", "test"),
            _muestra("m3", "editada", "test"),
            _muestra("m4", "ia_generada", "test"),
            _muestra("m5", "duplicada", "test"),
            _muestra("m6", "adversarial", "test"),
        ]
        candidatos = [_candidato_perfecto()]
        r = ejecutar_benchmark(
            "ds-2026-09-v1",
            candidatos,
            particion="test",
            muestras=muestras,
        )
        self.assertEqual(r.estado, "completo")
        self.assertTrue(r.mvp)

    def test_ejecucion_particion_invalida_rechaza(self) -> None:
        with self.assertRaises(DatasetError):
            ejecutar_benchmark(
                "ds-2026-09-v1", [_candidato_perfecto()],
                particion="produccion",
                muestras=[_muestra("m1", "autentica")],
            )

    def test_ejecucion_sin_muestras_rechaza(self) -> None:
        with self.assertRaises(CorpusNoAccesible):
            ejecutar_benchmark(
                "ds-2026-09-v1", [_candidato_perfecto()],
                particion="test",
                muestras=[],
            )

    def test_reporte_saneado_no_revela_evidencia_o_ruta(self) -> None:
        muestras = [_muestra("m1", "autentica")]
        candidatos = [_candidato_perfecto()]
        r = ejecutar_benchmark(
            "ds-2026-09-v1",
            candidatos,
            particion="test",
            muestras=muestras,
        )
        blob = r.model_dump_json()
        # Por construcción, el reporte NO debe contener evidencia_id,
        # ruta_storage, placa o coordenadas. Estos los puso el test en la
        # muestra aguas arriba; el motor debe eliminarlos antes de emitir.
        for clave in ("evidencia_id", "ruta_storage", "placa_esperada",
                       "coordenadas"):
            self.assertNotIn(clave, blob)

    def test_tipos_variante_definidos(self) -> None:
        self.assertEqual(
            TIPOS_VARIANTE,
            ("recompresion", "redimensionado", "edicion_convencional", "recaptura"),
        )


class TestLimpiarCopias(unittest.TestCase):
    def test_limpieza_sin_transferencias_true(self) -> None:
        self.assertTrue(limpiar_copias_temporales([], _StorageMock()))

    def test_limpieza_exitosa(self) -> None:
        storage = _StorageMock(eliminar_ok=True)
        transferencias = [{"muestra_id": "m1", "bucket": "dataset"}]
        self.assertTrue(limpiar_copias_temporales(transferencias, storage))
        self.assertEqual(len(storage.eliminaciones), 1)
        self.assertEqual(len(storage.verificaciones), 1)

    def test_limpieza_parcial_rechaza(self) -> None:
        storage = _StorageMock(eliminar_ok=False)
        transferencias = [{"muestra_id": "m1", "bucket": "dataset"}]
        with self.assertRaises(DatasetError):
            limpiar_copias_temporales(transferencias, storage)


if __name__ == "__main__":
    unittest.main()
