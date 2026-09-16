"""Contrato SQL del adaptador CA4 sin conexión real."""

from qtpillo_worker.adaptadores.postgres import PostgresWorker


class Cursor:
    description = [("phash",)]
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def execute(self, sql, params):
        self.sql, self.params = sql, params
    def fetchone(self):
        return ("0" * 64,)
    def fetchall(self):
        return []


class Connection:
    def __init__(self): self.cur = Cursor()
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def cursor(self): return self.cur
    def commit(self): pass


def test_adapter_invoca_rpc_estructurado_y_fijacion():
    conexion = Connection()
    worker = PostgresWorker("postgres://test", connect=lambda _url: conexion)
    worker.fijar_phash("e", "0" * 16)
    assert "fijar_phash" in conexion.cur.sql
    worker.buscar_vecinos_estructurado("e", 365, 500)
    assert "buscar_vecinos_estructurado" in conexion.cur.sql
