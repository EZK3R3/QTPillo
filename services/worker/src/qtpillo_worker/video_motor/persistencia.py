"""Adaptador productivo del motor de video (`repositorio_clip`) — CA-worker-clips-automatico T2/D8.

Lecturas por SELECT (el rol `qtpillo_worker` sí lee) y auditoría por la RPC `auditar_clip` del
lote 129. Descarga el clip original con `storage` para el manifiesto del VLM. Sin PII.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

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
        import psycopg

        return psycopg.connect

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


__all__ = ["RepositorioVideoMotor"]