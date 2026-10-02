"""Repositorio de avisos salientes como `qtpillo_api` o `qtpillo_worker` (psycopg 3): RPCs de los lotes 116, 118 y 132.

Cada llamada es una transacción con nombres calificados y parámetros por marcador. En la API las conexiones salen del
pool de `RepositorioPostgres` (`conexiones=servicio.conexion`: `connect_timeout`, espera acotada y
`statement_timeout` por transacción); sin `conexiones`, una conexión por llamada (el worker y las pruebas). La firma detached se guarda en base64;
el cuerpo y el hash vienen del dominio. Ninguna consulta usa la clave de servicio.

Entrega con reclamo (lote 132): antes de enviar, el aviso se reclama en una sola sentencia (`reclamar_avisos` para el
lote del worker, `reclamar_aviso` para el primer intento en línea de la API) y el reclamo dura `segundos_reclamo` aunque
la transacción ya se haya confirmado. `registrar_intento` y `marcar_resultado` pasan el `reclamo_id` que guardó el
reclamo; sin reclamo vigente la base no registra (`aviso_sin_reclamo`). Así dos procesos no entregan el mismo aviso.
"""

from __future__ import annotations

import base64
import json
import os
import socket
import threading
import time
from collections.abc import Callable, Mapping
from contextlib import AbstractContextManager
from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg

from qtpillo_dominio.casos_uso.webhook_saliente import AvisoSaliente

Conectar = Callable[..., Any]

