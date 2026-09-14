"""Tests del retiro coordinado: originales, derivados y constancia."""

from __future__ import annotations

import unittest
from typing import Any, Callable, Optional

from qtpillo_pixelguard.dataset import DatasetError, RetiroIncompleto, VersionIncompleta
from qtpillo_worker.retiro import (
    DERIVADOS_VINCULABLES,
    RESULTADOS_CONSERVADOS,
    aplicar_retencion,
    crear_constancia_retiro,
    eliminar_derivados_vinculables,
    retirar_muestra,
    verificar_eliminacion,
)

SHA_VALIDO = "a" * 64


class _StorageOk:
    """Storage que tiene éxito en TODAS las operaciones."""

    def eliminar_objeto(self, bucket: str, muestra_id: str) -> bool:
        return True

    def eliminar_derivada(self, muestra_id: str, tipo_derivada: str) -> bool:
        return True


class _StorageSinOriginal:
    """Storage sin método eliminar_objeto: el retiro debe fallar."""

    def eliminar_derivada(self, muestra_id: str, tipo_derivada: str) -> bool:
        return True


class _StorageDerivadoFalla:
    """Original OK; un derivado específico falla."""

    def __init__(self, tipo_falla: str = "embedding") -> None:
        self.tipo_falla = tipo_falla

    def eliminar_objeto(self, bucket: str, muestra_id: str) -> bool:
        return True

    def eliminar_derivada(self, muestra_id: str, tipo_derivada: str) -> bool:
        return tipo_derivada != self.tipo_falla


class TestEliminarDerivados(unittest.TestCase):
    def test_storage_elimina_todos(self) -> None:
        e = eliminar_derivados_vinculables("m1", storage=_StorageOk())
        self.assertEqual(len(e), len(DERIVADOS_VINCULABLES))
        for tipo in DERIVADOS_VINCULABLES:
            self.assertIn(tipo, e)

    def test_callable_personalizado(self) -> None:
        def cb(muestra_id: str, tipo: str) -> bool:
            return tipo.startswith("mapa") or tipo.startswith("procedencia")
        e = eliminar_derivados_vinculables("m1", eliminador=cb)
        self.assertIn("mapa_forense", e)
        self.assertIn("procedencia", e)
        self.assertNotIn("embedding", e)

    def test_muestra_id_vacio_rechaza(self) -> None:
        with self.assertRaises(RetiroIncompleto):
            eliminar_derivados_vinculables("")


class TestConstancia(unittest.TestCase):
    def test_constancia_sin_datos_sensibles(self) -> None:
        c = crear_constancia_retiro("m1", ["original", "mapa_forense"])
        # La constancia NO debe contener la clave 'imagen', 'placa', 'coordenadas'.
        for clave in ("imagen", "placa", "coordenadas", "bytes", "ruta"):
            self.assertNotIn(clave, c)
        self.assertEqual(c["muestra_id"], "m1")
        self.assertIn("original", c["derivados_eliminados"])

    def test_constancia_con_sha256_valido(self) -> None:
        c = crear_constancia_retiro("m1", ["original"], sha256_referencial=SHA_VALIDO)
        self.assertEqual(c["sha256_referencial"], SHA_VALIDO)

    def test_constancia_con_sha_invalido_se_redacta(self) -> None:
        c = crear_constancia_retiro("m1", ["original"], sha256_referencial="abc")
        self.assertIsNone(c["sha256_referencial"])

    def test_constancia_muestra_vacia(self) -> None:
        with self.assertRaises(RetiroIncompleto):
            crear_constancia_retiro("", [])


class TestAplicarRetencion(unittest.TestCase):
    def test_plazo_cero_es_inmediato(self) -> None:
        r = aplicar_retencion("ds-2026-09-v1", 0)
        self.assertEqual(r["modo"], "inmediato")
        self.assertIsNone(r["programada_para"])

    def test_plazo_positivo_es_programado(self) -> None:
        r = aplicar_retencion("ds-2026-09-v1", 30)
        self.assertEqual(r["modo"], "programado")
        self.assertEqual(r["plazo_productivo_dias"], 30)
        self.assertIsNotNone(r["programada_para"])

    def test_plazo_negativo_rechaza(self) -> None:
        with self.assertRaises(DatasetError):
            aplicar_retencion("v", -1)

    def test_produccion_sin_plazo_rechaza(self) -> None:
        with self.assertRaises(DatasetError):
            aplicar_retencion("v", 0, produccion=True)


