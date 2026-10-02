"""Persistencia del worker de video por RPC `SECURITY DEFINER` (CA-worker-clips-automatico).

D9: el rol `qtpillo_worker` **no** tiene INSERT/UPDATE directo sobre `reportes_clips`,
`clips_fotogramas` ni `clips_videos_temporales` (solo SELECT). Toda escritura del worker de
video pasa por las RPC del lote 129:

- `reclamar_clip` / `renovar_clip` / `liberar_clip` / `cerrar_clip` / `marcar_estado_clip`
- `registrar_fotograma_clip` / `borrar_fotograma_clip`
- `auditar_clip` (única vía de escritura de `auditoria_log` para el worker)

Este repositorio expone la MISMA superficie que usa `video_clip.orquestacion` /
`video_clip.caso_uso` (lecturas por SELECT, escrituras por RPC) para que el despacho
automático y los modos puntuales funcionen con el rol real de producción. Sin PII.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

# Reutiliza las consultas de lectura ya probadas del repositorio directo.
from .persistencia import (
    SQL_LEER_CLIP,
    SQL_LISTAR_FOTOGRAMAS,
    SQL_LISTAR_RECIBIDOS,
    SQL_ULTIMO_FALLO,
)

SQL_OBJETIVOS = """
    select id, es_objetivo from public.vehiculos_reporte
     where reporte_id = %s and es_objetivo = true
"""

SQL_OBJETIVO_DECLARADO = """
    select (r.metadatos_captura -> 'objetivo') is not null as declarado
      from public.reportes r
     where r.id = %s
"""

SQL_LISTAR_RECLAMABLES = """
    select reporte_id from public.reportes_clips
     where estado = 'recibido'
        or (estado = 'procesando' and (lease_expira_en is null or lease_expira_en < now()))
     order by creado_en
     limit %s
"""

SQL_RECLAMAR = """
    select reporte_id, intento_n from public.reclamar_clip(%s, %s, %s)
"""

SQL_RENOVAR = "select public.renovar_clip(%s, %s, %s)"
SQL_LIBERAR = "select public.liberar_clip(%s, %s)"
SQL_RECUPERAR = "select public.recuperar_clips_colgados(%s)"

SQL_MARCAR_ESTADO = "select public.marcar_estado_clip(%s, %s, %s)"

SQL_CERRAR = """
    select estado, reencolado, intento_n
      from public.cerrar_clip(%s, %s, %s, %s, %s, %s, %s)
