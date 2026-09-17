"""Contrato SQL del adaptador CA4 sin conexión real."""

import pytest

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


class _SqlError(RuntimeError):
    codigo = "embedding_inmutable"
    reintentable = True


class _FailingCursor(Cursor):
    def execute(self, sql, params):
        raise _SqlError("embedding_inmutable")


class _FailingConnection(Connection):
    def __init__(self): self.cur = _FailingCursor()


def test_adaptador_traduce_embedding_inmutable_como_cierre_definitivo():
    worker = PostgresWorker("postgres://test", connect=lambda _url: _FailingConnection())
    with pytest.raises(RuntimeError) as raised:
        worker.fijar_embedding_ca5("e", "m", "p", "r", [0.0] * 768)
    assert raised.value.codigo == "embedding_inmutable"
    assert raised.value.reintentable is False
    assert raised.value.deterministico is True
