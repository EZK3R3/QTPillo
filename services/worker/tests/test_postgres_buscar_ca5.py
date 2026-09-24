"""Regresión HF-worker-set-local-timeout: SET literal y log de la ruta buscar CA5.

El bug solo se manifiesta contra Postgres real (el fake no valida el protocolo),
así que los tests inspeccionan la SQL emitida: la sentencia utilitaria ``SET``
no debe llevar placeholders (``%s``/``$1``) y el ``except`` debe loguear la misma
advertencia ``postgres_rpc_fallida`` que ``_call``.
"""

import logging

import pytest

from qtpillo_worker.adaptadores.postgres import PostgresWorker

_OPERACION = "antifraude.buscar_near_duplicates_ca5"


class _CursorOk:
    description = [("id",)]

    def __init__(self):
        self.ejecutadas = []

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def execute(self, sql, params=()):
        self.ejecutadas.append((sql, params))

    def fetchall(self):
        return []


class _ConnectionOk:
    def __init__(self):
        self.cur = _CursorOk()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def cursor(self):
        return self.cur

    def commit(self):
        pass


def _worker_ok(conexion) -> PostgresWorker:
    return PostgresWorker("postgres://test", connect=lambda _url: conexion)


class _Diag:
    def __init__(self, message_primary):
        self.message_primary = message_primary


class _SqlError(RuntimeError):
    sqlstate = "42601"

    def __init__(self, message_primary):
        super().__init__(message_primary)
        self.diag = _Diag(message_primary)


class _CursorConError(_CursorOk):
    def __init__(self, exc):
        super().__init__()
        self._exc = exc

    def execute(self, sql, params=()):
        raise self._exc


class _ConnectionConError(_ConnectionOk):
    def __init__(self, exc):
        super().__init__()
        self.cur = _CursorConError(exc)


def _worker_con_error(exc) -> PostgresWorker:
    return PostgresWorker("postgres://test", connect=lambda _url: _ConnectionConError(exc))


def _mensaje_fallido(caplog) -> str:
    return next(
        registro.getMessage() for registro in caplog.records
        if "postgres_rpc_fallida" in registro.getMessage()
    )


def test_buscar_emite_set_local_sin_placeholders_con_timeout_literal():
    conexion = _ConnectionOk()
    worker = _worker_ok(conexion)
    worker.buscar_near_duplicates_ca5("e", "m", "p", "r", 5, timeout_ms=2500)
    sql_set, params_set = conexion.cur.ejecutadas[0]
    assert "statement_timeout" in sql_set
    assert "2500" in sql_set
    assert "%s" not in sql_set
    assert "$1" not in sql_set
    assert params_set == ()


def test_buscar_usa_timeout_por_defecto_1000():
    conexion = _ConnectionOk()
    worker = _worker_ok(conexion)
    worker.buscar_near_duplicates_ca5("e", "m", "p", "r", 5)
    sql_set, _ = conexion.cur.ejecutadas[0]
    assert "statement_timeout = 1000" in sql_set


def test_buscar_invoca_rpc_ca5_con_params():
    conexion = _ConnectionOk()
    worker = _worker_ok(conexion)
    worker.buscar_near_duplicates_ca5("e", "m", "p", "r", 5)
    sql_rpc, params_rpc = conexion.cur.ejecutadas[1]
    assert _OPERACION in sql_rpc
    assert params_rpc == ("e", "m", "p", "r", 5)


def test_buscar_loguea_postgres_rpc_fallida_saneado(caplog):
    exc = _SqlError('syntax error at or near "$1"')
    worker = _worker_con_error(exc)
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.buscar_near_duplicates_ca5("e", "m", "p", "r", 5)
    mensaje = _mensaje_fallido(caplog)
    assert f"operacion={_OPERACION}" in mensaje
    assert "clase=_SqlError" in mensaje
    assert "sqlstate=42601" in mensaje
    assert 'mensaje=syntax error at or near "$1"' in mensaje


def test_buscar_no_loguea_valores_de_params(caplog):
    señuelo = "señuelo-12345-no-debe-loguearse"
    worker = _worker_con_error(_SqlError("boom"))
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.buscar_near_duplicates_ca5(señuelo, "m", "p", "r", 5)
    assert "postgres_rpc_fallida" in _mensaje_fallido(caplog)
    assert señuelo not in caplog.text


def test_buscar_traduce_error_como_embedding_busqueda_fallida():
    worker = _worker_con_error(_SqlError("boom"))
    with pytest.raises(RuntimeError) as raised:
        worker.buscar_near_duplicates_ca5("e", "m", "p", "r", 5)
    assert raised.value.codigo == "embedding_busqueda_fallida"
    assert raised.value.reintentable is True