"""

SQL_REGISTRAR_FOTOGRAMA = """
    select id, reporte_id, tipo, indice, ruta_storage, sha256, mime,
           tamano_bytes, ancho_px, alto_px, modelo_id, insertada
      from public.registrar_fotograma_clip(
        %s, %s, %s::smallint, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
"""

SQL_BORRAR_FOTOGRAMA = "select public.borrar_fotograma_clip(%s)"

SQL_AUDITAR = "select public.auditar_clip(%s, %s, %s::jsonb, %s, %s, %s)"


def _json(valor: Any) -> str:
    return json.dumps(valor if valor is not None else {}, ensure_ascii=False)


class RepositorioClipsRpc:
    """Acceso del worker de clips: SELECT por conexión y escrituras por RPC del lote 129."""

    def __init__(
        self,
        database_url: str,
        *,
        worker_id: str,
        lease_s: int = 300,
        connect: Callable[..., Any] | None = None,
    ) -> None:
        self.database_url = database_url
        self.worker_id = worker_id
        self.lease_s = int(lease_s)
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
    def _one(cursor: Any) -> dict[str, Any] | None:
        fila = cursor.fetchone()
        if fila is None:
            return None
        if hasattr(fila, "keys"):
            return dict(fila)
        nombres = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return dict(zip(nombres, fila))

    @staticmethod
    def _many(cursor: Any) -> list[dict[str, Any]]:
        filas = cursor.fetchall()
        if not filas:
            return []
        if hasattr(filas[0], "keys"):
            return [dict(f) for f in filas]
        nombres = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return [dict(zip(nombres, f)) for f in filas]

    # --- lecturas (SELECT) -------------------------------------------------
    def leer_clip(self, reporte_id: str) -> dict[str, Any] | None:
        with self._call(SQL_LEER_CLIP, (reporte_id,)) as cur:
            return self._one(cur)

    def listar_recibidos(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._call(SQL_LISTAR_RECIBIDOS, (reporte_id,)) as cur:
            return self._many(cur)

    def listar_fotogramas(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._call(SQL_LISTAR_FOTOGRAMAS, (reporte_id,)) as cur:
            return self._many(cur)

    def listar_objetivos(self, reporte_id: str) -> list[dict[str, Any]]:
        with self._call(SQL_OBJETIVOS, (reporte_id,)) as cur:
            return self._many(cur)

    def objetivo_declarado(self, reporte_id: str) -> bool:
        with self._call(SQL_OBJETIVO_DECLARADO, (reporte_id,)) as cur:
            fila = self._one(cur)
        return bool(fila and fila.get("declarado"))

    def ultimo_fallo(self, reporte_id: str) -> dict[str, Any] | None:
        with self._call(SQL_ULTIMO_FALLO, (reporte_id,)) as cur:
            fila = self._one(cur)
        if not fila:
            return None
        detalle = fila.get("detalle")
        if isinstance(detalle, str):
            try:
                detalle = json.loads(detalle)
            except ValueError:
                detalle = {}
        return detalle if isinstance(detalle, dict) else {}

    def listar_reclamables(self, limite: int = 4) -> list[str]:
        with self._call(SQL_LISTAR_RECLAMABLES, (int(limite),)) as cur:
            return [str(f["reporte_id"]) for f in self._many(cur)]

    # --- reclamo / posesión (RPC) -----------------------------------------
    def reclamar(self, reporte_id: str) -> dict[str, Any] | None:
        with self._call(SQL_RECLAMAR, (reporte_id, self.worker_id, self.lease_s)) as cur:
            return self._one(cur)

    def renovar(self, reporte_id: str) -> bool:
        with self._call(SQL_RENOVAR, (reporte_id, self.worker_id, self.lease_s)) as cur:
            fila = cur.fetchone()
        return bool(fila and fila[0])

    def liberar(self, reporte_id: str) -> bool:
        with self._call(SQL_LIBERAR, (reporte_id, self.worker_id)) as cur:
            fila = cur.fetchone()
        return bool(fila and fila[0])

    def recuperar_colgados(self, silencio: str = "0 seconds") -> int:
        with self._call(SQL_RECUPERAR, (silencio,)) as cur:
            fila = cur.fetchone()
        return int(fila[0]) if fila and fila[0] is not None else 0

    def cerrar(
        self,
        reporte_id: str,
        estado: str,
        *,
        etapa: str | None = None,
        codigo: str | None = None,
        reintentable: bool = False,
        max_intentos: int = 10,
    ) -> dict[str, Any] | None:
        with self._call(
            SQL_CERRAR,
            (reporte_id, self.worker_id, estado, etapa, codigo, reintentable, max_intentos),
        ) as cur:
            return self._one(cur)

    # --- escrituras del pipeline (RPC) ------------------------------------
    def insertar_fotograma(self, fila: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        params = (
            fila["reporte_id"], fila["tipo"], fila["indice"], fila["ruta_storage"],
            fila["sha256"], fila.get("mime", "image/jpeg"), fila["tamano_bytes"],
            fila["ancho_px"], fila["alto_px"],
            fila.get("modelo_id", "redaccion-egoblur-gen2"),
            _json(fila.get("regiones_redactadas") or []),
        )
        with self._call(SQL_REGISTRAR_FOTOGRAMA, params) as cur:
            resultado = self._one(cur)
        if resultado is None:
            raise RuntimeError("registrar_fotograma_clip no devolvio fila")
        insertada = bool(resultado.pop("insertada", False))
        if not insertada:
            # La RPC ya devuelve la fila vigente; el objeto recien subido se descarta en el puerto.
            pass
        return resultado, insertada

    def borrar_fotograma(self, ruta_storage: str) -> None:
        with self._call(SQL_BORRAR_FOTOGRAMA, (ruta_storage,)):
            pass

    def marcar_estado(self, reporte_id: str, estado: str) -> None:
        with self._call(SQL_MARCAR_ESTADO, (reporte_id, self.worker_id, estado)):
            pass

    def auditar(
        self,
        accion: str,
        reporte_id: str,
        detalle: dict[str, Any] | None = None,
        *,
        resultado: str = "ok",
        objeto_tipo: str = "reporte",
        objeto_id: str | None = None,
    ) -> None:
        with self._call(
            SQL_AUDITAR,
            (reporte_id, accion, _json(detalle or {}), resultado, objeto_tipo, objeto_id),
        ):
            pass


__all__ = ["RepositorioClipsRpc"]
