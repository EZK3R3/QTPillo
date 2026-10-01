"""Repositorio de avisos salientes como `qtpillo_api` (psycopg 3): RPCs del lote 116.

Una conexión por llamada, nombres calificados y parámetros por marcador. La firma detached se guarda en base64;
el cuerpo y el hash vienen del dominio. Ninguna consulta usa la clave de servicio.
"""

from __future__ import annotations

import base64
import json
from collections.abc import Callable, Mapping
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
SQL_INTENTO = "select public.registrar_intento(%s, %s, %s, %s)"
SQL_RESULTADO = "select public.marcar_resultado(%s, %s)"
SQL_PENDIENTES = (
    "select to_jsonb(a) from public.avisos_salientes a "
    "where a.resultado = 'pendiente' and a.intentos < 3 and (a.proximo_intento_en is null or a.proximo_intento_en <= now()) "
    "order by a.creado_en asc for update skip locked limit %s"
)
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
        hash_cuerpo=str(fila["hash_cuerpo"]),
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

    def __init__(self, dsn: str, *, conectar: Conectar = psycopg.connect) -> None:
        self._dsn = dsn
        self._conectar = conectar

    def _conexion(self) -> Any:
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

    def registrar_intento(self, aviso_id: UUID, http_status: int | None, ok: bool, error: str | None) -> AvisoSaliente:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_INTENTO, (aviso_id, http_status, ok, error))
            fila = cursor.fetchone()
        return _a_aviso(fila[0])

    def marcar_resultado(self, aviso_id: UUID, resultado: str) -> AvisoSaliente:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_RESULTADO, (aviso_id, resultado))
            fila = cursor.fetchone()
        return _a_aviso(fila[0])

    def avisos_pendientes(self, lote: int = 50) -> list[AvisoSaliente]:
        with self._conexion() as conexion, conexion.cursor() as cursor:
            cursor.execute(SQL_PENDIENTES, (lote,))
            filas = cursor.fetchall()
        return [_a_aviso(fila[0]) for fila in filas]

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