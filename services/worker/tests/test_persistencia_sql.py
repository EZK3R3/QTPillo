import unittest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio


class CursorFalso:
    def __init__(self):
        self.sentencias = []

    def execute(self, sql, params):
        self.sentencias.append((sql, params))


class ConexionFalsa:
    def __init__(self):
        self.cursor_falso = CursorFalso()
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1


class TestRepositorioSQL(unittest.TestCase):
    def setUp(self):
        self.conexiones = []

        def connect(_url):
            conexion = ConexionFalsa()
            self.conexiones.append(conexion)
            return conexion

        self.repo = PostgresRepositorio("postgres://test", connect=connect)

    def test_cada_fase_confirma_su_transaccion_y_es_idempotente(self):
        aid = "00000000-0000-4000-8000-000000000001"
        self.repo.escribir_etapas(aid, [])
        self.repo.escribir_contexto(aid, "simulado")
        self.repo.escribir_derivadas(aid, [])
        self.repo.escribir_embeddings(aid, [])
        self.repo.escribir_senales(aid, [])
        self.repo.escribir_scores_evidencia(aid, [])
        self.repo.escribir_etapas(aid, [])

        self.assertEqual([c.commits for c in self.conexiones], [1] * 7)
        self.assertTrue(any("on conflict" in sql.lower() for c in self.conexiones for sql, _ in c.cursor_falso.sentencias))

    def test_fallo_de_fase_hace_rollback_y_no_commit(self):
        with self.assertRaises(ValueError):
            self.repo.escribir_embeddings("analisis", [{"evidencia_id": "e", "modelo_id": "m", "embedding": [1]}])
        self.assertEqual(self.conexiones[0].commits, 0)
        self.assertEqual(self.conexiones[0].rollbacks, 1)


if __name__ == "__main__":
    unittest.main()
