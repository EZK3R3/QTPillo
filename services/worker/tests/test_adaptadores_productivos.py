import io
import unittest
from contextlib import redirect_stderr, redirect_stdout

from qtpillo_worker.config import ConfiguracionInvalida, cargar_configuracion
from qtpillo_worker.adaptadores.postgres import PostgresWorker


class TestConfig(unittest.TestCase):
    def setUp(self):
        self.env = {"QTPILLO_WORKER_ID": "worker-1", "QTPILLO_DATABASE_URL": "postgres://db",
                    "SUPABASE_URL": "https://storage.test", "SUPABASE_SERVICE_ROLE_KEY": "secret"}

    def test_config_no_expone_secretos(self):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            cfg = cargar_configuracion(self.env)
        self.assertNotIn("secret", repr(cfg))

    def test_rechaza_faltante_y_limite(self):
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion({k: v for k, v in self.env.items() if k != "QTPILLO_DATABASE_URL"})
        self.env["WORKER_HEARTBEAT_INTERVAL_S"] = "600"
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion(self.env)


class _Cursor:
    description = [("analisis_id",), ("intento",)]
    def __init__(self): self.executed = None
    def execute(self, sql, params): self.executed = (sql, params)
    def fetchone(self): return ("id", 1)
    def __enter__(self): return self
    def __exit__(self, *args): pass


class _Connection:
    def __init__(self): self.cursor_obj = _Cursor()
    def cursor(self): return self.cursor_obj
    def commit(self): pass
    def __enter__(self): return self
    def __exit__(self, *args): pass


class TestPostgres(unittest.TestCase):
    def test_rpc_parametrizada(self):
        connection = _Connection()
        pg = PostgresWorker("postgres://ignored", connect=lambda _url: connection)
        self.assertEqual(pg.tomar_analisis("worker"), {"analisis_id": "id", "intento": 1})
        sql, params = connection.cursor_obj.executed
        self.assertIn("%s", sql)
        self.assertEqual(params, ("worker",))
