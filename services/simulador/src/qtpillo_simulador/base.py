"""Conexión PostgreSQL del simulador como `qtpillo_simulador`.

`Conexion` es el protocolo mínimo que usan `corridas` y `evaluacion`; `ConexionPsycopg`
lo implementa sobre psycopg 3 y las pruebas lo sustituyen por un doble que registra el
SQL. `conectar()` comprueba `select current_user` antes de devolver la conexión: cualquier
otro rol (la credencial del worker, `postgres`) termina el proceso con código 2 (DA-28).
"""

from __future__ import annotations

import re
from typing import Any, Callable, Protocol, Sequence

from qtpillo_pixelguard.contratos import sanear_texto

from . import ROL_ESPERADO
from .configuracion import Configuracion, ConfiguracionInvalida


class IdentidadInesperada(ConfiguracionInvalida):
    """La conexión no es `qtpillo_simulador`."""


class Conexion(Protocol):
    def fila(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None: ...
    def filas(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]: ...
    def ejecutar(self, sql: str, params: Sequence[Any] = ()) -> None: ...
    def commit(self) -> None: ...
    def rollback(self) -> None: ...
    def close(self) -> None: ...


class ConexionPsycopg:
    """Envoltorio fino: una transacción abierta por defecto, filas como dict."""

    def __init__(self, conexion: Any):
        self._conexion = conexion

    def fila(self, sql: str, params: Sequence[Any] = ()) -> dict[str, Any] | None:
        with self._conexion.cursor() as cur:
            cur.execute(sql, tuple(params))
            return cur.fetchone()

    def filas(self, sql: str, params: Sequence[Any] = ()) -> list[dict[str, Any]]:
        with self._conexion.cursor() as cur:
            cur.execute(sql, tuple(params))
            return list(cur.fetchall())

    def ejecutar(self, sql: str, params: Sequence[Any] = ()) -> None:
        with self._conexion.cursor() as cur:
            cur.execute(sql, tuple(params))

    def commit(self) -> None:
        self._conexion.commit()

    def rollback(self) -> None:
        self._conexion.rollback()

    def close(self) -> None:
        self._conexion.close()


def _fabrica_psycopg(db_url: str) -> Conexion:
    import psycopg
    from psycopg.rows import dict_row

    return ConexionPsycopg(psycopg.connect(db_url, autocommit=False, row_factory=dict_row))


def conectar(config: Configuracion, *, fabrica: Callable[[str], Conexion] | None = None) -> Conexion:
    """Abre la conexión y exige `current_user = qtpillo_simulador`."""
    config.validar_hosts(base=True)
    conexion = (fabrica or _fabrica_psycopg)(config.db_url or "")
    try:
        fila = conexion.fila("select current_user::text as usuario")
        conexion.rollback()
    except Exception:
        conexion.close()
        raise
    usuario = (fila or {}).get("usuario")
    if usuario != ROL_ESPERADO:
        conexion.close()
        raise IdentidadInesperada(
            f"la conexión es {usuario!r} y el simulador exige {ROL_ESPERADO!r}: "
            "no se usa ninguna otra credencial"
        )
    return conexion


_URL_CON_CREDENCIAL = re.compile(r"[a-z][a-z0-9+.-]*://[^\s'\"]+", re.IGNORECASE)


def mensaje_saneado(exc: BaseException, maximo: int = 2000) -> str:
    """Mensaje de error apto para `error_ultimo`: sin URLs, secretos ni datos personales."""
    texto = _URL_CON_CREDENCIAL.sub("[url]", str(exc))
    return sanear_texto(f"{type(exc).__name__}: {texto}", maximo)


__all__ = ["Conexion", "ConexionPsycopg", "IdentidadInesperada", "conectar", "mensaje_saneado"]