SQL_POR_EVENTO = (
    "select to_jsonb(a) from public.avisos_salientes a where a.reporte_id = %s and a.evento_id = %s"
)
SQL_POR_ID = "select to_jsonb(a) from public.avisos_salientes a where a.aviso_id = %s"
SQL_CREAR = "select public.crear_aviso(%s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s, %s)"
SQL_INTENTO = "select public.registrar_intento(%s, %s, %s, %s, %s)"
SQL_RESULTADO = "select public.marcar_resultado(%s, %s, %s)"
# Reclamo de la entrega (lote 132): un UPDATE … RETURNING que fija reclamo_id y reclamado_hasta.
SQL_PENDIENTES = "select r from public.reclamar_avisos(%s, %s, %s) r"
SQL_RECLAMAR = "select public.reclamar_aviso(%s, %s, %s, %s)"
SQL_LIBERAR = "select public.liberar_reclamo_aviso(%s, %s)"
SQL_AVISO_PURGADO = "select public.aviso_purgado(%s)"
SQL_REPORTE_PURGADO = (
    "select exists (select 1 from public.reportes r where r.id = %s and r.estado = 'purgado') "
    "or exists (select 1 from public.avisos_salientes a where a.reporte_id = %s and a.purgado_en is not null)"
)
# Vigencia del reclamo: cubre un lote de 50 avisos con el timeout de 5 s del destino y un minuto de margen.
SEGUNDOS_RECLAMO = 330
SQL_CUERPO = "select a.cuerpo from public.avisos_salientes a where a.aviso_id = %s"
SQL_LISTAR = (
    "select to_jsonb(a) from public.avisos_salientes a "
    "where (%s::text is null or a.resultado = %s::text) "
    "  and (%s::text is null or a.destino = %s::text) "
    "  and (%s::timestamptz is null or a.actualizado_en >= %s::timestamptz) "
    "  and (%s::timestamptz is null or a.actualizado_en <= %s::timestamptz) "
    "  and (%s::text is null or (a.actualizado_en, a.aviso_id) < (%s::timestamptz, %s::uuid)) "
    "order by a.actualizado_en desc, a.aviso_id desc limit %s"
)
SQL_CONTEOS = (
    "select "
    "  count(*) filter (where a.resultado = 'enviado')::int as enviados, "
    "  count(*) filter (where a.resultado = 'no_enviado')::int as no_enviados, "
    "  count(*) filter (where a.resultado = 'pendiente')::int as pendientes "
    "from public.avisos_salientes a"
)
SQL_ULTIMO_ERROR = (
    "select i.error from public.avisos_intentos i where i.aviso_id = %s order by i.intento_n desc limit 1"
)
SQL_NUMERO = "select numero_expediente from public.reportes where id = %s"
# Reconciliación (T6): decisiones humanas finales notificables que quedaron sin aviso (caída entre la decisión y
# el hook). La lectura es como `qtpillo_worker`: no toca `decisiones` (sin privilegio) y toma acción, código y
# categoría del payload de la custodia `decision_registrada`; el cuerpo lo reconstruye el dominio al crear el aviso.
SQL_CANDIDATOS_RECONCILIACION = (
    "select jsonb_build_object("
    "'reporte_id', r.id, 'numero_expediente', r.numero_expediente, 'estado_notificado', r.estado, "
    "'evento_id', ce.id, 'secuencia', ce.secuencia, 'hash_evento', ce.hash, 'decidido_en', ce.ocurrido_en, "
    "'codigo_confirmado', nullif(ce.payload->>'codigo_confirmado', ''), "
    "'categoria_motivo', nullif(ce.payload->>'categoria', ''), "
    "'clasificacion', (select jsonb_build_object('codigo', c.codigo_infraccion, 'literal', c.literal, "
    "'confianza', c.confianza) from public.clasificaciones c where c.reporte_id = r.id "
    "order by (c.id is not distinct from r.clasificacion_vigente_id) desc, c.creado_en desc, c.id desc limit 1), "
    "'score', (select jsonb_build_object('score', s.score, 'decision_umbral', s.decision_umbral) "
    "from antifraude.scores s where s.id = r.score_vigente_id), "
    "'vehiculo', (select jsonb_build_object('tipo', v.tipo_vehiculo, 'placa', v.placa, "
    "'placa_legible', v.placa_legible, 'marca', v.marca, 'color', v.color) "
    "from public.vehiculos_reporte v where v.reporte_id = r.id and v.es_objetivo "
    "order by v.creado_en desc limit 1)) "
    "from public.reportes r "
    "join public.custodia_eventos ce on ce.reporte_id = r.id "
    "  and ce.accion = 'decision_registrada' and ce.objeto_tipo = 'decision' "
    "  and ce.secuencia = (select max(ce2.secuencia) from public.custodia_eventos ce2 "
    "     where ce2.reporte_id = r.id and ce2.accion = 'decision_registrada' and ce2.objeto_tipo = 'decision') "
    "where r.estado in ('aprobado', 'rechazado', 'duplicado') and r.decision_final_en is not null "
    "  and not exists (select 1 from public.avisos_salientes a where a.reporte_id = r.id) "
    "order by ce.ocurrido_en asc limit %s"
)
SQL_CONFIG = (
    "select valor from public.configuraciones "
    "where clave = 'webhook_saliente' and vigente_hasta is null order by version desc limit 1"
)
CONFIG_POR_DEFECTO: dict[str, object] = {"version": 1, "destino": "mock", "timeout_ms": 5000}
# Vía manual (lote 118): intervención auditada, historial distinguido, lote masivo y estadísticas del período.
SQL_INTERVENCION = "select public.registrar_intervencion_manual(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)"
SQL_HISTORIAL = (
    "select origen, intento_n, iniciado_en, ok, http_status, causa_visible, error_visible, "
    "actor_sub, actor_rol, accion, lote_id from public.historial_aviso(%s)"
)
SQL_EVENTO_MASIVO = "select public.registrar_evento_masivo(%s, %s, %s, %s, %s, %s, %s)"
SQL_ESTADISTICAS = "select public.estadisticas_avisos(%s, %s)"
SQL_POR_IDS = "select to_jsonb(a) from public.avisos_salientes a where a.aviso_id = any(%s)"


def _reclamante_por_defecto() -> str:
    """`<host>:<pid>` del proceso: identifica quién tiene el reclamo sin datos de personas."""
    return f"{socket.gethostname()}:{os.getpid()}"[:80]


def _instante(valor: object) -> datetime | None:
    if valor is None or isinstance(valor, datetime):
        return valor  # type: ignore[return-value]
    if isinstance(valor, str):
        return datetime.fromisoformat(valor.replace("Z", "+00:00"))
    return None


def _a_aviso(fila: Mapping[str, object]) -> AvisoSaliente:
    uuid_aviso = fila.get("aviso_id")
    return AvisoSaliente(
        aviso_id=uuid_aviso if isinstance(uuid_aviso, UUID) else UUID(str(uuid_aviso)),
        reporte_id=UUID(str(fila["reporte_id"])),
        evento_id=int(fila["evento_id"]),  # type: ignore[arg-type]
        numero_expediente=str(fila["numero_expediente"]),
        estado_notificado=str(fila["estado_notificado"]),
        accion=str(fila["accion"]),
        cuerpo=fila.get("cuerpo") if isinstance(fila.get("cuerpo"), Mapping) else {},  # type: ignore[arg-type]
        # La retención anula el hash del cuerpo de un aviso purgado: llega NULL y sale None, nunca el texto "None".
        hash_cuerpo=None if fila.get("hash_cuerpo") is None else str(fila["hash_cuerpo"]),
        firma_b64=None if fila.get("firma_b64") is None else str(fila["firma_b64"]),
        kid=None if fila.get("kid") is None else str(fila["kid"]),
        huella=None if fila.get("huella") is None else str(fila["huella"]),
        destino=str(fila["destino"]),
        url=None if fila.get("url") is None else str(fila["url"]),
        resultado=str(fila["resultado"]),
        intentos=int(fila["intentos"]),  # type: ignore[arg-type]
        proximo_intento_en=_instante(fila.get("proximo_intento_en")),
        ultimo_error=None if fila.get("ultimo_error") is None else str(fila["ultimo_error"]),
        actualizado_en=_instante(fila.get("actualizado_en")),
    )


