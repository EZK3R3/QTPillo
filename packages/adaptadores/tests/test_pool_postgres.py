"""`RepositorioPostgres` con pool: `statement_timeout` local en cada transacción, conexiones devueltas aunque falle,
pool agotado o cerrado = `base_datos_no_disponible`, opciones del `ConnectionPool` y límites desde el entorno.

Usa la conexión psycopg falsa de `test_postgres.py` detrás de un pool falso con la interfaz de `psycopg_pool`
(`open`, `getconn`, `putconn`, `close`); sin red ni base.
"""

from __future__ import annotations

import importlib.util
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
import pytest
from psycopg_pool import ConnectionPool, PoolClosed, PoolTimeout

import qtpillo_adaptadores.postgres as modulo
from qtpillo_adaptadores.configuracion import ErrorConfiguracion
from qtpillo_adaptadores.postgres import (
    SQL_INSERT_AUDITORIA,
    SQL_SET_CLAIMS,
    SQL_STATEMENT_TIMEOUT,
    LimitesConexion,
    RepositorioPostgres,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import RegistroAuditoria

_spec = importlib.util.spec_from_file_location("_dobles_postgres", Path(__file__).with_name("test_postgres.py"))
assert _spec is not None and _spec.loader is not None
_dobles = importlib.util.module_from_spec(_spec)
sys.modules.setdefault("_dobles_postgres", _dobles)
_spec.loader.exec_module(_dobles)
ConexionFalsa = _dobles.ConexionFalsa
DSN, USUARIO, REPORTE_ID, HASH, AHORA = _dobles.DSN, _dobles.USUARIO, _dobles.REPORTE_ID, _dobles.HASH, _dobles.AHORA
DECISION_ID = _dobles.DECISION_ID


@dataclass
class PoolFalso:
    """Pool con la interfaz que usa el repositorio; entrega siempre la misma conexión falsa (una sola en el pool)."""

    conexion: Any
    fallo_getconn: Exception | None = None
    aperturas: list[bool] = field(default_factory=list)
    prestadas: int = 0
    devueltas: int = 0
    cerrado: bool = False

    def open(self, wait: bool = False, timeout: float = 30.0) -> None:
        if self.cerrado:
            raise PoolClosed("pool cerrado")
        self.aperturas.append(wait)

    def getconn(self, timeout: float | None = None) -> Any:
        if self.fallo_getconn is not None:
            raise self.fallo_getconn
        self.prestadas += 1
        return self.conexion

    def putconn(self, conexion: Any) -> None:
        assert conexion is self.conexion
        self.devueltas += 1

    def close(self, timeout: float = 5.0) -> None:
        self.cerrado = True


def con_pool(responder, **extra: Any) -> tuple[RepositorioPostgres, PoolFalso, Any]:  # noqa: ANN001
    conexion = ConexionFalsa(responder)
    pool = PoolFalso(conexion, **extra)
    return RepositorioPostgres(DSN, pool=pool, statement_timeout_ms=10_000), pool, conexion


def fila_decision(sql: str, params: Any) -> Any:
    if "registrar_decision_api" in sql:
        return (DECISION_ID, AHORA, "aprobado", 41, 7, HASH)
    return None


def test_cada_transaccion_fija_su_statement_timeout_local_antes_de_todo() -> None:
    repo, pool, conexion = con_pool(fila_decision)
    repo.registrar_decision(USUARIO, REPORTE_ID, {"accion": "aprobar"})
    repo.auditar(RegistroAuditoria(accion="api.prueba", actor_tipo="sistema", resultado="ok"))
    assert [[sql for sql, _ in t] for t in conexion.transacciones] == [
        [SQL_STATEMENT_TIMEOUT, SQL_SET_CLAIMS, modulo.SQL_REGISTRAR_DECISION],
        [SQL_STATEMENT_TIMEOUT, SQL_INSERT_AUDITORIA],
    ]
    assert conexion.transacciones[0][0][1] == ("10000",)
    assert "set_config('statement_timeout', %s, true)" in SQL_STATEMENT_TIMEOUT, "SET LOCAL: muere con la transacción"
    assert (pool.prestadas, pool.devueltas) == (2, 2) and conexion.estados == ["commit", "commit"]
    assert pool.aperturas == [False], "se abre una vez y sin esperar conexiones"


def test_la_conexion_vuelve_al_pool_tambien_si_la_sentencia_falla() -> None:
    def falla(sql: str, params: Any) -> Any:
        if sql == SQL_STATEMENT_TIMEOUT:
            return None
        raise psycopg.errors.lookup("57014")("canceling statement due to statement timeout")

    repo, pool, conexion = con_pool(falla)
    with pytest.raises(ErrorDominio) as exc:
        repo.verificar_expediente("QTP-2026-000123")
    assert (exc.value.code, exc.value.tipo) == ("base_datos_no_disponible", "dependencia")
    assert "timeout" not in str(exc.value.detalle)
    assert (pool.prestadas, pool.devueltas) == (1, 1) and conexion.estados == ["rollback"]


@pytest.mark.parametrize("fallo", [PoolTimeout("couldn't get a connection after 5.00 sec"), PoolClosed("closed")])
def test_pool_agotado_o_cerrado_es_base_no_disponible_sin_detalle(fallo: Exception) -> None:
    repo, pool, _ = con_pool(fila_decision, fallo_getconn=fallo)
    with pytest.raises(ErrorDominio) as exc:
        repo.reporte_id_por_numero("QTP-2026-000123")
    assert (exc.value.code, exc.value.tipo, dict(exc.value.detalle)) == ("base_datos_no_disponible", "dependencia", {})
    assert pool.devueltas == 0


def test_cerrar_cierra_el_pool_y_las_llamadas_siguientes_fallan_como_dependencia() -> None:
    repo, pool, _ = con_pool(fila_decision)
    repo.cerrar()
    assert pool.cerrado
    with pytest.raises(ErrorDominio) as exc:
        repo.reporte_id_por_numero("QTP-2026-000123")
    assert exc.value.code == "base_datos_no_disponible"


def test_sin_pool_conserva_una_conexion_por_llamada_sin_statement_timeout() -> None:
    conexiones: list[Any] = []

    def conectar(dsn: str, **kwargs: Any) -> Any:
        assert kwargs == {"autocommit": False, "prepare_threshold": None}
        conexiones.append(ConexionFalsa(lambda sql, params: (UUID(int=1),)))
        return conexiones[-1]

    repo = RepositorioPostgres(DSN, conectar=conectar)
    repo.abrir()
    repo.cerrar()
    assert repo.reporte_id_por_numero("QTP-2026-000123") == UUID(int=1)
    assert [sql for sql, _ in conexiones[0].transacciones[0]] == [modulo.SQL_REPORTE_POR_NUMERO]


def test_con_pool_compone_un_connection_pool_acotado_y_cerrado(monkeypatch: pytest.MonkeyPatch) -> None:
    creados: list[tuple[tuple[Any, ...], dict[str, Any]]] = []

    class PoolRegistrado:
        check_connection = ConnectionPool.check_connection

        def __init__(self, *args: Any, **kwargs: Any) -> None:
            creados.append((args, kwargs))

    monkeypatch.setattr(modulo, "ConnectionPool", PoolRegistrado)
    limites = LimitesConexion(maximo=4, espera_segundos=3, statement_timeout_ms=8000)
    repo = RepositorioPostgres.con_pool(DSN, limites)
    (args, kwargs), = creados
    assert args == (DSN,)
    assert kwargs["kwargs"] == {"autocommit": False, "prepare_threshold": None, "connect_timeout": 5}
    assert kwargs["open"] is False and kwargs["check"] is ConnectionPool.check_connection
    assert (kwargs["min_size"], kwargs["max_size"], kwargs["timeout"], kwargs["max_waiting"]) == (1, 4, 3.0, 20)
    assert kwargs["max_lifetime"] == 1800.0 and kwargs["max_idle"] == 300.0
    assert repo._statement_timeout == "8000"


def test_un_connection_pool_real_con_la_base_caida_falla_rapido_como_dependencia() -> None:
    """Costura real de `psycopg_pool`: nadie escucha en el puerto 9 de loopback; la llamada no espera 130 s."""
    import time

    limites = LimitesConexion(minimo=0, maximo=1, espera_segundos=1, connect_timeout_segundos=1)
    repo = RepositorioPostgres.con_pool("postgresql://qtpillo_api:x@127.0.0.1:9/postgres", limites)
    inicio = time.monotonic()
    try:
        with pytest.raises(ErrorDominio) as exc:
            repo.reporte_id_por_numero("QTP-2026-000123")
    finally:
        repo.cerrar(timeout=1)
    assert exc.value.code == "base_datos_no_disponible"
    assert time.monotonic() - inicio < 5


def test_limites_desde_el_entorno_con_defectos_y_rangos() -> None:
    assert LimitesConexion.desde_entorno({}) == LimitesConexion()
    limites = LimitesConexion.desde_entorno(
        {"QTPILLO_DB_POOL_MAXIMO": "8", "QTPILLO_DB_POOL_ESPERA_SEGUNDOS": "2", "QTPILLO_DB_STATEMENT_TIMEOUT_MS": "15000"}
    )
    assert (limites.maximo, limites.espera_segundos, limites.statement_timeout_ms) == (8, 2, 15000)
    for variable, valor in (
        ("QTPILLO_DB_POOL_MAXIMO", "-3"),
        ("QTPILLO_DB_STATEMENT_TIMEOUT_MS", "999999"),
        ("QTPILLO_DB_CONNECT_TIMEOUT_SEGUNDOS", "cinco"),
    ):
        with pytest.raises(ErrorConfiguracion) as exc:
            LimitesConexion.desde_entorno({variable: valor})
        assert variable in str(exc.value) and valor not in str(exc.value)
    with pytest.raises(ErrorConfiguracion):
        LimitesConexion.desde_entorno({"QTPILLO_DB_POOL_MINIMO": "6", "QTPILLO_DB_POOL_MAXIMO": "5"})
