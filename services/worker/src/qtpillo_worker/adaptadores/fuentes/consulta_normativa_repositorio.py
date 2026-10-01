"""Puerto e implementaciones del registro de consultas normativas.

El repositorio abre la consulta ANTES de cualquier red y la cierra con el estado real.
La implementacion Postgres fija ``qtpillo.neurocnt_token`` y ``qtpillo.entorno`` por
transaccion; nunca escribe auditoria desde Python ni asume la posesion.
"""

from __future__ import annotations

import json
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Callable, Iterator, Protocol, Sequence
from uuid import uuid4


@dataclass(frozen=True, slots=True)
class FuenteNormativa:
    """Datos autorizados de una fuente de la allowlist."""

    id: str
    dominio: str
    url_base: str
    activa: bool
    verificada: bool
    simulada: bool
    jurisdiccion: str | None = None
    referencia_oficial: str = ""


@dataclass(frozen=True, slots=True)
class FragmentoConsulta:
    """Los ocho campos contractuales de un fragmento persistido."""

    orden: int
    url_final: str
    titulo: str | None
    referencia_detectada: str | None
    fragmento_snapshot: str
    hash_fragmento: str
    recuperado_en: str
    puntaje_recuperacion: float | None


class HuellaInconsistente(ValueError):
    """La huella releida de la base no coincide con la calculada localmente."""


class RepositorioConsultas(Protocol):
    """Contrato inyectable de la herramienta; sin red."""

    def obtener_fuente(self, fuente_id: str) -> FuenteNormativa | None: ...

    def abrir_consulta(
        self,
        *,
        ejecucion_id: str,
        fuente_id: str,
        entrada_canonica: dict[str, Any],
        terminos_busqueda: str,
        url_solicitada: str,
        proveedor_version: str,
    ) -> str: ...

    def cerrar_consulta(
        self,
        consulta_id: str,
        *,
        estado: str,
        error_codigo: str | None,
        fragmentos: Sequence[FragmentoConsulta],
    ) -> tuple[str, ...]: ...


class RepositorioConsultasMemoria:
    """Repositorio en memoria para pruebas y smoke; nunca abre red."""

    def __init__(self, fuentes: Sequence[FuenteNormativa] = ()) -> None:
        self.fuentes = {fuente.id: fuente for fuente in fuentes}
        self.consultas: dict[str, dict[str, Any]] = {}
        self.cierre: list[tuple[str, str, str | None]] = []

    def obtener_fuente(self, fuente_id: str) -> FuenteNormativa | None:
        return self.fuentes.get(fuente_id)

    def abrir_consulta(
        self,
        *,
        ejecucion_id: str,
        fuente_id: str,
        entrada_canonica: dict[str, Any],
        terminos_busqueda: str,
        url_solicitada: str,
        proveedor_version: str,
    ) -> str:
        consulta_id = str(uuid4())
        self.consultas[consulta_id] = {
            "ejecucion_id": ejecucion_id,
            "fuente_id": fuente_id,
            "entrada_canonica": dict(entrada_canonica),
            "terminos_busqueda": terminos_busqueda,
            "url_solicitada": url_solicitada,
            "proveedor_version": proveedor_version,
            "estado": "en_proceso",
            "error_codigo": None,
            "fragmentos": (),
        }
        return consulta_id

    def cerrar_consulta(
        self,
        consulta_id: str,
        *,
        estado: str,
        error_codigo: str | None,
        fragmentos: Sequence[FragmentoConsulta],
    ) -> tuple[str, ...]:
        consulta = self.consultas[consulta_id]
        consulta["estado"] = estado
        consulta["error_codigo"] = error_codigo
        consulta["fragmentos"] = tuple(fragmentos)
        self.cierre.append((consulta_id, estado, error_codigo))
        return tuple(fragmento.hash_fragmento for fragmento in fragmentos)


