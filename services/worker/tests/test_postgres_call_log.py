"""Instrumentación del catch-all `_call`: operación, clase y sqlstate sin datos."""

import logging

import pytest

from qtpillo_worker.adaptadores.postgres import PostgresWorker


class _SqlError(RuntimeError):
    sqlstate = "42501"


class _FailingCursor:
    description = [("estado",)]

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def execute(self, sql, params):
        raise _SqlError("permission denied for schema extensions")


class _FailingConnection:
    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def cursor(self):
        return _FailingCursor()

    def commit(self):
        pass


def _worker() -> PostgresWorker:
    return PostgresWorker("postgres://test", connect=lambda _url: _FailingConnection())


def _mensaje_fallido(caplog) -> str:
    return next(
        registro.getMessage() for registro in caplog.records
        if "postgres_rpc_fallida" in registro.getMessage()
    )


def test_call_loguea_operacion_clase_y_sqlstate(caplog):
    worker = _worker()
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.fijar_embedding_ca5("e", "m", "p", "r", [0.0] * 768)
    mensaje = _mensaje_fallido(caplog)
    assert "operacion=antifraude.fijar_embedding_ca5" in mensaje
    assert "clase=_SqlError" in mensaje
    assert "sqlstate=42501" in mensaje


def test_call_no_loguea_valores_de_params(caplog):
    señuelo = "señuelo-12345-no-debe-loguearse"
    worker = _worker()
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.registrar_acceso(señuelo)
    assert "postgres_rpc_fallida" in _mensaje_fallido(caplog)
    assert señuelo not in caplog.text
