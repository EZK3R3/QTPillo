"""Regresión del contrato ``float -> numeric`` en las RPCs de ia_generada.

psycopg v3 envía un ``float`` de Python como ``double precision``; el cast
``float8 -> numeric`` es de asignación (no implícito), así que sin un cast
explícito en la frontera la resolución de overloads de Postgres falla con
``UndefinedFunction``. Este test fija el SQL exacto sin requerir Postgres y
falla si se revierte cualquiera de los tres casts.
"""

from __future__ import annotations

import pytest

from qtpillo_worker.adaptadores.postgres import PostgresWorker


class _Cursor:
    def __init__(self) -> None:
        self.sql: str | None = None
        self.params: tuple = ()

    def __enter__(self):
        return self

    def __exit__(self, *_a):
        return False

    def execute(self, sql, params):
        self.sql, self.params = sql, params

    def fetchone(self):
        return None

    def fetchall(self):
        return []


class _Conexion:
    def __init__(self) -> None:
        self.cursor_falso = _Cursor()

    def __enter__(self):
        return self

    def __exit__(self, *_a):
        return False

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        pass


@pytest.fixture
def worker_y_cursor():
    conexion = _Conexion()
    worker = PostgresWorker("postgres://test", connect=lambda _url: conexion)
    return worker, conexion.cursor_falso


def _posiciones_cast(sql: str) -> list[int]:
    """Índices 1-based de los argumentos que llevan ``::numeric``."""
    argumentos = sql[sql.index("(") + 1 : sql.rindex(")")].split(",")
    return [i for i, token in enumerate(argumentos, start=1) if "::" in token]


def test_reservar_transferencia_castea_solo_costo_estimado(worker_y_cursor):
    worker, cursor = worker_y_cursor
    worker.reservar_transferencia_ia_generada(
        version="ds-inexistente", proveedor_nombre="innti-dev", contexto="smoke",
        muestra_id=None, servicio="innti-dev", modelo="m", revision="r",
        prompt="p", costo_estimado=0.0, datos=[],
    )
    assert cursor.sql == (
        "select * from public.reservar_transferencia_ia_generada"
        "(%s,%s,%s,%s,%s,%s,%s,%s,%s::numeric,%s)"
    )
    assert _posiciones_cast(cursor.sql) == [9]
    assert isinstance(cursor.params[8], float)


def test_cerrar_transferencia_castea_solo_costo_usd(worker_y_cursor):
    worker, cursor = worker_y_cursor
    worker.cerrar_transferencia_ia_generada(
        transferencia_id="00000000-0000-4000-8000-000000000000", resultado="exito",
        volumen_bytes=1024, costo_usd=0.0, eliminacion_verificada=True,
    )
    assert cursor.sql == (
        "select public.cerrar_transferencia_ia_generada(%s,%s,%s,%s::numeric,%s)"
    )
    assert _posiciones_cast(cursor.sql) == [4]
    assert isinstance(cursor.params[3], float)
    # volumen_bytes es bigint: un int de Python resuelve sin cast.
    assert isinstance(cursor.params[2], int)
    assert not isinstance(cursor.params[2], bool)


def test_fijar_cache_castea_solo_indicador_y_confianza(worker_y_cursor):
    worker, cursor = worker_y_cursor
    worker.fijar_cache_ia_generada(
        sha256="a" * 64, proveedor_nombre="innti-dev", servicio="innti-dev",
        modelo="m", revision="r", prompt="p", estado="evaluada",
        clasificacion="ia_generada", indicador=0.5, confianza=0.5,
    )
    assert cursor.sql == (
        "select * from public.fijar_cache_ia_generada"
        "(%s,%s,%s,%s,%s,%s,%s,%s,%s::numeric,%s::numeric)"
    )
    assert _posiciones_cast(cursor.sql) == [9, 10]
    assert isinstance(cursor.params[8], float)
    assert isinstance(cursor.params[9], float)
