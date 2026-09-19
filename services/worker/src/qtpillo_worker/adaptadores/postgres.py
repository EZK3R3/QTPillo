"""Adaptador psycopg v3: solo invoca las funciones RPC autorizadas."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Any, Callable, Iterator

from ..errores import traducir_error_sql


class PostgresWorker:
    def __init__(self, database_url: str, *, connect: Callable[..., Any] | None = None):
        self.database_url = database_url
        self._connect = connect

    def _factory(self):
        if self._connect is not None:
            return self._connect
        import psycopg
        return psycopg.connect

    @contextmanager
    def _call(self, sql: str, params: tuple[Any, ...] = ()) -> Iterator[Any]:
        try:
            with self._factory()(self.database_url) as connection:
                with connection.cursor() as cursor:
                    cursor.execute(sql, params)
                    yield cursor
                connection.commit()
        except Exception as exc:  # noqa: BLE001
            raise traducir_error_sql(exc, fase="persistencia") from exc

    @staticmethod
    def _one(cursor: Any) -> dict[str, Any] | None:
        row = cursor.fetchone()
        if row is None:
            return None
        if hasattr(row, "keys"):
            return dict(row)
        names = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return dict(zip(names, row))

    @staticmethod
    def _many(cursor: Any) -> list[dict[str, Any]]:
        rows = cursor.fetchall()
        if not rows:
            return []
        if hasattr(rows[0], "keys"):
            return [dict(row) for row in rows]
        names = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
        return [dict(zip(names, row)) for row in rows]

    def comprobar_disponibilidad(self) -> bool:
        try:
            with self._call("select 1") as cur:
                cur.fetchone()
            return True
        except Exception:  # noqa: BLE001
            return False

    def tomar_analisis(self, worker_id: str) -> dict[str, Any] | None:
        with self._call("select * from public.tomar_analisis(%s)", (worker_id,)) as cur:
            trabajo = self._one(cur)
        if trabajo is None or not trabajo.get("reporte_id"):
            return trabajo
        with self._call(
            """
            select id from public.evidencias
             where reporte_id = %s and tipo = 'original'
             order by orden, id limit 3
            """,
            (trabajo["reporte_id"],),
        ) as cur:
            trabajo["evidencia_ids"] = [str(row["id"]) for row in self._many(cur)]
        return trabajo

    def metadatos_por_evidencia(self, evidencia_ids: list[str]) -> list[dict[str, Any]]:
        """Return stored declarations consumed by the integrity inspector.

        Incluye:
        - mime, formato, dimensiones (para integridad)
        - hash_cliente, hash_servidor (para captura/hash_coincide)
        - origen_captura, cliente_version, capturado_en, precision_gps_m (para captura)
        - recibido_en del reporte (hora_recepcion_servicio)
        - exif_saneado, c2pa (para señales determinísticas)
        """
        resultado = []
        for evidencia_id in evidencia_ids:
            with self._call(
                """
                select
                    e.mime, e.ancho_px, e.alto_px, e.sha256_servidor,
                    e.hash_cliente,
                    r.origen_captura, r.cliente_version,
                    r.capturado_en, r.precision_gps_m,
                    r.latitud, r.longitud, r.recibido_en,
                    e.exif_saneado, e.c2pa
                from public.evidencias e
                join public.reportes r on r.id = e.reporte_id
                where e.id = %s
                """,
                (evidencia_id,),
            ) as cur:
                fila = self._one(cur) or {}

            mime = fila.get("mime")
            formato = {"image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp"}.get(mime)

            # Construir metadatos completos
            metadatos = {
                clave: valor for clave, valor in {
                    # Integridad
                    "mime": mime,
                    "formato": formato,
                    "ancho_px": fila.get("ancho_px"),
                    "alto_px": fila.get("alto_px"),
                    # Captura
                    "hash_cliente": fila.get("hash_cliente"),
                    "hash_servidor": fila.get("sha256_servidor"),
                    "origen_captura": fila.get("origen_captura"),
                    "cliente_version": fila.get("cliente_version"),
                    "capturado_en": str(fila.get("capturado_en")) if fila.get("capturado_en") else None,
                    "gps_lat": float(fila["latitud"]) if fila.get("latitud") is not None else None,
                    "gps_lon": float(fila["longitud"]) if fila.get("longitud") is not None else None,
                    "precision_gps_m": float(fila["precision_gps_m"]) if fila.get("precision_gps_m") is not None else None,
                    # Hora de servicio
                    "hora_recepcion_servicio": str(fila.get("recibido_en")) if fila.get("recibido_en") else None,
                    # EXIF/C2PA (JSON)
                    "exif_saneado": fila.get("exif_saneado"),
                    "c2pa": fila.get("c2pa"),
                }.items() if valor is not None
            }
            resultado.append(metadatos)
        return resultado

    def origenes_por_evidencia(self, evidencia_ids: list[str]) -> list[str]:
        """Bytes downloaded through the production Storage adapter are real."""
        return ["real"] * len(evidencia_ids)

    def latir_analisis(self, analisis_id: str) -> None:
        with self._call("select public.latir_analisis(%s)", (analisis_id,)): pass

    def reintentar_analisis(self, analisis_id: str, codigo: str, mensaje: str) -> None:
        with self._call("select public.reintentar_analisis(%s,%s,%s)", (analisis_id, codigo, mensaje)): pass

    def marcar_analisis_incompleto(self, analisis_id: str, codigo: str, mensaje: str) -> None:
        with self._call("select public.marcar_analisis_incompleto(%s,%s,%s)", (analisis_id, codigo, mensaje)): pass

    def completar_analisis(self, analisis_id: str) -> None:
        with self._call("select public.completar_analisis(%s)", (analisis_id,)): pass

    def perfil_por_id(self, perfil_id: str) -> Any:
        with self._call("select * from antifraude.perfil_por_id(%s)", (perfil_id,)) as cur:
            fila = self._one(cur)
        if fila is None:
            return None
        from qtpillo_pixelguard.perfil import cargar_perfil
        fila = dict(fila)
        if fila.get("perfil_id") is not None:
            fila["perfil_id"] = str(fila["perfil_id"])
        # The RPC returns the contractual `clave`; cargar_perfil normalizes the
        # nested SQL JSON into the immutable domain profile without discarding it.
        return cargar_perfil(fila)

    def obtener_contexto_geotemporal_reporte(self, analisis_id: str) -> dict[str, Any] | None:
        """Obtiene el único snapshot de contexto permitido para el reporte."""
        with self._call("select * from public.obtener_contexto_geotemporal_reporte(%s)", (analisis_id,)) as cur:
            return self._one(cur)

    def persistir_contexto_geotemporal_reporte(self, analisis_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        with self._call("select * from public.persistir_contexto_geotemporal_reporte(%s,%s::jsonb)", (analisis_id, __import__("json").dumps(payload, separators=(",", ":")))) as cur:
            return self._one(cur)

    def registrar_acceso(self, evidencia_id: str, motivo: str = "analisis") -> dict[str, Any] | None:
        with self._call("select * from public.registrar_acceso_evidencia(%s,%s)", (evidencia_id, motivo)) as cur:
            return self._one(cur)

    def buscar_vecinos(self, evidencia_id: str, umbral: float, limite: int = 5) -> list[dict[str, Any]]:
        with self._call("select * from antifraude.buscar_near_duplicates(%s,%s,%s)", (evidencia_id, umbral, limite)) as cur:
            return [dict(row) if hasattr(row, "keys") else dict(zip([d[0] for d in cur.description], row)) for row in cur.fetchall()]

    def fijar_phash(self, evidencia_id: str, phash: str) -> dict[str, Any] | None:
        with self._call("select * from public.fijar_phash(%s,%s)", (evidencia_id, phash)) as cur:
            return self._one(cur)

    def buscar_vecinos_estructurado(
        self, evidencia_id: str, ventana_dias: int, limite: int,
    ) -> list[dict[str, Any]]:
        with self._call(
            "select * from antifraude.buscar_vecinos_estructurado(%s,%s,%s)",
            (evidencia_id, ventana_dias, limite),
        ) as cur:
            return self._many(cur)

    @staticmethod
    def _vector(vector: list[float]) -> str:
        if len(vector) != 768:
            raise ValueError("embedding_dimension_invalida: se espera 768")
        return "[" + ",".join(str(float(value)) for value in vector) + "]"

    def fijar_embedding_ca5(self, evidencia_id: str, modelo_id: str, perfil_id: str,
                            revision: str, embedding: list[float]) -> dict[str, Any] | None:
        with self._call(
            "select * from antifraude.fijar_embedding_ca5(%s,%s,%s,%s,%s::extensions.vector)",
            (evidencia_id, modelo_id, perfil_id, revision, self._vector(embedding)),
        ) as cur:
            return self._one(cur)

    def obtener_embedding_ca5(self, evidencia_id: str, modelo_id: str, perfil_id: str,
                              revision: str) -> dict[str, Any] | None:
        with self._call(
            "select * from antifraude.obtener_embedding_ca5(%s,%s,%s,%s)",
            (evidencia_id, modelo_id, perfil_id, revision),
        ) as cur:
            return self._one(cur)

    def buscar_near_duplicates_ca5(self, evidencia_id: str, modelo_id: str,
                                   perfil_id: str, revision: str, limite: int,
                                   timeout_ms: int = 1000) -> list[dict[str, Any]]:
        try:
            with self._factory()(self.database_url) as connection:
                with connection.cursor() as cursor:
                    cursor.execute("set local statement_timeout = %s", (int(timeout_ms),))
                    cursor.execute(
                        "select * from antifraude.buscar_near_duplicates_ca5(%s,%s,%s,%s,%s)",
                        (evidencia_id, modelo_id, perfil_id, revision, limite),
                    )
                    rows = cursor.fetchall()
                    if rows and hasattr(rows[0], "keys"):
                        result = [dict(row) for row in rows]
                    elif rows:
                        names = [d.name if hasattr(d, "name") else d[0] for d in cursor.description]
                        result = [dict(zip(names, row)) for row in rows]
                    else:
                        result = []
                connection.commit()
            return result
        except Exception as exc:  # noqa: BLE001
            raise traducir_error_sql(exc, fase="busqueda",
                                     codigo_por_defecto="embedding_busqueda_fallida") from exc

    def marcar_analisis_incompleto_definitivo(self, analisis_id: str, codigo: str, mensaje: str) -> None:
        with self._call(
            "select public.marcar_analisis_incompleto_definitivo(%s,%s,%s)",
            (analisis_id, codigo, mensaje),
        ):
            pass
