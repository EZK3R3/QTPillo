import io
import unittest
from contextlib import redirect_stderr, redirect_stdout

from qtpillo_worker.config import ConfiguracionInvalida, cargar_configuracion
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.__main__ import comprobar_dinov2_listo


class TestConfig(unittest.TestCase):
    def setUp(self):
        self.env = {"QTPILLO_WORKER_ID": "worker-1", "QTPILLO_DATABASE_URL": "postgres://db",
                    "SUPABASE_URL": "https://storage.test", "SUPABASE_SERVICE_ROLE_KEY": "secret",
                    "DINOV2_MODELO_DIR": "/var/lib/qtpillo/dinov2-base-f9e44c8"}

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

    def test_produccion_exige_snapshot_dinov2(self):
        env = {k: v for k, v in self.env.items() if k != "DINOV2_MODELO_DIR"}
        with self.assertRaisesRegex(ConfiguracionInvalida, "DINOV2_MODELO_DIR"):
            cargar_configuracion(env)

    def test_readiness_usa_directorio_dinov2_de_configuracion(self):
        config = type("Config", (), {"dinov2_modelo_dir": "/srv/dinov2"})()
        observado = []

        import qtpillo_worker.__main__ as entrypoint
        original = entrypoint.validar_snapshot
        try:
            entrypoint.validar_snapshot = lambda path: observado.append(path) or {"revision": "ok"}
            self.assertTrue(comprobar_dinov2_listo(config, lambda _ctx: {}))
        finally:
            entrypoint.validar_snapshot = original
        self.assertEqual(observado, ["/srv/dinov2"])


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
