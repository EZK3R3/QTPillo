"""Persistencia real de `clips_fotogramas` y lectura de la frontera CA-2 (T4/T5).

Repositorio minimo, sin ORM ni estado compartido: cada metodo abre una conexion
por llamada (`autocommit=False`, marcadores posicionales, nombres calificados
con `public.`), igual que el resto de adaptadores del worker. La escritura de
fotogramas y estado la hace el worker con `service_role`/conexion de servicio;
la RLS de `clips_fotogramas` solo habilita SELECT a los roles de lectura.

Reglas del plan que este modulo materializa:

- Toda consulta filtra por `reporte_id`; jamas se mezclan fotogramas de clips
  distintos.
- `insertar_fotograma` es idempotente por `UNIQUE(reporte_id, tipo, indice)`: un
  reintento concurrente no duplica; devuelve la fila existente con
  `insertada=False`.
- No se toca `public.evidencias`: los fotogramas originales de CA-2 solo se leen.
- Los `detalle` de auditoria portan solo `etapa`/`codigo`/conteos (sin PII).
"""

from __future__ import annotations

import json
from contextlib import contextmanager
from typing import Any, Callable, Iterator

SQL_LEER_CLIP = """
    select c.reporte_id, c.ruta_storage, c.sha256_servidor, c.tamano_bytes,
           c.mime, c.duracion_s, c.estado, r.autor_id
      from public.reportes_clips c
      join public.reportes r on r.id = c.reporte_id
     where c.reporte_id = %s
"""

SQL_LISTAR_RECIBIDOS = """
    select id, bucket, ruta_storage, tamano_bytes, mime, sha256_servidor, orden
      from public.evidencias
     where reporte_id = %s and tipo = 'original'
     order by orden, ruta_storage
"""

SQL_LISTAR_FOTOGRAMAS = """
    select id, reporte_id, tipo, indice, ruta_storage, sha256, mime,
           tamano_bytes, ancho_px, alto_px, modelo_id, regiones_redactadas, creado_en
      from public.clips_fotogramas
     where reporte_id = %s
     order by tipo, indice
"""

SQL_INSERTAR_FOTOGRAMA = """
    insert into public.clips_fotogramas
      (reporte_id, tipo, indice, ruta_storage, sha256, mime,
       tamano_bytes, ancho_px, alto_px, modelo_id, regiones_redactadas)
    values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
    on conflict (reporte_id, tipo, indice) do nothing
    returning id, reporte_id, tipo, indice, ruta_storage, sha256, mime,
              tamano_bytes, ancho_px, alto_px, modelo_id
"""

SQL_FOTOGRAMA_EXISTENTE = """
    select id, reporte_id, tipo, indice, ruta_storage, sha256, mime,
           tamano_bytes, ancho_px, alto_px, modelo_id
      from public.clips_fotogramas
     where reporte_id = %s and tipo = %s and indice = %s
"""

SQL_BORRAR_FOTOGRAMA = "delete from public.clips_fotogramas where ruta_storage = %s"

SQL_MARCAR_ESTADO = "update public.reportes_clips set estado = %s where reporte_id = %s"

SQL_AUDITAR = """
    insert into public.auditoria_log
      (actor_tipo, accion, objeto_tipo, objeto_id, reporte_id, resultado, detalle)
    values ('sistema', %s, 'reporte', %s, %s, %s, %s::jsonb)
"""

SQL_ULTIMO_FALLO = """
    select detalle
      from public.auditoria_log
     where reporte_id = %s and accion = 'clip.fallo'
     order by id desc
     limit 1
"""

SQL_OBJETIVOS = """
    select id, es_objetivo from public.vehiculos_reporte
     where reporte_id = %s and es_objetivo = true
"""

SQL_OBJETIVO_DECLARADO = """
    select (r.metadatos_captura -> 'objetivo') is not null as declarado
      from public.reportes r
     where r.id = %s
"""


def _json(valor: Any) -> str:
    return json.dumps(valor if valor is not None else {}, ensure_ascii=False)


class RepositorioClips:
    """Acceso real a `reportes_clips`, `evidencias` (lectura) y `clips_fotogramas`."""

    def __init__(self, database_url: str, *, connect: Callable[..., Any] | None = None) -> None:
        self.database_url = database_url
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

    def insertar_fotograma(self, fila: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        """Inserta el fotograma; idempotente por `UNIQUE(reporte_id, tipo, indice)`.

        Retorna `(fila, insertada)`. Si la fila ya existia, `insertada=False` y se
        devuelve la fila vigente (el `ruta_storage` puede diferir del recien subido).
        """
        params = (
            fila["reporte_id"], fila["tipo"], fila["indice"], fila["ruta_storage"],
            fila["sha256"], fila.get("mime", "image/jpeg"), fila["tamano_bytes"],
            fila["ancho_px"], fila["alto_px"], fila.get("modelo_id", "redaccion-egoblur-gen2"),
            _json(fila.get("regiones_redactadas") or []),
        )
        with self._call(SQL_INSERTAR_FOTOGRAMA, params) as cur:
            nueva = self._one(cur)
        if nueva is not None:
            return nueva, True
        with self._call(
            SQL_FOTOGRAMA_EXISTENTE, (fila["reporte_id"], fila["tipo"], fila["indice"])
        ) as cur:
            existente = self._one(cur)
        if existente is None:  # pragma: no cover - carrera extrema
            raise RuntimeError("clips_fotogramas: insercion sin fila resultante")
        return existente, False

    def borrar_fotograma(self, ruta_storage: str) -> None:
        with self._call(SQL_BORRAR_FOTOGRAMA, (ruta_storage,)):
            pass

    def marcar_estado(self, reporte_id: str, estado: str) -> None:
        with self._call(SQL_MARCAR_ESTADO, (estado, reporte_id)):
            pass

    def auditar(
        self, accion: str, reporte_id: str, detalle: dict[str, Any] | None = None,
        *, resultado: str = "ok",
    ) -> None:
        with self._call(
            SQL_AUDITAR, (accion, reporte_id, reporte_id, resultado, _json(detalle or {}))
        ):
            pass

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


__all__ = ["RepositorioClips"]
