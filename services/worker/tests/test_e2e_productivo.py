import unittest

from qtpillo_worker.adaptadores.persistencia import MemoriaRepositorio
from qtpillo_worker.adaptadores.storage import AlmacenDerivadas


class TestAceptacionProductiva(unittest.TestCase):
    def test_storage_exige_auditoria_y_confirmacion(self):
        storage = AlmacenDerivadas()
        with self.assertRaises(Exception):
            storage.descargar_origen("00000000-0000-4000-8000-000000000001")
        storage.registrar_acceso("00000000-0000-4000-8000-000000000001", "analisis")
        arte = storage.escribir_derivada("00000000-0000-4000-8000-000000000001", "miniatura", b"x")
        self.assertFalse(storage.esta_persistida(arte["ruta_storage"]))

    def test_repositorio_expone_idempotencia(self):
        repo = MemoriaRepositorio()
        self.assertFalse(repo.ya_persistido("analisis"))
