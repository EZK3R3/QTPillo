import unittest

from qtpillo_pixelguard.perfil import cargar_perfil
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.orquestacion.analisis import procesar_corrida

from test_frontera_pixelguard import perfil, resultado_valido, trabajo_base


class Cursor:
    def __init__(self, fallo=False):
        self.sentencias = []
        self.fallo = fallo

    def execute(self, sql, params):
        if self.fallo:
            raise RuntimeError("fallo de fase")
        self.sentencias.append((sql, params))

    def close(self):
        pass


class Conexion:
    def __init__(self, fallo=False):
        self.cursor_falso = Cursor(fallo)
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        pass


class TestCaminosCompuestosProductivo(unittest.TestCase):
    def test_callback_compuesto_liga_persistencia_y_no_completa_si_falla(self):
        p = perfil()
        resultado = resultado_valido(p)
        llamadas = []
        def persistir(_resultado, _trabajo, _perfil):
            llamadas.append("persistir")
            raise RuntimeError("postgres no disponible")

        decision = procesar_corrida({
            "tomar_analisis": lambda: trabajo_base(),
            "perfil_por_id": lambda _id: p,
            "registrar_acceso": lambda *_args: None,
            "descargar_origen": lambda _ids: [],
            "buscar_vecinos": lambda _ids: [],
            "llamar_pixelguard": lambda *_args: resultado,
            "validar": lambda *_args, **_kwargs: None,
            "persistir": persistir,
            "completar": lambda _id: llamadas.append("completar"),
            "reintentar": lambda *_args: None,
            "marcar_incompleto": lambda *_args: None,
        })

        self.assertEqual(decision.accion, "reintentar_analisis")
        self.assertEqual(llamadas, ["persistir"])

    def test_perfil_sql_se_normaliza_y_conserva_clave(self):
        bruto = {
            **_test_perfil_dict(),
            "clave": "perfil-2026-09-v1",
        }
        normalizado = cargar_perfil(bruto)
        self.assertEqual(normalizado.clave, "perfil-2026-09-v1")

    def test_schema_v3_proyecta_senales_con_detalle(self):
        p = perfil()
        resultado = resultado_valido(p)
        conexiones = []
        repo = PostgresRepositorio("postgres://test", connect=lambda _url: conexiones.append(Conexion()) or conexiones[-1])
        repo.persistir_resultado(resultado, trabajo_base(), p)
        score_sql = conexiones[-1].cursor_falso.sentencias[0][1][-1]
        self.assertIn('"detalle"', score_sql)

    def test_fallo_de_fase_conserva_commits_previos_y_hace_rollback(self):
        p = perfil()
        conexiones = []

        def connect(_url):
            # Señales + scores por evidencia comparten fase (D3): la séptima fase
            # de antes pasa a ser la sexta (índice 5) del score global.
            conexion = Conexion(fallo=len(conexiones) == 5)
            conexiones.append(conexion)
            return conexion

        repo = PostgresRepositorio("postgres://test", connect=connect)
        with self.assertRaises(RuntimeError):
            repo.persistir_resultado(resultado_valido(p), trabajo_base(), p)
        self.assertEqual([c.commits for c in conexiones[:5]], [1] * 5)
        self.assertEqual(conexiones[5].rollbacks, 1)

    def test_fallo_de_persistencia_embeddings_es_transitorio_y_saneado(self):
        repo = PostgresRepositorio(
            "postgres://test", connect=lambda _url: Conexion(fallo=True)
        )
        with self.assertRaises(RuntimeError) as raised:
            repo.escribir_embeddings(
                "analisis", [{"evidencia_id": "e", "modelo_id": "m",
                               "perfil_id": "p", "revision_modelo": "r",
                               "embedding": [0.0] * 768}],
            )
        self.assertEqual(raised.exception.codigo, "postgres_io")
        self.assertTrue(raised.exception.reintentable)
        self.assertEqual(str(raised.exception), "postgres_io")

    def test_repetir_callback_es_idempotente_por_upsert(self):
        p = perfil()
        conexiones = []
        repo = PostgresRepositorio("postgres://test", connect=lambda _url: conexiones.append(Conexion()) or conexiones[-1])
        resultado = resultado_valido(p)
        repo.persistir_resultado(resultado, trabajo_base(), p)
        repo.persistir_resultado(resultado, trabajo_base(), p)
        # Seis fases por corrida (señales + scores por evidencia comparten una).
        self.assertEqual(len(conexiones), 12)
        self.assertTrue(all(c.commits == 1 for c in conexiones))


def _test_perfil_dict():
    from test_frontera_contractual import perfil_valido
    return perfil_valido()


if __name__ == "__main__":
    unittest.main()
