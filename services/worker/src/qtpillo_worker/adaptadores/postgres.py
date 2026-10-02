"""Adaptador psycopg v3: solo invoca las funciones RPC autorizadas."""

from __future__ import annotations

import functools
import logging
import re
import threading
from contextlib import contextmanager
from typing import Any, Callable, Iterator

from ..errores import (
    CODIGO_POSESION_PERDIDA,
    describir_error,
    mensaje_diag,
    posesion_perdida,
    traducir_error_sql,
)

log = logging.getLogger(__name__)

_OPERACION_FROM = re.compile(r"from\s+([\w.]+)\s*\(", re.IGNORECASE)
_OPERACION_SELECT = re.compile(r"select\s+([\w.]+)\s*\(", re.IGNORECASE)
_MENSAJE_MAX = 200
_CODIGO_MAX = 61
_CODIGO_CONTRATO = re.compile(r"^[a-z][a-z0-9_]{2,60}$")
_CODIGO_INVALIDO = re.compile(r"[^a-z0-9_]+")
_CODIGO_POR_DEFECTO = "error_ejecucion"
#: Segundos para abrir una conexión. Sin él, un host que no responde deja el
#: hilo bloqueado en el handshake TCP mientras el latido sigue renovando.
CONEXION_TIMEOUT_S = 10
#: Posesiones recordadas por proceso: una por corrida en curso (WORKER_CONCURRENCY ≤ 8).
_MAX_POSESIONES = 64


def conectar_psycopg() -> Callable[..., Any]:
    """`psycopg.connect` con `connect_timeout`; lo comparten todos los adaptadores."""
    import psycopg

    return functools.partial(psycopg.connect, connect_timeout=CONEXION_TIMEOUT_S)


def _sqlstate(exc: BaseException) -> str:
    """SQLSTATE sin conservar texto crudo; misma resolución que ``errores.py``."""
    return str(
        getattr(exc, "sqlstate", None)
        or getattr(exc, "pgcode", None)
        or getattr(getattr(exc, "diag", None), "sqlstate", "")
        or ""
    )


def _diag(exc: BaseException, campo: str) -> Any:
    """Campo del diagnóstico psycopg (p. ej. ``table_name``) o ``None``."""
    return getattr(getattr(exc, "diag", None), campo, None)


def _operacion(sql: str) -> str:
    """Nombre de la RPC invocada en ``sql``; ``-`` si no se reconoce.

    Reconoce la forma ``from <fn>(…)`` y la forma escalar ``select <fn>(…)``,
    conservando el nombre con schema (p. ej. ``antifraude.fijar_embedding_ca5``).
    """
    for patron in (_OPERACION_FROM, _OPERACION_SELECT):
        match = patron.search(sql)
        if match:
            return match.group(1)
    return "-"


def _mensaje_diag(exc: BaseException) -> str:
    """Mensaje primario del diagnóstico colapsado, acotado y saneado; ``-`` si no hay.

    Solo lee ``diag.message_primary``: nunca incorpora valores de ``params``. Un
    mensaje de PostgreSQL puede citar el literal rechazado; ``sanear_log`` retira
    URLs, credenciales, correos, placas y números largos antes de registrarlo.
    """
    return mensaje_diag(exc, _MENSAJE_MAX)


def _codigo_error(codigo: str) -> str:
    """Normaliza un código de dominio al contrato snake_case de las RPC.

    Garantiza ``^[a-z][a-z0-9_]{2,60}$`` (idempotente para códigos ya válidos)
    y nunca lanza: ante cualquier entrada devuelve un código seguro.
    """
    try:
        normalizado = _CODIGO_INVALIDO.sub("_", str(codigo).strip().lower())
    except Exception:  # noqa: BLE001
        return _CODIGO_POR_DEFECTO
    normalizado = normalizado.strip("_")
    if not normalizado:
        return _CODIGO_POR_DEFECTO
    if not normalizado[0].isalpha():
        normalizado = "codigo_" + normalizado
    normalizado = normalizado[:_CODIGO_MAX]
    if len(normalizado) < 3:
        normalizado = normalizado.ljust(3, "_")
    if not _CODIGO_CONTRATO.match(normalizado):
        return _CODIGO_POR_DEFECTO
    return normalizado


