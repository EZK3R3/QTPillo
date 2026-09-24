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


class _Diag:
    def __init__(self, message_primary):
        self.message_primary = message_primary


class _ErrorConDiag(RuntimeError):
    sqlstate = "P0001"

    def __init__(self, message_primary):
        super().__init__(message_primary)
        self.diag = _Diag(message_primary)


class _CursorConError:
    description = [("estado",)]

    def __init__(self, exc):
        self._exc = exc

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def execute(self, sql, params):
        raise self._exc


class _ConexionConError:
    def __init__(self, exc):
        self._exc = exc

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def cursor(self):
        return _CursorConError(self._exc)

    def commit(self):
        pass


def _worker_con_error(exc) -> PostgresWorker:
    return PostgresWorker("postgres://test", connect=lambda _url: _ConexionConError(exc))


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


def test_call_reconoce_operacion_escalar(caplog):
    worker = _worker()
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.latir_analisis("analisis-1")
    mensaje = _mensaje_fallido(caplog)
    assert "operacion=public.latir_analisis" in mensaje


def test_call_loguea_mensaje_diagnostico_saneado(caplog):
    exc = _ErrorConDiag(
        "error_codigo_invalido:\n  se espera un código snake_case,\n no MODELO_NO_DISPONIBLE"
    )
    worker = _worker_con_error(exc)
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.reintentar_analisis("a", "MODELO_NO_DISPONIBLE", "m")
    mensaje = _mensaje_fallido(caplog)
    assert "mensaje=error_codigo_invalido: se espera un código snake_case, no MODELO_NO_DISPONIBLE" in mensaje
    assert "\n" not in mensaje


def test_call_trunca_mensaje_diagnostico_largo(caplog):
    exc = _ErrorConDiag("x" * 500)
    worker = _worker_con_error(exc)
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.registrar_acceso("evidencia-1")
    mensaje = _mensaje_fallido(caplog)
    assert "mensaje=" + "x" * 200 in mensaje
    assert "x" * 201 not in mensaje


def test_call_mensaje_guion_sin_diagnostico(caplog):
    worker = _worker()
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.adaptadores.postgres"):
        with pytest.raises(RuntimeError):
            worker.registrar_acceso("evidencia-1")
    assert "mensaje=-" in _mensaje_fallido(caplog)