class RepositorioConsultasPostgres:
    """Repositorio Postgres del worker con token y entorno por transaccion."""

    def __init__(
        self,
        database_url: str,
        *,
        token: str | None = None,
        entorno: str | None = None,
        connect: Callable[..., Any] | None = None,
    ) -> None:
        self.database_url = database_url
        self.token = token
        self.entorno = entorno
        self._connect = connect

    def _factory(self) -> Callable[..., Any]:
        if self._connect is not None:
            return self._connect
        # connect_timeout acotado: un host que no responde no bloquea la corrida.
        from ..postgres import conectar_psycopg

        return conectar_psycopg()

    def obtener_fuente(self, fuente_id: str) -> FuenteNormativa | None:
        with self._fase("consulta_fuente") as cur:
            self._ejecutar(cur, """
                select id, dominio, url_base, activa, verificada, simulada,
                       jurisdiccion, referencia_oficial
                  from public.fuentes_normativas where id = %s::uuid
            """, (fuente_id,))
            fila = cur.fetchone()
        if fila is None:
            return None
        return FuenteNormativa(
            id=str(fila[0]), dominio=str(fila[1]), url_base=str(fila[2]),
            activa=bool(fila[3]), verificada=bool(fila[4]), simulada=bool(fila[5]),
            jurisdiccion=None if fila[6] is None else str(fila[6]),
            referencia_oficial="" if fila[7] is None else str(fila[7]),
        )

    def abrir_consulta(
        self,
        *,
        ejecucion_id: str,
        fuente_id: str,
        entrada_canonica: dict[str, Any],
        terminos_busqueda: str,
        url_solicitada: str,
        proveedor_version: str,
    ) -> str:
        with self._fase("consulta_abrir") as cur:
            self._ejecutar(cur, """
                insert into public.consultas_normativas
                  (ejecucion_id, fuente_id, entrada_canonica, terminos_busqueda,
                   url_solicitada, proveedor_version)
                values (%s::uuid, %s::uuid, %s::jsonb, %s, %s, %s)
                returning id
            """, (ejecucion_id, fuente_id, _json(entrada_canonica), terminos_busqueda,
                  url_solicitada, proveedor_version))
            fila = cur.fetchone()
        if fila is None or fila[0] is None:
            raise RuntimeError("consulta_normativa_sin_id")
        return str(fila[0])

    def cerrar_consulta(
        self,
        consulta_id: str,
        *,
        estado: str,
        error_codigo: str | None,
        fragmentos: Sequence[FragmentoConsulta],
    ) -> tuple[str, ...]:
        try:
            return self._cerrar_en_transaccion(consulta_id, estado, error_codigo, fragmentos)
        except HuellaInconsistente:
            self._cerrar_fallida(consulta_id, "huella_inconsistente")
            raise

    def _cerrar_en_transaccion(
        self,
        consulta_id: str,
        estado: str,
        error_codigo: str | None,
        fragmentos: Sequence[FragmentoConsulta],
    ) -> tuple[str, ...]:
        with self._fase("consulta_cerrar") as cur:
            for fragmento in fragmentos:
                # hash_fragmento es columna generada por PostgreSQL
                # (encode(extensions.digest(fragmento_snapshot,'sha256'),'hex')): no se
                # envia; la relectura posterior contrasta la huella calculada en base.
                self._ejecutar(cur, """
                    insert into public.consulta_resultados
                      (consulta_id, orden, url_final, titulo, referencia_detectada,
                       fragmento_snapshot, recuperado_en, puntaje_recuperacion)
                    values (%s::uuid, %s, %s, %s, %s, %s, %s::timestamptz, %s)
                """, (consulta_id, fragmento.orden, fragmento.url_final, fragmento.titulo,
                      fragmento.referencia_detectada, fragmento.fragmento_snapshot,
                      fragmento.recuperado_en, fragmento.puntaje_recuperacion))
            if not fragmentos:
                self._ejecutar(cur, "select 1", ())
            self._ejecutar(cur, """
                update public.consultas_normativas
                   set estado = %s::public.estado_consulta_normativa, error_codigo = %s
                 where id = %s::uuid
            """, (estado, error_codigo, consulta_id))
            self._ejecutar(cur, """
                select hash_fragmento from public.consulta_resultados
                 where consulta_id = %s::uuid order by orden
            """, (consulta_id,))
            filas = cur.fetchall() or []
            huellas = tuple(str(fila[0]) for fila in filas)
            locales = tuple(fragmento.hash_fragmento for fragmento in fragmentos)
            if locales != huellas:
                raise HuellaInconsistente("huella_inconsistente")
            return huellas

    def _cerrar_fallida(self, consulta_id: str, error_codigo: str) -> None:
        with self._fase("consulta_huella_fallida") as cur:
            self._ejecutar(cur, """
                update public.consultas_normativas
                   set estado = 'fallida'::public.estado_consulta_normativa, error_codigo = %s
                 where id = %s::uuid
            """, (error_codigo, consulta_id))

    @contextmanager
    def _fase(self, nombre: str) -> Iterator[Any]:
        conexion = self._factory()(self.database_url)
        try:
            cursor = conexion.cursor()
            try:
                if self.token:
                    cursor.execute("select set_config('qtpillo.neurocnt_token', %s, true)", (self.token,))
                if self.entorno:
                    cursor.execute("select set_config('qtpillo.entorno', %s, true)", (self.entorno,))
                yield cursor
            except Exception as exc:  # noqa: BLE001
                conexion.rollback()
                if isinstance(exc, ValueError):
                    raise
                from ...errores import traducir_error_sql
                raise traducir_error_sql(exc, fase="consulta_normativa") from exc
            else:
                conexion.commit()
            finally:
                close = getattr(cursor, "close", None)
                if close:
                    close()
        finally:
            close = getattr(conexion, "close", None)
            if close:
                close()

    @staticmethod
    def _ejecutar(cur: Any, sql: str, params: tuple[Any, ...]) -> None:
        cur.execute(sql, params)


def _json(valor: Any) -> str:
    return json.dumps(valor if valor is not None else {}, separators=(",", ":"), ensure_ascii=False)


__all__ = [
    "FragmentoConsulta",
    "FuenteNormativa",
    "HuellaInconsistente",
    "RepositorioConsultas",
    "RepositorioConsultasMemoria",
    "RepositorioConsultasPostgres",
]