class PostgresWorker:
    def __init__(self, database_url: str, *, connect: Callable[..., Any] | None = None):
        self.database_url = database_url
        self._connect = connect
        # analisis_id -> (worker_id, intento) de la corrida tomada por este proceso.
        # Las funciones de la cola reciben siempre esa posesión: la base rechaza
        # (`analisis_posesion_perdida`) latir o cerrar el intento de otro worker.
        self._posesiones: dict[str, tuple[str, int]] = {}
        self._posesiones_lock = threading.Lock()

    def _factory(self):
        if self._connect is not None:
            return self._connect
        return conectar_psycopg()

    @contextmanager
    def _call(self, sql: str, params: tuple[Any, ...] = ()) -> Iterator[Any]:
        try:
            with self._factory()(self.database_url) as connection:
                with connection.cursor() as cursor:
                    cursor.execute(sql, params)
                    yield cursor
                connection.commit()
        except Exception as exc:  # noqa: BLE001
            log.warning(
                "postgres_rpc_fallida operacion=%s clase=%s sqlstate=%s mensaje=%s",
                _operacion(sql), type(exc).__name__, _sqlstate(exc) or "-",
                _mensaje_diag(exc),
            )
            traducido = traducir_error_sql(exc, fase="persistencia")
            if traducido.codigo == CODIGO_POSESION_PERDIDA:
                raise posesion_perdida() from exc
            raise traducido from exc

    # --- Posesión de la corrida ------------------------------------------------
    def recordar_posesion(self, analisis_id: Any, worker_id: str, intento: int) -> None:
        with self._posesiones_lock:
            if len(self._posesiones) >= _MAX_POSESIONES:
                self._posesiones.pop(next(iter(self._posesiones)))
            self._posesiones[str(analisis_id)] = (str(worker_id), int(intento))

    def olvidar_posesion(self, analisis_id: Any) -> None:
        with self._posesiones_lock:
            self._posesiones.pop(str(analisis_id), None)

    def posesion(
        self, analisis_id: Any, worker_id: str | None = None, intento: int | None = None,
    ) -> tuple[str | None, int | None]:
        """Posesión explícita o la recordada al tomar la corrida."""
        if worker_id is not None and intento is not None:
            return str(worker_id), int(intento)
        with self._posesiones_lock:
            recordada = self._posesiones.get(str(analisis_id))
        if recordada is None:
            log.warning("posesion_desconocida analisis=%s", analisis_id)
            return worker_id, intento
        return (
            str(worker_id) if worker_id is not None else recordada[0],
            int(intento) if intento is not None else recordada[1],
        )

    def _cerrar(self, sql: str, analisis_id: Any, args: tuple[Any, ...],
                worker_id: str | None, intento: int | None) -> None:
        """Cierre con posesión; la corrida se olvida tanto si cierra como si se perdió."""
        worker, intento_tomado = self.posesion(analisis_id, worker_id, intento)
        try:
            with self._call(sql, (analisis_id, *args, worker, intento_tomado)):
                pass
        except Exception as exc:
            if getattr(exc, "codigo", None) == CODIGO_POSESION_PERDIDA:
                self.olvidar_posesion(analisis_id)
            raise
        self.olvidar_posesion(analisis_id)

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
        if trabajo and trabajo.get("analisis_id") is not None:
            self.recordar_posesion(
                trabajo["analisis_id"], worker_id, int(trabajo.get("intento") or 0))
        if trabajo is None or not trabajo.get("reporte_id"):
            return trabajo
        # La base entrega `reporte_id` como `uuid.UUID`; se normaliza aquí, junto
        # al casteo existente de `evidencia_ids`, para que los registradores no
        # rechacen la lectura por la forma del identificador (#7152/#7155). Nunca
        # se registra el valor.
        trabajo["reporte_id"] = str(trabajo["reporte_id"])
        # La corrida queda estampada con la versión del pipeline de SU perfil;
        # registrar_neurocnt la exige (neurocnt_pipeline_no_fijado). Grant de columna
        # y política analisis_update_worker; nunca pisa un valor ya fijado. Si falla,
        # la corrida sigue (el lease ya es nuestro): NeuroCNT la cerrará con su código.
        try:
            with self._call(
                """
                update public.analisis a
                   set pipeline_version = (
                         select pp.pipeline->>'version'
                           from antifraude.perfil_por_id(a.perfil_ejecucion_id) pp)
                 where a.id = %s and a.estado = 'en_proceso' and a.pipeline_version is null
                """,
                (trabajo["analisis_id"],),
            ):
                pass
        except Exception as exc:  # noqa: BLE001 — ya registrado por _call
            log.warning("pipeline_version_no_fijada analisis=%s %s",
                        trabajo["analisis_id"], describir_error(exc))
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
                    (r.ciudad_id is not null) as ciudad_asignada,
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
                    # Geofence: la base asignó (o no) ciudad por polígono al crear el reporte.
                    "ciudad_asignada": fila.get("ciudad_asignada"),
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

    def latir_analisis(self, analisis_id: str, worker_id: str | None = None,
                       intento: int | None = None) -> bool:
        """Renueva el lease; ``False`` si la corrida ya no es de este worker/intento."""
        worker, intento_tomado = self.posesion(analisis_id, worker_id, intento)
        with self._call(
            "select public.latir_analisis(%s, p_worker_id => %s::text, p_intento => %s::integer) as vigente",
            (analisis_id, worker, intento_tomado),
        ) as cur:
            fila = self._one(cur)
        vigente = None if fila is None else next(iter(fila.values()), None)
        if vigente is False:
            self.olvidar_posesion(analisis_id)
            return False
        return True

    def liberar_analisis(self, analisis_id: str, worker_id: str | None = None,
                         intento: int | None = None) -> bool:
        """Devuelve la corrida a `pendiente` sin consumir intento (apagado ordenado)."""
        worker, intento_tomado = self.posesion(analisis_id, worker_id, intento)
        try:
            with self._call(
                "select public.liberar_analisis(%s, p_worker_id => %s::text, p_intento => %s::integer) as liberada",
                (analisis_id, worker, intento_tomado),
            ) as cur:
                fila = self._one(cur)
        finally:
            self.olvidar_posesion(analisis_id)
        return bool(fila and next(iter(fila.values()), False))

    def reintentar_analisis(self, analisis_id: str, codigo: str, mensaje: str,
                            worker_id: str | None = None, intento: int | None = None) -> None:
        self._cerrar("select public.reintentar_analisis(%s, %s, %s, p_worker_id => %s::text, p_intento => %s::integer)",
                     analisis_id, (_codigo_error(codigo), mensaje), worker_id, intento)

    def marcar_analisis_incompleto(self, analisis_id: str, codigo: str, mensaje: str,
                                   worker_id: str | None = None, intento: int | None = None) -> None:
        self._cerrar("select public.marcar_analisis_incompleto(%s, %s, %s, p_worker_id => %s::text, p_intento => %s::integer)",
                     analisis_id, (_codigo_error(codigo), mensaje), worker_id, intento)

    def completar_analisis(self, analisis_id: str, worker_id: str | None = None,
                           intento: int | None = None) -> None:
        self._cerrar("select public.completar_analisis(%s, p_worker_id => %s::text, p_intento => %s::integer)",
                     analisis_id, (), worker_id, intento)

    def declarar_origen_analisis(self, analisis_id: str, origen: str) -> None:
        """Declara el origen efectivo de la corrida apenas se conoce (declare-once).

        El RPC solo acepta `real` y es idempotente: una corrida ya real o reservada para
        simulación no se reetiqueta. El worker lo invoca temprano, fail-safe; un fallo de
        marcado nunca tumba la corrida (sub-reporta, no infla).
        """
        with self._call(
            "select public.declarar_origen_analisis(%s,%s)", (analisis_id, origen)
        ): pass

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

    def perfil_vigente(self) -> Any:
        """Perfil con el que se encolan las corridas nuevas, cargado por PixelGuard.

        Solo lo usa el preflight: una corrida siempre carga el perfil fijado en su
        fila (`perfil_por_id`). None si no hay perfil vigente.
        """
        with self._call("select * from antifraude.perfil_vigente()") as cur:
            fila = self._one(cur)
        if fila is None:
            return None
        from qtpillo_pixelguard.perfil import cargar_perfil
        fila = dict(fila)
        if fila.get("perfil_id") is not None:
            fila["perfil_id"] = str(fila["perfil_id"])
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
        # SET es una sentencia utilitaria: PostgreSQL rechaza parámetros por
        # protocolo extendido (`syntax error at or near "$1"`). El timeout se
        # interpola como literal ya validado por `int()` (nunca llega texto).
        sql_rpc = "select * from antifraude.buscar_near_duplicates_ca5(%s,%s,%s,%s,%s)"
        try:
            with self._factory()(self.database_url) as connection:
                with connection.cursor() as cursor:
                    cursor.execute(f"set local statement_timeout = {int(timeout_ms)}")
                    cursor.execute(
                        sql_rpc,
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
            # Misma advertencia que `_call`: operación, clase, sqlstate y
            # mensaje saneado; nunca params ni valores.
            log.warning(
                "postgres_rpc_fallida operacion=%s clase=%s sqlstate=%s mensaje=%s",
                _operacion(sql_rpc), type(exc).__name__, _sqlstate(exc) or "-",
                _mensaje_diag(exc),
            )
            raise traducir_error_sql(exc, fase="busqueda",
                                     codigo_por_defecto="embedding_busqueda_fallida") from exc

    def marcar_analisis_incompleto_definitivo(self, analisis_id: str, codigo: str, mensaje: str,
                                              worker_id: str | None = None,
                                              intento: int | None = None) -> None:
        self._cerrar(
            "select public.marcar_analisis_incompleto_definitivo(%s, %s, %s, p_worker_id => %s::text, p_intento => %s::integer)",
            analisis_id, (_codigo_error(codigo), mensaje), worker_id, intento)

    # --- Gobierno del productor remoto de IA generada (CA8) ------------------
    def autorizar_proveedor_ia_generada(
        self, nombre: str, proposito: str, destino_base_url: str, datos: list[str],
        retencion_modo: str | None, retencion_dias: int | None,
        retencion_vigencia: str | None, limite_costo_usd: float,
        limite_segundos: int, autorizado_por: str | None,
    ) -> str | None:
        with self._call(
            "select * from public.autorizar_proveedor_ia_generada(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (nombre, proposito, destino_base_url, datos, retencion_modo,
             retencion_dias, retencion_vigencia, limite_costo_usd,
             limite_segundos, autorizado_por),
        ) as cur:
            fila = self._one(cur)
        return None if fila is None else str(next(iter(fila.values())))

    def registrar_aceptacion_proveedor(
        self, proveedor_id: str, servicio: str, modelo: str, revision: str,
        prompt: str, imagen_sha256: str, transferencia_id: str | None,
    ) -> str | None:
        with self._call(
            "select * from public.registrar_aceptacion_proveedor(%s,%s,%s,%s,%s,%s,%s)",
            (proveedor_id, servicio, modelo, revision, prompt, imagen_sha256,
             transferencia_id),
        ) as cur:
            fila = self._one(cur)
        return None if fila is None else str(next(iter(fila.values())))

    def reservar_transferencia_ia_generada(
        self, version: str, proveedor_nombre: str, contexto: str, muestra_id: str | None,
        servicio: str, modelo: str, revision: str, prompt: str,
        costo_estimado: float | None, datos: list[str],
    ) -> str | None:
        with self._call(
            "select * from public.reservar_transferencia_ia_generada(%s,%s,%s,%s,%s,%s,%s,%s,%s::numeric,%s)",
            (version, proveedor_nombre, contexto, muestra_id, servicio, modelo,
             revision, prompt, costo_estimado, datos),
        ) as cur:
            fila = self._one(cur)
        return None if fila is None else str(next(iter(fila.values())))

    def cerrar_transferencia_ia_generada(
        self, transferencia_id: str, resultado: str, volumen_bytes: int | None,
        costo_usd: float | None, eliminacion_verificada: bool,
    ) -> None:
        with self._call(
            "select public.cerrar_transferencia_ia_generada(%s,%s,%s,%s::numeric,%s)",
            (transferencia_id, resultado, volumen_bytes, costo_usd,
             eliminacion_verificada),
        ):
            pass

    def consultar_cache_ia_generada(
        self, sha256: str, servicio: str, modelo: str, revision: str, prompt: str,
    ) -> dict[str, Any] | None:
        with self._call(
            "select * from public.consultar_cache_ia_generada(%s,%s,%s,%s,%s)",
            (sha256, servicio, modelo, revision, prompt),
        ) as cur:
            return self._one(cur)

    def fijar_cache_ia_generada(
        self, sha256: str, proveedor_nombre: str, servicio: str, modelo: str,
        revision: str, prompt: str, estado: str, clasificacion: str | None,
        indicador: float | None, confianza: float | None,
    ) -> dict[str, Any] | None:
        with self._call(
            "select * from public.fijar_cache_ia_generada(%s,%s,%s,%s,%s,%s,%s,%s,%s::numeric,%s::numeric)",
            (sha256, proveedor_nombre, servicio, modelo, revision, prompt,
             estado, clasificacion, indicador, confianza),
        ) as cur:
            return self._one(cur)

    def preparar_benchmark_ia_generada(
        self, version: str, particion: str = "test"
    ) -> list[dict[str, Any]]:
        if not version or particion != "test":
            raise ValueError("benchmark IA requiere version y particion test explícitas")
        with self._call(
            "select * from public.preparar_benchmark_ia_generada(%s,%s)",
            (version, particion),
        ) as cur:
            return self._many(cur)

    def consultar_autorizacion_proveedor_ia_generada(self, nombre: str) -> dict[str, Any] | None:
        with self._call(
            "select * from public.consultar_autorizacion_proveedor_ia_generada(%s)",
            (nombre,),
        ) as cur:
            return self._one(cur)

    def consultar_aceptacion_proveedor_ia_generada(
        self, servicio: str, modelo: str, revision: str, prompt: str,
    ) -> bool:
        with self._call(
            "select public.consultar_aceptacion_proveedor_ia_generada(%s,%s,%s,%s)",
            (servicio, modelo, revision, prompt),
        ) as cur:
            fila = self._one(cur)
        return bool(next(iter(fila.values()))) if fila else False

    def hay_transferencias_abiertas_ia_generada(self, version: str) -> bool:
        with self._call(
            "select public.transferencias_ia_generadas_abiertas(%s)", (version,)
        ) as cur:
            fila = self._one(cur)
        return bool(next(iter(fila.values()))) if fila else False

    def modelo_ia_activo(self, clave: str) -> bool:
        """Estado de vigencia de un modelo en el catálogo (migración 04).

        `modelos_ia` es catálogo de lectura pública con GRANT para
        `qtpillo_worker` (lote 14), así que se consulta directo. Un modelo
        retirado se marca `activo=false` y nunca se borra.
        """
        with self._call(
            "select activo from public.modelos_ia where clave = %s", (clave,)
        ) as cur:
            fila = self._one(cur)
        return bool(fila and fila.get("activo"))

    # --- Gobierno del productor local de splicing/copy-move (CA9) -------------
    # Mismo patrón RPC-only que CA8: el worker solo invoca funciones
    # SECURITY DEFINER; nunca toca las tablas de proveedores/transferencias.
    def autorizar_proveedor_splicing(
        self, nombre: str, proposito: str, destino_base_url: str, datos: list[str],
        retencion_modo: str | None, retencion_dias: int | None,
        retencion_vigencia: str | None, limite_costo_usd: float,
        limite_segundos: int, autorizado_por: str | None,
    ) -> str | None:
        with self._call(
            "select * from public.autorizar_proveedor_splicing(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (nombre, proposito, destino_base_url, datos, retencion_modo,
             retencion_dias, retencion_vigencia, limite_costo_usd,
             limite_segundos, autorizado_por),
        ) as cur:
            fila = self._one(cur)
        return None if fila is None else str(next(iter(fila.values())))

    def registrar_aceptacion_proveedor_splicing(
        self, proveedor_id: str, servicio: str, modelo: str, revision: str,
        prompt: str, imagen_sha256: str, transferencia_id: str | None,
    ) -> str | None:
        with self._call(
            "select * from public.registrar_aceptacion_proveedor_splicing(%s,%s,%s,%s,%s,%s,%s)",
            (proveedor_id, servicio, modelo, revision, prompt, imagen_sha256,
             transferencia_id),
        ) as cur:
            fila = self._one(cur)
        return None if fila is None else str(next(iter(fila.values())))

    def consultar_aceptacion_proveedor_splicing(
        self, servicio: str, modelo: str, revision: str, prompt: str,
    ) -> bool:
        with self._call(
            "select public.consultar_aceptacion_proveedor_splicing(%s,%s,%s,%s)",
            (servicio, modelo, revision, prompt),
        ) as cur:
            fila = self._one(cur)
        return bool(next(iter(fila.values()))) if fila else False

    def reservar_transferencia_splicing(
        self, version: str, proveedor_nombre: str, contexto: str,
        muestra_id: str | None, servicio: str, modelo: str, revision: str,
        prompt: str, costo_estimado: float | None, datos: list[str],
    ) -> str | None:
        with self._call(
            "select * from public.reservar_transferencia_splicing(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (version, proveedor_nombre, contexto, muestra_id, servicio, modelo,
             revision, prompt, costo_estimado, datos),
        ) as cur:
            fila = self._one(cur)
        return None if fila is None else str(next(iter(fila.values())))

    def cerrar_transferencia_splicing(
        self, transferencia_id: str, resultado: str, volumen_bytes: int | None,
        costo_usd: float | None, eliminacion_verificada: bool,
    ) -> None:
        with self._call(
            "select public.cerrar_transferencia_splicing(%s,%s,%s,%s,%s)",
            (transferencia_id, resultado, volumen_bytes, costo_usd,
             eliminacion_verificada),
        ):
            pass

    def transferencias_splicing_abiertas(self, version: str) -> bool:
        with self._call(
            "select public.transferencias_splicing_abiertas(%s)", (version,)
        ) as cur:
            fila = self._one(cur)
        return bool(next(iter(fila.values()))) if fila else False