class TestRetirarMuestra(unittest.TestCase):
    def test_retiro_completo(self) -> None:
        r = retirar_muestra(
            version_id="0" * 32 + "1111",
            muestra_id="0" * 32 + "2222",
            retirado_por="0" * 32 + "abcd",
            storage=_StorageOk(),
            plazo_productivo_dias=0,
            sha256_referencial=SHA_VALIDO,
        )
        self.assertIn("original", r.derivados_eliminados)
        # Verificación: true si todos los derivados se eliminaron.
        self.assertTrue(r.eliminacion_verificada)
        # Constancia con sha referencial.
        self.assertEqual(r.constancia["sha256_referencial"], SHA_VALIDO)

    def test_retiro_sin_storage_elimina_objeto_falla(self) -> None:
        with self.assertRaises(RetiroIncompleto):
            retirar_muestra(
                version_id="0" * 32 + "1111",
                muestra_id="0" * 32 + "2222",
                retirado_por="0" * 32 + "abcd",
                storage=None,
            )

    def test_retiro_sin_metodo_eliminar_objeto(self) -> None:
        with self.assertRaises(RetiroIncompleto):
            retirar_muestra(
                version_id="0" * 32 + "1111",
                muestra_id="0" * 32 + "2222",
                retirado_por="0" * 32 + "abcd",
                storage=_StorageSinOriginal(),
            )

    def test_retiro_con_derivado_falla_marca_como_parcial(self) -> None:
        # El ORIGINAL sigue eliminándose; pero `embedding` falla. La verificación
        # global queda FALSE porque quedaron vinculados sin eliminar.
        r = retirar_muestra(
            version_id="0" * 32 + "1111",
            muestra_id="0" * 32 + "2222",
            retirado_por="0" * 32 + "abcd",
            storage=_StorageDerivadoFalla(tipo_falla="embedding"),
        )
        self.assertFalse(r.eliminacion_verificada)
        self.assertIn("original", r.derivados_eliminados)
        self.assertNotIn("embedding", r.derivados_eliminados)

    def test_retiro_version_vacia(self) -> None:
        with self.assertRaises(VersionIncompleta):
            retirar_muestra(
                version_id="",
                muestra_id="0" * 32 + "2222",
                retirado_por="0" * 32 + "abcd",
                storage=_StorageOk(),
            )

    def test_retiro_retirado_por_vacio(self) -> None:
        with self.assertRaises(RetiroIncompleto):
            retirar_muestra(
                version_id="0" * 32 + "1111",
                muestra_id="0" * 32 + "2222",
                retirado_por="",
                storage=_StorageOk(),
            )

    def test_constancia_no_revela_binario_o_placa(self) -> None:
        r = retirar_muestra(
            version_id="0" * 32 + "1111",
            muestra_id="0" * 32 + "2222",
            retirado_por="0" * 32 + "abcd",
            storage=_StorageOk(),
        )
        dump = r.model_dump_json()
        for clave in ("imagen", "placa", "coordenadas", "bytes"):
            self.assertNotIn(clave, dump)


class TestVerificarEliminacion(unittest.TestCase):
    def test_sin_estado_retorna_true(self) -> None:
        self.assertTrue(verificar_eliminacion("m1"))

    def test_con_estado_restantes(self) -> None:
        estado = {"m1": [], "m2": ["embedding"]}
        self.assertTrue(verificar_eliminacion("m1", estado=estado))
        self.assertFalse(verificar_eliminacion("m2", estado=estado))

    def test_id_vacio_retorna_false(self) -> None:
        self.assertFalse(verificar_eliminacion(""))


class TestConstantes(unittest.TestCase):
    def test_derivados_incluye_lista_canonica(self) -> None:
        # La lista de derivados BORRABLES en el retiro incluye los 5 + extras
        # útiles para PixelGuard. Si alguien añade un derivado nuevo que NO
        # está en esta lista, el retiro lo conserva: el contrato debe
        # actualizarse explícitamente.
        for tipo in ("mapa_forense", "huella_perceptual", "vector_similitud",
                     "metadatos_saneados", "procedencia"):
            self.assertIn(tipo, DERIVADOS_VINCULABLES)

    def test_resultados_conservados_son_metricas(self) -> None:
        self.assertIn("v_metricas_fraude", RESULTADOS_CONSERVADOS)
        self.assertIn("v_cobertura_metricas", RESULTADOS_CONSERVADOS)


if __name__ == "__main__":
    unittest.main()
