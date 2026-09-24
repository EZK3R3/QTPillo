"""Normalización del código de error worker→RPC al contrato snake_case.

El contrato de ``public.reintentar_analisis`` y compañía exige
``^[a-z][a-z0-9_]{2,60}$``; el worker envía códigos de dominio en mayúsculas
(p. ej. ``MODELO_NO_DISPONIBLE``) que el adaptador debe normalizar antes de
llegar al SQL.
"""

import re

import pytest

from qtpillo_worker.adaptadores.postgres import PostgresWorker

_CONTRATO = re.compile(r"^[a-z][a-z0-9_]{2,60}$")


class _CursorCaptura:
    description = [("estado",)]

    def __init__(self, registro):
        self._registro = registro

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def execute(self, sql, params):
        self._registro.append((sql, params))

    def fetchone(self):
        return None

    def fetchall(self):
        return []


class _ConexionCaptura:
    def __init__(self, registro):
        self._registro = registro

    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass

    def cursor(self):
        return _CursorCaptura(self._registro)

    def commit(self):
        pass


def _worker_capturando(registro) -> PostgresWorker:
    return PostgresWorker("postgres://test", connect=lambda _url: _ConexionCaptura(registro))


def _params_de(metodo: str, codigo: str) -> tuple:
    registro: list = []
    worker = _worker_capturando(registro)
    getattr(worker, metodo)("analisis-1", codigo, "mensaje")
    sql, params = registro[-1]
    assert "select public." in sql
    return params


@pytest.mark.parametrize(
    "metodo",
    [
        "reintentar_analisis",
        "marcar_analisis_incompleto",
        "marcar_analisis_incompleto_definitivo",
    ],
)
def test_codigo_en_mayusculas_se_normaliza_a_snake_case(metodo):
    params = _params_de(metodo, "MODELO_NO_DISPONIBLE")
    assert params[1] == "modelo_no_disponible"
    assert _CONTRATO.match(params[1])


@pytest.mark.parametrize(
    "metodo",
    [
        "reintentar_analisis",
        "marcar_analisis_incompleto",
        "marcar_analisis_incompleto_definitivo",
    ],
)
def test_codigo_valido_no_cambia(metodo):
    params = _params_de(metodo, "embedding_busqueda_fallida")
    assert params[1] == "embedding_busqueda_fallida"
    assert _CONTRATO.match(params[1])
