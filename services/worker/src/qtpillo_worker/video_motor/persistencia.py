"""Adaptador productivo del motor de video (`repositorio_clip`) — CA-worker-clips-automatico T2/D8.

Lecturas por SELECT (el rol `qtpillo_worker` sí lee) y auditoría por la RPC `auditar_clip` del
lote 129. Descarga el clip original con `storage` para el manifiesto del VLM. Sin PII.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from typing import Any

from .persistencia_rpc import (
    CODIGOS_VIDEO,
    SQL_CATALOGO_HABILITADO,
    SQL_FUENTES_HABILITADAS,
    SQL_LEER_HECHOS,
    SQL_LEER_PROPUESTAS,
    SQL_REGISTRAR_HECHOS,
    SQL_REGISTRAR_PROPUESTAS,
)

SQL_CLIP = """
    select reporte_id, ruta_storage, sha256_servidor, tamano_bytes, mime, duracion_s, estado
      from public.reportes_clips where reporte_id = %s
"""

SQL_EVIDENCIAS = """
    select id, mime, tamano_bytes, orden, ancho_px, alto_px
      from public.evidencias
     where reporte_id = %s and tipo = 'original'
     order by orden
"""

SQL_ANALISIS_PREVIO = """
    select detalle
      from public.auditoria_log
     where reporte_id = %s and accion = 'clip.analisis_ok'
     order by id desc
     limit 1
"""

SQL_AUDITAR = "select public.auditar_clip(%s, %s, %s::jsonb, %s, %s, %s)"


class RepositorioVideoMotor:
    """Puerto `repositorio_clip` de `analizar_clip_video` con Postgres + Storage reales."""

    def __init__(
        self,
        database_url: str,
        storage: Any,
        *,
        bucket_originales: str = "evidencias-clips-originales",
        connect: Callable[..., Any] | None = None,
    ) -> None:
        self.database_url = database_url
        self.storage = storage
        self.bucket_originales = bucket_originales
        self._connect = connect

    def _factory(self) -> Callable[..., Any]:
        if self._connect is not None:
            return self._connect
        # connect_timeout acotado, como el resto de los adaptadores del worker.
        from ..adaptadores.postgres import conectar_psycopg

        return conectar_psycopg()

    @contextmanager
    def _call(self, sql: str, params: tuple[Any, ...] = ()) -> Iterator[Any]:
        with self._factory()(self.database_url) as connection:
            with connection.cursor() as cursor:
                cursor.execute(sql, params)
                yield cursor
            connection.commit()

    @staticmethod
    def _una(cursor: Any) -> dict[str, Any] | None:
        fila = cursor.fetchone()
        if fila is None:
            return None
        if hasattr(fila, "keys"):
            return dict(fila)
        nombres = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return dict(zip(nombres, fila))

    @staticmethod
    def _muchas(cursor: Any) -> list[dict[str, Any]]:
        filas = cursor.fetchall()
        if not filas:
            return []
        if hasattr(filas[0], "keys"):
            return [dict(f) for f in filas]
        nombres = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return [dict(zip(nombres, f)) for f in filas]

    def cargar_clip(self, reporte_id: str) -> dict[str, Any] | None:
        with self._call(SQL_CLIP, (reporte_id,)) as cur:
            fila = self._una(cur)
        if not fila:
            return None
        contenido = self.storage.descargar_objeto(self.bucket_originales, fila["ruta_storage"])
        return {
            "reporte_id": reporte_id,
            "contenido": contenido,
            "mime": fila["mime"],
            "duracion_ms": round(float(fila["duracion_s"]) * 1000),
            "sha256_servidor": fila["sha256_servidor"],
        }

    def fotogramas(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._call(SQL_EVIDENCIAS, (reporte_id,)) as cur:
            return self._muchas(cur)

    def analisis_previo(self, reporte_id: str) -> dict[str, Any] | None:
        with self._call(SQL_ANALISIS_PREVIO, (reporte_id,)) as cur:
            fila = self._una(cur)
        if not fila:
            return None
        detalle = fila.get("detalle")
        if isinstance(detalle, str):
            try:
                detalle = json.loads(detalle)
            except ValueError:
                return None
        return detalle if isinstance(detalle, dict) else None

    def auditar(self, accion: str, reporte_id: str, detalle: dict[str, Any] | None = None) -> None:
        with self._call(
            SQL_AUDITAR,
            (reporte_id, accion, json.dumps(detalle or {}, ensure_ascii=False), "ok", "reporte", None),
        ):
            pass

    # --- hechos y candidatas (lote 130, solo RPC SECURITY DEFINER) ----------

    @staticmethod
    def _identidad(analisis: Mapping[str, Any] | None) -> str:
        """Identidad del análisis sin PII: solo ids/etiquetas de versión."""
        datos = dict(analisis or {})
        permitidos = ("analisis_id", "traza_id", "backend", "modelo_id", "prompt_version")
        return json.dumps({clave: datos.get(clave) for clave in permitidos}, ensure_ascii=False)

    def guardar_hechos(
        self, reporte_id: str, hechos: list[dict[str, Any]], *, analisis: Mapping[str, Any] | None = None,
    ) -> list[dict[str, Any]]:
        """Persiste hechos temporales vía RPC y devuelve las filas vigentes (insertadas o reutilizadas)."""
        with self._call(
            SQL_REGISTRAR_HECHOS,
            (reporte_id, json.dumps(list(hechos), ensure_ascii=False), self._identidad(analisis)),
        ) as cur:
            return self._muchas(cur)

    def guardar_propuestas(
        self, reporte_id: str, propuestas: list[dict[str, Any]], *, analisis: Mapping[str, Any] | None = None,
    ) -> int:
        """Persiste candidatas vía RPC; devuelve cuántas filas nuevas insertó (idempotente por episodio)."""
        with self._call(
            SQL_REGISTRAR_PROPUESTAS,
            (reporte_id, json.dumps(list(propuestas), ensure_ascii=False), self._identidad(analisis)),
        ) as cur:
            fila = cur.fetchone()
        return int(fila[0]) if fila and fila[0] is not None else 0

    def hechos(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._call(SQL_LEER_HECHOS, (reporte_id,)) as cur:
            return self._muchas(cur)

    def propuestas(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._call(SQL_LEER_PROPUESTAS, (reporte_id,)) as cur:
            return self._muchas(cur)

    def catalogo_habilitado(self, codigos: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
        """Códigos de video habilitados (verificado AND aplica AND vigente) con su fuente."""
        lista = list(codigos or CODIGOS_VIDEO)
        with self._call(SQL_CATALOGO_HABILITADO, (lista, lista)) as cur:
            return self._muchas(cur)

    def fuentes_habilitadas(self) -> list[dict[str, Any]]:
        """Fuentes institucionales activas y verificadas (nunca simuladas)."""
        with self._call(SQL_FUENTES_HABILITADAS) as cur:
            return self._muchas(cur)


__all__ = ["RepositorioVideoMotor"]