class RepositorioAvisosPostgres:
    """Implementa el puerto `RepositorioAvisos` y las consultas de auditoría del worker."""

    def __init__(
        self,
        dsn: str,
        *,
        conectar: Conectar = psycopg.connect,
        conexiones: Callable[[], AbstractContextManager[Any]] | None = None,
        reclamante: str | None = None,
        segundos_reclamo: int = SEGUNDOS_RECLAMO,
    ) -> None:
        self._dsn = dsn
        self._conectar = conectar
        self._conexiones = conexiones
        self._reclamante = (reclamante or _reclamante_por_defecto())[:80]
        self._segundos_reclamo = segundos_reclamo
        # aviso_id -> (reclamo_id, vencimiento monotónico) de los avisos que este proceso reclamó y aún no cerró.
        # Cada uso lo retira y los vencidos se purgan al guardar: en un proceso de larga vida no crece sin tope.
        self._reclamos: dict[UUID, tuple[UUID, float]] = {}
        self._candado = threading.Lock()

    def _guardar_reclamo(self, fila: Mapping[str, object]) -> None:
        reclamo = fila.get("reclamo_id")
        if reclamo is None:
            return
        ahora = time.monotonic()
        with self._candado:
            for aviso, (_, vence) in list(self._reclamos.items()):
                if vence <= ahora:
                    del self._reclamos[aviso]
            self._reclamos[UUID(str(fila["aviso_id"]))] = (UUID(str(reclamo)), ahora + self._segundos_reclamo)

    def _tomar_reclamo(self, aviso_id: UUID, reclamo_id: UUID | None) -> UUID | None:
        """Retira el reclamo guardado del aviso (se usa una sola vez); uno vencido ya no sirve y no se envía."""
        with self._candado:
            guardado = self._reclamos.pop(aviso_id, None)
        if reclamo_id is not None:
            return reclamo_id
        if guardado is None or guardado[1] <= time.monotonic():
            return None
        return guardado[0]

    @property
    def segundos_reclamo(self) -> int:
        """Vigencia con la que este repositorio reclama cada aviso (segundos)."""
        return self._segundos_reclamo

    def restante_reclamo_s(self, aviso_id: UUID) -> float | None:
        """Segundos que le quedan al reclamo guardado del aviso, medidos desde que llegó la respuesta del reclamo
        (0.0 si ya venció); None si este proceso no tiene reclamo de ese aviso. La base cuenta desde su `now()`, un
        poco antes: quien publica debe dejar margen."""
        with self._candado:
            guardado = self._reclamos.get(aviso_id)
        if guardado is None:
            return None
        return max(0.0, guardado[1] - time.monotonic())

    def reclamos_guardados(self) -> int:
        """Cuántos reclamos vigentes guarda el proceso (diagnóstico y pruebas)."""
        ahora = time.monotonic()
        with self._candado:
            return sum(1 for _, vence in self._reclamos.values() if vence > ahora)

    def _conexion(self) -> Any:
        if self._conexiones is not None:
            return self._conexiones()
        return self._conectar(self._dsn, autocommit=False, prepare_threshold=None)

    def numero_por_reporte(self, reporte_id: UUID) -> str | None:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_NUMERO, (reporte_id,))
            fila = cursor.fetchone()
        return None if fila is None else str(fila[0])

    def configuracion(self) -> Mapping[str, object]:
        """Valor vigente de `configuraciones.webhook_saliente`; sin fila, el destino por defecto es mock."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_CONFIG)
            fila = cursor.fetchone()
        if fila is None or not isinstance(fila[0], Mapping):
            return dict(CONFIG_POR_DEFECTO)
        valor = {**CONFIG_POR_DEFECTO, **fila[0]}
        return valor

    def aviso_por_evento(self, reporte_id: UUID, evento_id: int) -> AvisoSaliente | None:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_POR_EVENTO, (reporte_id, evento_id))
            fila = cursor.fetchone()
        return None if fila is None else _a_aviso(fila[0])

    def aviso(self, aviso_id: UUID) -> AvisoSaliente | None:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_POR_ID, (aviso_id,))
            fila = cursor.fetchone()
        return None if fila is None else _a_aviso(fila[0])

    def cuerpo(self, aviso_id: UUID) -> Mapping[str, object] | None:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_CUERPO, (aviso_id,))
            fila = cursor.fetchone()
        return None if fila is None else fila[0]

    def ultimo_error(self, aviso_id: UUID) -> str | None:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_ULTIMO_ERROR, (aviso_id,))
            fila = cursor.fetchone()
        return None if fila is None else fila[0]

    def crear_aviso(self, aviso: AvisoSaliente, *, firma: bytes | None) -> AvisoSaliente:
        firma_b64 = None if firma is None else base64.b64encode(firma).decode("ascii")
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(
                SQL_CREAR,
                (
                    aviso.reporte_id,
                    aviso.evento_id,
                    aviso.numero_expediente,
                    aviso.estado_notificado,
                    json.dumps(aviso.cuerpo, ensure_ascii=False),
                    aviso.hash_cuerpo,
                    firma_b64,
                    aviso.kid,
                    aviso.huella,
                    aviso.destino,
                    aviso.url,
                    aviso.aviso_id,
                ),
            )
            fila = cursor.fetchone()
        return _a_aviso(fila[0])

    def reclamar(self, aviso_id: UUID, *, manual: bool = False) -> bool:
        """Reclama un aviso para entregarlo ahora; False si otro proceso tiene un reclamo vigente o el aviso no está
        disponible: en ese caso no se envía. Por turno (primer intento en línea) exige que esté pendiente y vencido;
        `manual=True` (envío de una persona, solo `qtpillo_api`) admite pendiente o no_enviado sin esperar el
        siguiente intento automático."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_RECLAMAR, (aviso_id, self._reclamante, self._segundos_reclamo, manual))
            fila = cursor.fetchone()
        if fila is None or fila[0] is None:
            return False
        self._guardar_reclamo(fila[0])
        return True

    def liberar(self, aviso_id: UUID) -> bool:
        """Suelta el reclamo guardado del aviso sin registrar intento (la entrega no llegó a intentarse) y lo retira;
        True si la base lo liberó, False si no había reclamo guardado o ya no era el vigente."""
        reclamo = self._tomar_reclamo(aviso_id, None)
        if reclamo is None:
            return False
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_LIBERAR, (aviso_id, reclamo))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def registrar_intento(
        self,
        aviso_id: UUID,
        http_status: int | None,
        ok: bool,
        error: str | None,
        *,
        reclamo_id: UUID | None = None,
    ) -> AvisoSaliente:
        """Registra el intento con el reclamo de este proceso (o el `reclamo_id` dado) y lo libera."""
        reclamo = self._tomar_reclamo(aviso_id, reclamo_id)
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_INTENTO, (aviso_id, http_status, ok, error, reclamo))
            fila = cursor.fetchone()
        return _a_aviso(fila[0])

    def marcar_resultado(self, aviso_id: UUID, resultado: str, *, reclamo_id: UUID | None = None) -> AvisoSaliente:
        """Cierra un aviso pendiente como `enviado` o `no_enviado` con su reclamo; nunca reabre uno cerrado."""
        reclamo = self._tomar_reclamo(aviso_id, reclamo_id)
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_RESULTADO, (aviso_id, resultado, reclamo))
            fila = cursor.fetchone()
        return _a_aviso(fila[0])

    def avisos_pendientes(self, lote: int = 50) -> list[AvisoSaliente]:
        """Reclama hasta `lote` avisos vencidos (`reclamar_avisos`) y los devuelve; el reclamo queda guardado para
        `registrar_intento`. Lo que otro proceso tiene reclamado no aparece."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_PENDIENTES, (self._reclamante, lote, self._segundos_reclamo))
            filas = cursor.fetchall()
        avisos = []
        for fila in filas:
            self._guardar_reclamo(fila[0])
            avisos.append(_a_aviso(fila[0]))
        return avisos

    def aviso_purgado(self, aviso_id: UUID) -> bool:
        """True si el reporte del aviso se purgó (el cuerpo ya no lleva la placa y no se reenvía)."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_AVISO_PURGADO, (aviso_id,))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def reporte_purgado(self, reporte_id: UUID) -> bool:
        """True si el reporte está purgado o alguno de sus avisos quedó purgado; la API niega el reenvío."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_REPORTE_PURGADO, (reporte_id, reporte_id))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def listar_avisos(
        self,
        *,
        resultado: str | None = None,
        destino: str | None = None,
        desde: datetime | None = None,
        hasta: datetime | None = None,
        limite: int = 20,
        cursor: tuple[datetime, UUID] | None = None,
    ) -> list[AvisoSaliente]:
        marca, identificador = (cursor if cursor is not None else (None, None))
        with self._conexion() as conexion, conexion.cursor() as cursor_db:
            cursor_db.execute(
                SQL_LISTAR,
                (
                    resultado, resultado, destino, destino, desde, desde, hasta, hasta,
                    None if marca is None else marca, None if marca is None else marca,
                    None if identificador is None else identificador, limite,
                ),
            )
            filas = cursor_db.fetchall()
        return [_a_aviso(fila[0]) for fila in filas]

    def conteos(self) -> dict[str, int]:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_CONTEOS)
            enviados, no_enviados, pendientes = cursor.fetchone()
        return {"enviados": int(enviados), "no_enviados": int(no_enviados), "pendientes": int(pendientes)}

    def registrar_intervencion_manual(
        self,
        aviso_id: UUID,
        lote_id: UUID | None,
        accion: str,
        actor_sub: str,
        actor_rol: str,
        ok: bool,
        http_status: int | None,
        causa: str | None,
        error: str | None,
        *,
        reclamo_id: UUID | None = None,
    ) -> AvisoSaliente:
        """Registra la acción humana auditada y devuelve el aviso resultante (nunca toca `intentos`); pasa el reclamo
        guardado por `reclamar(..., manual=True)` (o el dado), que la base valida y libera."""
        reclamo = self._tomar_reclamo(aviso_id, reclamo_id)
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(
                SQL_INTERVENCION,
                (aviso_id, lote_id, accion, actor_sub, actor_rol, ok, http_status, causa, error, reclamo),
            )
            fila = cursor.fetchone()
        return _a_aviso(fila[0])

    def registrar_evento_masivo(
        self,
        lote_id: UUID,
        actor_sub: str,
        actor_rol: str,
        fase: str,
        total: int,
        exitos: int,
        fallos: int,
    ) -> None:
        """Entrada agregada de auditoría de un envío masivo (`iniciado`/`completado`)."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_EVENTO_MASIVO, (lote_id, actor_sub, actor_rol, fase, total, exitos, fallos))

    def historial_aviso(self, aviso_id: UUID) -> list[Mapping[str, object]]:
        """Historial del aviso con origen distinguido (`auto`/`manual`); append-only, sin secretos."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_HISTORIAL, (aviso_id,))
            filas = cursor.fetchall()
        return [
            {
                "origen": fila[0],
                "intento_n": fila[1],
                "iniciado_en": fila[2].isoformat() if hasattr(fila[2], "isoformat") else fila[2],
                "ok": fila[3],
                "http_status": fila[4],
                "causa_visible": fila[5],
                "error_visible": fila[6],
                "actor_sub": fila[7],
                "actor_rol": fila[8],
                "accion": fila[9],
                "lote_id": None if fila[10] is None else str(fila[10]),
            }
            for fila in filas
        ]

    def estadisticas(self, desde: datetime, hasta: datetime) -> Mapping[str, object]:
        """Conteos y desgloses del período (por `actualizado_en`) como los devuelve la RPC."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_ESTADISTICAS, (desde, hasta))
            fila = cursor.fetchone()
        valor = fila[0] if fila is not None else None
        if isinstance(valor, (str, bytes)):
            valor = json.loads(valor)
        return valor if isinstance(valor, Mapping) else {}

    def avisos_por_ids(self, aviso_ids: list[UUID]) -> list[AvisoSaliente]:
        if not aviso_ids:
            return []
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_POR_IDS, (aviso_ids,))
            filas = cursor.fetchall()
        return [_a_aviso(fila[0]) for fila in filas]

    def candidatos_reconciliacion(self, lote: int = 50) -> list[Mapping[str, object]]:
        """Decisiones finales notificables sin aviso; alimenta la reconciliación del worker (T6)."""
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_CANDIDATOS_RECONCILIACION, (lote,))
            filas = cursor.fetchall()
        candidatos: list[Mapping[str, object]] = []
        for fila in filas:
            dato = fila[0]
            if isinstance(dato, (str, bytes)):
                dato = json.loads(dato)
            if isinstance(dato, Mapping):
                candidatos.append(dato)
        return candidatos


__all__ = ["CONFIG_POR_DEFECTO", "RepositorioAvisosPostgres"]