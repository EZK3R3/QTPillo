"""Conexión `qtpillo_api` con psycopg 3 (puerto `RepositorioServicio`; DA-24, DA-36).

Cada llamada es una transacción (`autocommit=False`, `prepare_threshold=None` para el pooler) con nombres siempre
calificados (`public.`; el `search_path` no se confía) y parámetros por marcador, nunca interpolados.

Conexiones: los servicios componen el repositorio con `RepositorioPostgres.con_pool(dsn, LimitesConexion)`, un
`psycopg_pool.ConnectionPool` acotado (`maximo` conexiones, `espera_segundos` para obtener una y `max_en_espera`
llamadas esperando; pasado eso, `base_datos_no_disponible` al instante), con `connect_timeout` corto y la conexión
comprobada al entregarla (`check_connection`). Cada transacción fija `SET LOCAL statement_timeout` con
`set_config('statement_timeout', …, true)`: el pooler de Supabase ignora `options`/`PGOPTIONS` y el rol tiene un
límite mucho más largo, así que el límite tiene que viajar dentro de la transacción. El pool se abre sin esperar (el
proceso arranca aunque la base no responda) y se cierra con `cerrar()` al apagar. `RepositorioPostgres(dsn,
conectar=…)` conserva el modo de una conexión por llamada (pruebas y servicios que aún no usan el pool).

Solo `registrar_decision`
fija `request.jwt.claims` con `set_config(..., true)` y llama a `registrar_decision_api` en la MISMA transacción;
firma, sello, constancias y auditoría van en transacciones propias sin claims. Los errores se traducen por prefijo del
mensaje y SQLSTATE (`traduccion.py`); el texto de la base nunca sale de aquí.

Integración (tools MCP y espejo REST): `expediente_integracion`, `listar_reportes`, `estadisticas` y
`reporte_id_por_numero` leen como `qtpillo_api` (políticas `_select_api`: la fila llega completa y la minimización es
del dominio); `registrar_decision_mcp` fija los claims del validador y llama a `registrar_decision_mcp` en la misma
transacción. `auditoria_log.resultado` es el enum `ok | error | denegado`: un `code` del dominio se guarda como
`denegado` o `error` y viaja en `detalle.codigo`.
"""

from __future__ import annotations

import json
import os
import threading
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import psycopg
from psycopg_pool import ConnectionPool

from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import (
    AccesoOAuth,
    ClienteOAuth,
    ConfirmacionDecision,
    ConfirmacionPendiente,
    Cursor,
    DecisionBase,
    DecisionIntegracionBase,
    EventoCustodia,
    FiltrosListado,
    RegistroAuditoria,
    RotacionOAuth,
    TransaccionOAuth,
)

from qtpillo_adaptadores.configuracion import ErrorConfiguracion
from qtpillo_adaptadores.traduccion import (
    LISTA_DECISION,
    LISTA_FIRMA,
    LISTA_SELLO,
    LISTA_VACIA,
    ListaBlanca,
    traducir,
)

Conectar = Callable[..., Any]
OPCIONES_CONEXION: Mapping[str, object] = {"autocommit": False, "prepare_threshold": None}
SQL_STATEMENT_TIMEOUT = "select set_config('statement_timeout', %s, true)"
NOMBRE_POOL = "qtpillo_api"
# variable → (campo de `LimitesConexion`, mínimo, máximo); el defecto es el del campo.
VARIABLES_CONEXION: Mapping[str, tuple[str, int, int]] = {
    "QTPILLO_DB_POOL_MINIMO": ("minimo", 0, 20),
    "QTPILLO_DB_POOL_MAXIMO": ("maximo", 1, 50),
    "QTPILLO_DB_POOL_EN_ESPERA": ("max_en_espera", 0, 1000),
    "QTPILLO_DB_POOL_ESPERA_SEGUNDOS": ("espera_segundos", 1, 60),
    "QTPILLO_DB_CONNECT_TIMEOUT_SEGUNDOS": ("connect_timeout_segundos", 1, 60),
    "QTPILLO_DB_STATEMENT_TIMEOUT_MS": ("statement_timeout_ms", 100, 120_000),
}


@dataclass(frozen=True)
class LimitesConexion:
    """Topes de las conexiones `qtpillo_api` del proceso.

    El destino es el pooler de sesión de Supabase (puerto 5432), donde cada conexión del pool ocupa una conexión del
    servidor mientras vive: el pool es pequeño (`maximo` 5) y mantiene `minimo` 1 abierta. `espera_segundos` (5) es lo
    que una llamada espera por una conexión libre y `max_en_espera` (20) cuántas pueden esperar a la vez; con más, o
    pasado el plazo, la llamada falla al instante con `base_datos_no_disponible` en lugar de ocupar un hilo del
    threadpool. `connect_timeout_segundos` (5) acota abrir una conexión (psycopg esperaría 130 s) y
    `statement_timeout_ms` (10 000) cada sentencia de la transacción. `vida_maxima_segundos` (1800) e
    `inactiva_maxima_segundos` (300) renuevan las conexiones para que el pooler no las corte por su cuenta.
    """

    minimo: int = 1
    maximo: int = 5
    max_en_espera: int = 20
    espera_segundos: int = 5
    connect_timeout_segundos: int = 5
    statement_timeout_ms: int = 10_000
    vida_maxima_segundos: float = 1800.0
    inactiva_maxima_segundos: float = 300.0

    @classmethod
    def desde_entorno(cls, entorno: Mapping[str, str] | None = None) -> LimitesConexion:
        """Lee `QTPILLO_DB_POOL_*`, `QTPILLO_DB_CONNECT_TIMEOUT_SEGUNDOS` y `QTPILLO_DB_STATEMENT_TIMEOUT_MS`; vacías,
        el defecto; fuera de rango, `ErrorConfiguracion` con el nombre de la variable y nunca su valor."""
        env = os.environ if entorno is None else entorno
        valores: dict[str, int] = {}
        for variable, (campo, minimo, maximo) in VARIABLES_CONEXION.items():
            texto = (env.get(variable) or "").strip()
            if not texto:
                continue
            try:
                valor = int(texto)
            except ValueError:
                raise ErrorConfiguracion(f"{variable}: entero entre {minimo} y {maximo}") from None
            if not minimo <= valor <= maximo:
                raise ErrorConfiguracion(f"{variable}: entero entre {minimo} y {maximo}")
            valores[campo] = valor
        limites = cls(**valores)
        if limites.minimo > limites.maximo:
            raise ErrorConfiguracion("QTPILLO_DB_POOL_MINIMO: no mayor que QTPILLO_DB_POOL_MAXIMO")
        return limites


CLAVES_CLAIMS = ("sub", "role", "aud", "exp", "is_anonymous")
ROL_AUDITORIA = "api"
ACCION_CONSTANCIA = "api.original_recibido"
ACCION_CONSTANCIA_CLIP = "api.clip_recibido"

SQL_SET_CLAIMS = "select set_config('request.jwt.claims', %s, true)"
SQL_REGISTRAR_DECISION = (
    "select decision_id, creado_en, estado_reporte, evento_id, secuencia, hash "
    "from public.registrar_decision_api(%s, %s::jsonb)"
)
SQL_VERIFICAR_EXPEDIENTE = "select public.verificar_expediente(%s)"
SQL_AUTENTICAR_CLIENTE = "select id, nombre, scopes from public.autenticar_cliente_integracion(%s)"
SQL_CLAVE_VIGENTE = (
    "select id from public.claves_firma where huella = %s and vigente_hasta is null "
    "order by vigente_desde desc limit 1"
)
SQL_FIRMAR_EVENTO = "select public.firmar_evento(%s, %s, %s)"
SQL_EVENTO_FIRMADO = "select firma is not null from public.custodia_eventos where id = %s"
SQL_SOLICITAR_SELLO = "select public.solicitar_sello_expediente(%s, %s, %s, %s::jsonb)"
SQL_CONSTANCIA = (
    "select detalle->>'sha256' from public.auditoria_log "
    "where accion = %s and actor_id = %s and detalle->>'ruta_sha256' = %s order by id desc limit 1"
)
# Constancia del clip (lote 123): las funciones SECURITY DEFINER concentran la lectura/escritura
# de auditoria_log para el clip, espejo de la constancia del original.
SQL_CONSTANCIA_CLIP = "select public.constancia_clip(%s, %s)"
SQL_REGISTRAR_CONSTANCIA_CLIP = "select public.registrar_constancia_clip(%s, %s, %s, %s, %s, %s)"
SQL_REGISTRAR_DECISION_MCP = (
    "select decision_id, creado_en, estado_reporte, evento_id, secuencia, hash, repetida "
    "from public.registrar_decision_mcp(%s, %s::jsonb, %s)"
)
SQL_REPORTE_POR_NUMERO = "select id from public.reportes where numero_expediente = %s"
# OAuth / confirmaciones del canal OpenCode (lote 95): puertas con solo hashes.
SQL_OAUTH_REGISTRAR_CLIENTE = "select public.mcp_oauth_registrar_cliente(%s, %s, %s)"
SQL_OAUTH_CLIENTE = "select client_id, nombre, redirect_uris from public.mcp_oauth_cliente(%s)"
SQL_OAUTH_CREAR_TRANSACCION = "select public.mcp_oauth_crear_transaccion(%s, %s, %s, %s, %s, %s)"
SQL_OAUTH_TRANSACCION = (
    "select client_id, redirect_uri, state, challenge, metodo, estado, expira_en, uid from public.mcp_oauth_transaccion(%s)"
)
SQL_OAUTH_APROBAR = "select public.mcp_oauth_aprobar_transaccion(%s, %s, %s, %s)"
SQL_OAUTH_CANCELAR = "select public.mcp_oauth_cancelar_transaccion(%s)"
SQL_OAUTH_CANJEAR = (
    "select uid, grant_id from public.mcp_oauth_canjear_codigo(%s, %s, %s, %s, %s, %s, %s, %s)"
)
SQL_OAUTH_RESOLVER = "select uid, client_id, grant_id from public.mcp_oauth_resolver_access(%s)"
# Lote 117: el refresh rota solo para su client_id y la decisión de OpenCode consume la confirmación en su transacción.
SQL_OAUTH_ROTAR = "select uid, client_id, grant_id, expira_en from public.mcp_oauth_rotar_refresh(%s, %s, %s, %s, %s)"
SQL_REGISTRAR_DECISION_MCP_CONFIRMADA = (
    "select decision_id, creado_en, estado_reporte, evento_id, secuencia, hash, repetida "
    "from public.registrar_decision_mcp_confirmada(%s, %s::jsonb, %s, %s, %s)"
)
LISTA_DECISION_CONFIRMADA: ListaBlanca = {
    **LISTA_DECISION,
    "confirmacion_requerida": ("confirmacion_requerida", "conflicto"),
    "confirmacion_rechazada": ("confirmacion_rechazada", "prohibido"),
}
SQL_OAUTH_REVOCAR = "select public.mcp_oauth_revocar_grant(%s)"
SQL_CONF_SOLICITAR = "select id, estado from public.mcp_confirmacion_solicitar(%s, %s, %s, %s, %s, %s)"
SQL_CONF_RESOLVER = "select id, estado from public.mcp_confirmacion_resolver(%s, %s, %s, %s, %s)"
SQL_CONF_CONFIRMAR = "select public.mcp_confirmacion_confirmar(%s, %s, %s)"
SQL_CONF_CANCELAR = "select public.mcp_confirmacion_cancelar(%s, %s)"
SQL_CONF_PENDIENTES = "select id, numero_expediente, accion, expira_en from public.mcp_confirmacion_pendientes(%s)"
# Clasificación vigente: la que fija `reportes.clasificacion_vigente_id`; si aún no hay, la propuesta más reciente.
_CLASIFICACION_ORDEN = "order by (c.id is not distinct from r.clasificacion_vigente_id) desc, c.creado_en desc, c.id desc"
SQL_EXPEDIENTE_INTEGRACION = (
    "select jsonb_build_object("
    "'numero_expediente', r.numero_expediente, 'estado', r.estado, 'ciudad', ci.nombre, "
    "'recibido_en', r.recibido_en, 'capturado_en', r.capturado_en, 'latitud', r.latitud, 'longitud', r.longitud, "
    "'analisis', (select jsonb_build_object('version', a.version, 'estado', a.estado, 'origen_dato', a.origen_dato) "
    "from public.analisis a where a.reporte_id = r.id order by a.version desc limit 1), "
    "'clasificacion', (select jsonb_build_object('fuente', c.fuente, 'codigo', c.codigo_infraccion, "
    "'literal', c.literal, 'confianza', c.confianza) from public.clasificaciones c where c.reporte_id = r.id "
    f"{_CLASIFICACION_ORDEN} limit 1), "
    "'score', (select jsonb_build_object('score', s.score, 'decision_umbral', s.decision_umbral, "
    "'umbral_bajo', s.umbral_bajo, 'umbral_alto', s.umbral_alto, 'revision_sugerida', s.revision_sugerida, "
    "'calculado_en', s.calculado_en) from antifraude.scores s where s.id = r.score_vigente_id), "
    "'vehiculo', (select jsonb_build_object('tipo', v.tipo_vehiculo, 'placa', v.placa, 'placa_legible', v.placa_legible) "
    "from public.vehiculos_reporte v where v.reporte_id = r.id and v.es_objetivo limit 1), "
    "'decision', (select jsonb_build_object('accion', d.accion, 'codigo_confirmado', d.codigo_confirmado, "
    "'categoria_motivo', d.categoria_motivo, 'via', d.via, 'creado_en', d.creado_en) "
    "from public.decisiones d where d.reporte_id = r.id order by d.creado_en desc, d.id desc limit 1), "
    "'evidencias', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'tipo', e.tipo, 'orden', e.orden, "
    "'sha256', e.sha256_servidor, 'purgada', e.purgado_en is not null) order by e.tipo, e.orden, e.id) "
    "from public.evidencias e where e.reporte_id = r.id), '[]'::jsonb), "
    "'cadena', (select jsonb_build_object('integra', vc.integra, 'eventos', vc.eventos, 'hash_cabeza', vc.hash_cabeza) "
    "from public.verificar_cadena(r.id) vc)) "
    "from public.reportes r left join public.ciudades ci on ci.codigo_dane = r.ciudad_id "
    "where r.numero_expediente = %s"
)
# El listado de integración muestra los reportes que llegaron a revisión humana: la cadena de custodia conserva
# `estado_cambiado {a: en_revision}` aunque el reporte avance, vuelva a análisis (`devuelto`) o se purgue, y el
# número de expediente existe desde la creación, así que ya no distingue esos reportes.
SQL_LISTAR_REPORTES = (
    "select r.id, r.numero_expediente, r.estado, ci.nombre, r.recibido_en, cl.codigo_infraccion, s.score, "
    "s.decision_umbral "
    "from public.reportes r "
    "left join public.ciudades ci on ci.codigo_dane = r.ciudad_id "
    "left join antifraude.scores s on s.id = r.score_vigente_id "
    "left join lateral (select c.codigo_infraccion from public.clasificaciones c where c.reporte_id = r.id "
    f"{_CLASIFICACION_ORDEN} limit 1) cl on true "
    "where r.numero_expediente is not null "
    "and exists (select 1 from public.custodia_eventos ce where ce.reporte_id = r.id "
    "and ce.accion = 'estado_cambiado' and ce.payload->>'a' = 'en_revision') "
    "and (%(estados)s::public.estado_reporte[] is null or r.estado = any(%(estados)s::public.estado_reporte[])) "
    "and (%(ciudad)s::text is null or lower(ci.nombre) = lower(%(ciudad)s::text) or r.ciudad_id = %(ciudad)s::text) "
    "and (%(desde)s::timestamptz is null or r.recibido_en >= %(desde)s::timestamptz) "
    "and (%(hasta)s::timestamptz is null or r.recibido_en <= %(hasta)s::timestamptz) "
    "and (%(codigo)s::text is null or cl.codigo_infraccion = %(codigo)s::text) "
    "and (%(cursor_en)s::timestamptz is null or (r.recibido_en, r.id) < (%(cursor_en)s::timestamptz, %(cursor_id)s::uuid)) "
    "order by r.recibido_en desc, r.id desc limit %(limite)s"
)
SQL_COBERTURA = (
    "select corridas_totales, corridas_reales, corridas_simuladas, pct_real, contextos_simulados "
    "from public.v_cobertura_metricas"
)
SQL_METRICAS_FRAUDE = (
    "select categoria, vp, fp, fn, vn, precision, recall, f1 from public.v_metricas_fraude order by categoria"
)
SQL_METRICAS_CLASIFICACION = (
    "select codigo_esperado, muestras, aciertos, accuracy from public.v_metricas_clasificacion "
    "order by codigo_esperado nulls last"
)
SQL_METRICAS_OCR = "select muestras, aciertos, exactitud from public.v_metricas_ocr"
SQL_LATENCIAS = (
    "select etapa, ejecuciones, p50_ms, p95_ms, total_p50_ms, total_p95_ms from public.v_latencias_etapas order by etapa"
)
SQL_INTEGRIDAD = (
    "select count(*), count(*) filter (where integra), max(pct_integros) from public.v_integridad_cadena"
)
SQL_GUARDRAILS = (
    "select muestras, detectadas, tasa_deteccion, clasificaciones_desviadas, tasa_desviacion, texto_en_imagen "
    "from public.v_metricas_guardrails"
)
# Conteos del mismo origen que las métricas: el de la última corrida de cada reporte.
_ULTIMA_CORRIDA = (
    "with ultima as (select distinct on (a.reporte_id) a.reporte_id, a.origen_dato from public.analisis a "
    "order by a.reporte_id, a.version desc) "
)
SQL_CONTEOS_ESTADO = (
    _ULTIMA_CORRIDA + "select r.estado, count(*) from public.reportes r join ultima u on u.reporte_id = r.id "
    "where u.origen_dato = %s::public.origen_dato group by r.estado order by r.estado"
)
SQL_CONTEOS_CODIGO = (
    _ULTIMA_CORRIDA + "select c.codigo_infraccion, count(*) from public.reportes r "
    "join ultima u on u.reporte_id = r.id join public.clasificaciones c on c.id = r.clasificacion_vigente_id "
    "where u.origen_dato = %s::public.origen_dato and c.codigo_infraccion is not null "
    "group by c.codigo_infraccion order by c.codigo_infraccion"
)
RESULTADOS_AUDITORIA = frozenset({"ok", "error", "denegado"})
RESULTADOS_DENEGADOS = frozenset(
    {
        "api_key_invalida",
        "scope_insuficiente",
        "validador_invalido",
        "decision_autoevaluacion",
        "confirmacion_rechazada",
        "limite_llamadas",
        "acceso_denegado",
        "token_invalido",
        "decision_no_autorizada",
        "no_autorizado",
    }
)
SQL_INSERT_AUDITORIA = (
    "insert into public.auditoria_log "
    "(actor_tipo, actor_id, rol, accion, cliente_integracion_id, ip, user_agent, resultado, duracion_ms, detalle, "
    "objeto_tipo, objeto_id, reporte_id) "
    "values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)"
)


def _json(datos: Mapping[str, object]) -> str:
    return json.dumps(datos, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)


def _numero(valor: object) -> object:
    """`numeric` llega como `Decimal`: al contrato JSON le basta `float`."""
    return float(valor) if isinstance(valor, Decimal) else valor


def _texto(valor: object) -> object:
    return None if valor is None else str(valor)


def resultado_para_base(resultado: str, detalle: Mapping[str, object]) -> tuple[str, dict[str, object]]:
    """`auditoria_log.resultado` es el enum `ok | error | denegado`: el `code` del dominio viaja en `detalle.codigo`."""
    limpio = dict(detalle)
    if resultado in RESULTADOS_AUDITORIA:
        return resultado, limpio
    limpio.setdefault("codigo", resultado)
    return ("denegado" if resultado in RESULTADOS_DENEGADOS else "error"), limpio


def claims_para_base(usuario: Usuario) -> str:
    """JSON con los claims verificados que la base lee como una sesión de Supabase Auth (`sub`, `role`, `is_anonymous`…)."""
    claims = {clave: usuario.claims[clave] for clave in CLAVES_CLAIMS if clave in usuario.claims}
    claims["sub"] = str(usuario.uid)
    claims["role"] = "authenticated"
    claims["is_anonymous"] = bool(usuario.anonimo)
    return _json(claims)


def crear_pool(dsn: str, limites: LimitesConexion) -> ConnectionPool:
    """`ConnectionPool` cerrado (lo abre `RepositorioPostgres.abrir` o la primera llamada) con los topes de `limites`."""
    return ConnectionPool(
        dsn,
        kwargs={**OPCIONES_CONEXION, "connect_timeout": limites.connect_timeout_segundos},
        min_size=limites.minimo,
        max_size=limites.maximo,
        open=False,
        check=ConnectionPool.check_connection,
        name=NOMBRE_POOL,
        timeout=float(limites.espera_segundos),
        max_waiting=limites.max_en_espera,
        max_lifetime=limites.vida_maxima_segundos,
        max_idle=limites.inactiva_maxima_segundos,
    )


class RepositorioPostgres:
    """`RepositorioServicio` sobre `qtpillo_api`: con pool (`con_pool`, el de los servicios) o con una conexión por
    llamada (`conectar`, el de las pruebas); la interfaz pública es la misma en los dos modos."""

    def __init__(
        self,
        dsn: str,
        *,
        conectar: Conectar = psycopg.connect,
        pool: ConnectionPool | None = None,
        statement_timeout_ms: int | None = None,
    ) -> None:
        self._dsn = dsn
        self._conectar = conectar
        self._pool = pool
        self._statement_timeout = None if statement_timeout_ms is None else str(int(statement_timeout_ms))
        self._abierto = False
        self._lock = threading.Lock()

    @classmethod
    def con_pool(cls, dsn: str, limites: LimitesConexion | None = None) -> RepositorioPostgres:
        limites = limites or LimitesConexion()
        return cls(dsn, pool=crear_pool(dsn, limites), statement_timeout_ms=limites.statement_timeout_ms)

    def abrir(self) -> None:
        """Abre el pool sin esperar conexiones (idempotente); sin pool no hace nada."""
        if self._pool is None or self._abierto:
            return
        with self._lock:
            if not self._abierto:
                self._pool.open(wait=False)
                self._abierto = True

    def cerrar(self, timeout: float = 5.0) -> None:
        """Cierra el pool; las llamadas posteriores fallan con `base_datos_no_disponible`."""
        if self._pool is not None:
            self._pool.close(timeout=timeout)

    @contextmanager
    def _conexion(self) -> Iterator[Any]:
        """Conexión en transacción: del pool (se devuelve al salir) o nueva (se cierra al salir). El `with` de psycopg
        confirma o deshace según termine el bloque."""
        if self._pool is None:
            try:
                conexion = self._conectar(self._dsn, **OPCIONES_CONEXION)
            except psycopg.Error as exc:
                raise ErrorDominio("base_datos_no_disponible", "dependencia") from exc
            with conexion:
                yield conexion
            return
        try:
            self.abrir()
            conexion = self._pool.getconn()
        except psycopg.Error as exc:  # PoolTimeout, TooManyRequests y PoolClosed heredan de OperationalError
            raise ErrorDominio("base_datos_no_disponible", "dependencia") from exc
        try:
            with conexion:  # una conexión del pool no se cierra al salir del `with`: vuelve con `putconn`
                yield conexion
        finally:
            self._pool.putconn(conexion)

    @contextmanager
    def conexion(self) -> Iterator[Any]:
        """Conexión en transacción con el `statement_timeout` de este repositorio, para otro repositorio que comparte
        el pool (p. ej. `RepositorioAvisosPostgres(dsn, conexiones=servicio.conexion)`); confirma o deshace al salir."""
        with self._conexion() as conexion:
            if self._statement_timeout is not None:
                with conexion.cursor() as cursor:
                    cursor.execute(SQL_STATEMENT_TIMEOUT, (self._statement_timeout,))
            yield conexion

    @contextmanager
    def _transaccion(self, lista: ListaBlanca, *, code_duplicado: str = "conflicto") -> Iterator[Any]:
        try:
            with self._conexion() as conexion, conexion.cursor() as cursor:
                if self._statement_timeout is not None:
                    cursor.execute(SQL_STATEMENT_TIMEOUT, (self._statement_timeout,))
                yield cursor
        except psycopg.Error as exc:
            diag = getattr(exc, "diag", None)
            mensaje = (getattr(diag, "message_primary", None) or str(exc)) if diag is not None else str(exc)
            detalle = getattr(diag, "message_detail", None) if diag is not None else None
            raise traducir(
                sqlstate=exc.sqlstate, mensaje=mensaje, detalle=detalle, lista=lista, code_duplicado=code_duplicado
            ) from exc

    # ---------------------------------------------------------------- decisión (con claims)

    def registrar_decision(self, usuario: Usuario, reporte_id: UUID, solicitud: Mapping[str, object]) -> DecisionBase:
        with self._transaccion(LISTA_DECISION, code_duplicado="decision_duplicada") as cursor:
            cursor.execute(SQL_SET_CLAIMS, (claims_para_base(usuario),))
            cursor.execute(SQL_REGISTRAR_DECISION, (reporte_id, _json(solicitud)))
            fila = cursor.fetchone()
        if fila is None or len(fila) != 6 or fila[3] is None or fila[5] is None:
            raise ErrorDominio("respuesta_invalida", "dependencia")
        decision_id, creado_en, estado, evento_id, secuencia, hash_evento = fila
        if not isinstance(creado_en, datetime) or creado_en.tzinfo is None:
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return DecisionBase(
            decision_id=UUID(str(decision_id)),
            creado_en=creado_en,
            estado_reporte=str(estado),
            evento=EventoCustodia(id=int(evento_id), secuencia=int(secuencia), hash=str(hash_evento)),
        )

    def registrar_decision_mcp(
        self, usuario: Usuario, reporte_id: UUID, solicitud: Mapping[str, object], cliente_id: UUID
    ) -> DecisionIntegracionBase:
        return self._decision_integracion(
            usuario, SQL_REGISTRAR_DECISION_MCP, (reporte_id, _json(solicitud), cliente_id), LISTA_DECISION
        )

    def registrar_decision_mcp_confirmada(
        self,
        usuario: Usuario,
        reporte_id: UUID,
        solicitud: Mapping[str, object],
        cliente_id: UUID,
        numero: str,
        cuerpo_hash: str,
    ) -> DecisionIntegracionBase:
        return self._decision_integracion(
            usuario,
            SQL_REGISTRAR_DECISION_MCP_CONFIRMADA,
            (reporte_id, _json(solicitud), cliente_id, numero, cuerpo_hash),
            LISTA_DECISION_CONFIRMADA,
        )

    def _decision_integracion(
        self, usuario: Usuario, sql: str, parametros: tuple[object, ...], lista: ListaBlanca
    ) -> DecisionIntegracionBase:
        with self._transaccion(lista, code_duplicado="decision_duplicada") as cursor:
            cursor.execute(SQL_SET_CLAIMS, (claims_para_base(usuario),))
            cursor.execute(sql, parametros)
            fila = cursor.fetchone()
        if fila is None or len(fila) != 7 or fila[3] is None or fila[5] is None or not isinstance(fila[6], bool):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        decision_id, creado_en, estado, evento_id, secuencia, hash_evento, repetida = fila
        if not isinstance(creado_en, datetime) or creado_en.tzinfo is None:
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return DecisionIntegracionBase(
            decision_id=UUID(str(decision_id)),
            creado_en=creado_en,
            estado_reporte=str(estado),
            evento=EventoCustodia(id=int(evento_id), secuencia=int(secuencia), hash=str(hash_evento)),
            repetida=repetida,
        )

    # ---------------------------------------------------------------- OAuth y confirmaciones (lote 95)

    def oauth_registrar_cliente(self, client_id: str, nombre: str | None, redirect_uris: tuple[str, ...]) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_REGISTRAR_CLIENTE, (client_id, nombre, list(redirect_uris)))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def oauth_cliente(self, client_id: str) -> ClienteOAuth | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_CLIENTE, (client_id,))
            fila = cursor.fetchone()
        if fila is None:
            return None
        return ClienteOAuth(client_id=str(fila[0]), nombre=str(fila[1]) if fila[1] is not None else None,
                            redirect_uris=tuple(str(u) for u in (fila[2] or ())))

    def oauth_crear_transaccion(
        self, transaccion_hash: str, client_id: str, redirect_uri: str, challenge: str, state: str, expira_en: datetime
    ) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(
                SQL_OAUTH_CREAR_TRANSACCION, (transaccion_hash, client_id, redirect_uri, challenge, state, expira_en)
            )
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def oauth_transaccion(self, transaccion_hash: str) -> TransaccionOAuth | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_TRANSACCION, (transaccion_hash,))
            fila = cursor.fetchone()
        if fila is None:
            return None
        uid = fila[7]
        return TransaccionOAuth(
            client_id=str(fila[0]),
            redirect_uri=str(fila[1]),
            state=str(fila[2]),
            challenge=str(fila[3]),
            metodo=str(fila[4]),
            estado=str(fila[5]),
            expira_en=fila[6],
            uid=UUID(str(uid)) if uid is not None else None,
        )

    def oauth_aprobar_transaccion(self, transaccion_hash: str, codigo_hash: str, uid: UUID, expira_en: datetime) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_APROBAR, (transaccion_hash, codigo_hash, uid, expira_en))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def oauth_cancelar_transaccion(self, transaccion_hash: str) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_CANCELAR, (transaccion_hash,))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def oauth_canjear_codigo(
        self,
        codigo_hash: str,
        client_id: str,
        redirect_uri: str,
        code_verifier: str,
        access_hash: str,
        access_expira: datetime,
        refresh_hash: str,
        grant_expira: datetime,
    ) -> tuple[UUID, UUID] | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(
                SQL_OAUTH_CANJEAR,
                (codigo_hash, client_id, redirect_uri, code_verifier, access_hash, access_expira, refresh_hash, grant_expira),
            )
            fila = cursor.fetchone()
        if fila is None or fila[0] is None:
            return None
        return UUID(str(fila[0])), UUID(str(fila[1]))

    def oauth_resolver_access(self, access_hash: str) -> AccesoOAuth | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_RESOLVER, (access_hash,))
            fila = cursor.fetchone()
        if fila is None:
            return None
        return AccesoOAuth(uid=UUID(str(fila[0])), client_id=str(fila[1]), grant_id=UUID(str(fila[2])))

    def oauth_rotar_refresh(
        self, refresh_hash: str, client_id: str, nuevo_refresh_hash: str, access_hash: str, access_expira: datetime
    ) -> RotacionOAuth | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_ROTAR, (refresh_hash, client_id, nuevo_refresh_hash, access_hash, access_expira))
            fila = cursor.fetchone()
        if fila is None:
            return None
        return RotacionOAuth(
            uid=UUID(str(fila[0])), client_id=str(fila[1]), grant_id=UUID(str(fila[2])), expira_en=fila[3]
        )

    def oauth_revocar_grant(self, token_hash: str) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_OAUTH_REVOCAR, (token_hash,))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def confirmacion_solicitar(
        self, uid: UUID, cliente_id: UUID, numero: str, accion: str, cuerpo_hash: str, expira_en: datetime
    ) -> ConfirmacionDecision:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CONF_SOLICITAR, (uid, cliente_id, numero, accion, cuerpo_hash, expira_en))
            fila = cursor.fetchone()
        if fila is None:
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return ConfirmacionDecision(id=UUID(str(fila[0])), estado=str(fila[1]))

    def confirmacion_resolver(self, uid: UUID, cliente_id: UUID, numero: str, accion: str, cuerpo_hash: str) -> str:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CONF_RESOLVER, (uid, cliente_id, numero, accion, cuerpo_hash))
            fila = cursor.fetchone()
        return "ninguna" if fila is None else str(fila[1])

    def confirmacion_confirmar(self, confirmacion_id: UUID, uid: UUID, expira_en: datetime) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CONF_CONFIRMAR, (confirmacion_id, uid, expira_en))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def confirmacion_cancelar(self, confirmacion_id: UUID, uid: UUID) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CONF_CANCELAR, (confirmacion_id, uid))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def confirmacion_pendientes(self, uid: UUID) -> list[ConfirmacionPendiente]:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CONF_PENDIENTES, (uid,))
            filas = cursor.fetchall()
        return [
            ConfirmacionPendiente(
                id=UUID(str(f[0])), numero_expediente=str(f[1]), accion=str(f[2]), expira_en=f[3]
            )
            for f in filas
        ]

    # ---------------------------------------------------------------- integración como qtpillo_api

    def expediente_integracion(self, numero: str) -> Mapping[str, object] | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_EXPEDIENTE_INTEGRACION, (numero,))
            fila = cursor.fetchone()
        datos = fila[0] if fila else None
        if datos is None:
            return None
        if isinstance(datos, (str, bytes)):
            datos = json.loads(datos)
        if not isinstance(datos, Mapping):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return datos

    def listar_reportes(self, filtros: FiltrosListado, limite: int, cursor: Cursor | None) -> list[Mapping[str, object]]:
        parametros = {
            "estados": None if filtros.estados is None else list(filtros.estados),
            "ciudad": filtros.ciudad,
            "desde": filtros.desde,
            "hasta": filtros.hasta,
            "codigo": filtros.codigo_infraccion,
            "cursor_en": None if cursor is None else cursor.recibido_en,
            "cursor_id": None if cursor is None else cursor.id,
            "limite": int(limite),
        }
        with self._transaccion(LISTA_VACIA) as consulta:
            consulta.execute(SQL_LISTAR_REPORTES, parametros)
            filas = consulta.fetchall()
        claves = ("id", "numero_expediente", "estado", "ciudad", "recibido_en", "codigo_infraccion", "score", "decision_umbral")
        return [
            {
                **dict(zip(claves, fila, strict=True)),
                "id": _texto(fila[0]),
                "estado": _texto(fila[2]),
                "score": _numero(fila[6]),
                "decision_umbral": _texto(fila[7]),
            }
            for fila in filas
        ]

    def estadisticas(self, origen: str) -> Mapping[str, object]:
        def filas(consulta: Any, sql: str, claves: tuple[str, ...], params: tuple[Any, ...] | None = None) -> list[dict]:
            consulta.execute(sql, params)
            return [
                {clave: (_texto(valor) if isinstance(valor, UUID) else _numero(valor)) for clave, valor in zip(claves, f, strict=True)}
                for f in consulta.fetchall()
            ]

        def fila(consulta: Any, sql: str, claves: tuple[str, ...]) -> dict:
            consulta.execute(sql, None)
            unica = consulta.fetchone()
            valores = unica if unica is not None else (0,) * len(claves)
            return {clave: _numero(valor) for clave, valor in zip(claves, valores, strict=True)}

        def enteros(datos: dict, *claves: str) -> dict:
            return {**datos, **{c: int(datos[c] or 0) for c in claves}}

        with self._transaccion(LISTA_VACIA) as consulta:
            cobertura = enteros(
                fila(consulta, SQL_COBERTURA, ("corridas_totales", "corridas_reales", "corridas_simuladas", "pct_real", "contextos_simulados")),
                "corridas_totales", "corridas_reales", "corridas_simuladas", "contextos_simulados",
            )
            metricas: dict[str, object] | None = None
            if origen == "real":
                fraude = filas(consulta, SQL_METRICAS_FRAUDE, ("categoria", "vp", "fp", "fn", "vn", "precision", "recall", "f1"))
                clasificacion = filas(consulta, SQL_METRICAS_CLASIFICACION, ("codigo_esperado", "muestras", "aciertos", "accuracy"))
                ocr = enteros(fila(consulta, SQL_METRICAS_OCR, ("muestras", "aciertos", "exactitud")), "muestras", "aciertos")
                latencias = filas(
                    consulta, SQL_LATENCIAS, ("etapa", "ejecuciones", "p50_ms", "p95_ms", "total_p50_ms", "total_p95_ms")
                )
                integridad = enteros(fila(consulta, SQL_INTEGRIDAD, ("reportes", "integros", "pct_integros")), "reportes", "integros")
                guardrails = enteros(
                    fila(
                        consulta,
                        SQL_GUARDRAILS,
                        ("muestras", "detectadas", "tasa_deteccion", "clasificaciones_desviadas", "tasa_desviacion", "texto_en_imagen"),
                    ),
                    "muestras", "detectadas", "clasificaciones_desviadas", "texto_en_imagen",
                )
                metricas = {
                    "fraude": [{**f, "categoria": _texto(f["categoria"])} for f in fraude],
                    "clasificacion": clasificacion,
                    "ocr": ocr,
                    "latencias": [{**f, "etapa": _texto(f["etapa"])} for f in latencias],
                    "integridad": integridad,
                    "guardrails": guardrails,
                }
            por_estado = filas(consulta, SQL_CONTEOS_ESTADO, ("estado", "total"), (origen,))
            por_codigo = filas(consulta, SQL_CONTEOS_CODIGO, ("codigo", "total"), (origen,))
        return {
            "cobertura": cobertura,
            "metricas": metricas,
            "conteos": {
                "por_estado": [{"estado": _texto(f["estado"]), "total": int(f["total"])} for f in por_estado],
                "por_codigo": [{"codigo": _texto(f["codigo"]), "total": int(f["total"])} for f in por_codigo],
            },
        }

    def reporte_id_por_numero(self, numero: str) -> UUID | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_REPORTE_POR_NUMERO, (numero,))
            fila = cursor.fetchone()
        return None if fila is None or fila[0] is None else UUID(str(fila[0]))

    # ---------------------------------------------------------------- consultas como qtpillo_api

    def verificar_expediente(self, numero: str) -> Mapping[str, object] | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_VERIFICAR_EXPEDIENTE, (numero,))
            fila = cursor.fetchone()
        datos = fila[0] if fila else None
        if datos is None:
            return None
        if isinstance(datos, (str, bytes)):
            datos = json.loads(datos)
        if not isinstance(datos, Mapping):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return datos

    def autenticar_cliente(self, api_key: str) -> ClienteIntegracion | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_AUTENTICAR_CLIENTE, (api_key,))
            fila = cursor.fetchone()
        if fila is None:
            return None
        cliente_id, nombre, scopes = fila
        return ClienteIntegracion(id=UUID(str(cliente_id)), nombre=str(nombre), scopes=frozenset(str(s) for s in (scopes or ())))

    def clave_firma_vigente(self, huella: str) -> UUID | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CLAVE_VIGENTE, (huella,))
            fila = cursor.fetchone()
        return None if fila is None else UUID(str(fila[0]))

    def firmar_evento(self, evento_id: int, clave_firma_id: UUID, firma: bytes) -> None:
        with self._transaccion(LISTA_FIRMA) as cursor:
            cursor.execute(SQL_FIRMAR_EVENTO, (int(evento_id), clave_firma_id, bytes(firma)))

    def evento_firmado(self, evento_id: int) -> bool:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_EVENTO_FIRMADO, (int(evento_id),))
            fila = cursor.fetchone()
        return bool(fila and fila[0])

    def solicitar_sello(self, reporte_id: UUID, hash_sellado: str, prueba: bytes | None, detalle: Mapping[str, object]) -> UUID:
        with self._transaccion(LISTA_SELLO) as cursor:
            cursor.execute(SQL_SOLICITAR_SELLO, (reporte_id, hash_sellado, None if prueba is None else bytes(prueba), _json(detalle)))
            fila = cursor.fetchone()
        if fila is None or fila[0] is None:
            raise ErrorDominio("respuesta_invalida", "dependencia")
        return UUID(str(fila[0]))

    # ---------------------------------------------------------------- constancias y auditoría

    def constancia_original(self, uid: UUID, ruta_sha256: str) -> str | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CONSTANCIA, (ACCION_CONSTANCIA, uid, ruta_sha256))
            fila = cursor.fetchone()
        return None if fila is None or fila[0] is None else str(fila[0])

    def registrar_constancia_original(self, uid: UUID, *, sha256: str, ruta_sha256: str, tamano: int, mime: str) -> None:
        detalle = {"sha256": sha256, "ruta_sha256": ruta_sha256, "tamano_bytes": int(tamano), "mime": mime}
        self._insertar_auditoria(
            actor_tipo="sistema", actor_id=uid, accion=ACCION_CONSTANCIA, cliente_id=None, ip=None, user_agent=None,
            resultado="ok", duracion_ms=None, detalle=detalle,
        )

    def constancia_clip(self, uid: UUID, ruta_sha256: str) -> str | None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(SQL_CONSTANCIA_CLIP, (uid, ruta_sha256))
            fila = cursor.fetchone()
        return None if fila is None or fila[0] is None else str(fila[0])

    def registrar_constancia_clip(
        self, uid: UUID, *, sha256: str, ruta_sha256: str, tamano: int, mime: str, duracion_s: float
    ) -> None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(
                SQL_REGISTRAR_CONSTANCIA_CLIP, (uid, sha256, ruta_sha256, int(tamano), mime, float(duracion_s))
            )

    def auditar(self, registro: RegistroAuditoria) -> None:
        self.auditar_con_contexto(registro)

    def auditar_con_contexto(self, registro: RegistroAuditoria, *, ip: str | None = None, user_agent: str | None = None) -> None:
        self._insertar_auditoria(
            actor_tipo=registro.actor_tipo,
            actor_id=registro.actor_id,
            accion=registro.accion,
            cliente_id=registro.cliente_integracion_id,
            ip=ip,
            user_agent=user_agent,
            resultado=registro.resultado,
            duracion_ms=registro.duracion_ms,
            detalle=registro.detalle,
            objeto_tipo=registro.objeto_tipo,
            objeto_id=registro.objeto_id,
            reporte_id=registro.reporte_id,
        )

    def _insertar_auditoria(
        self,
        *,
        actor_tipo: str,
        actor_id: UUID | None,
        accion: str,
        cliente_id: UUID | None,
        ip: str | None,
        user_agent: str | None,
        resultado: str,
        duracion_ms: int | None,
        detalle: Mapping[str, object],
        objeto_tipo: str | None = None,
        objeto_id: UUID | None = None,
        reporte_id: UUID | None = None,
    ) -> None:
        resultado_base, detalle_base = resultado_para_base(resultado, detalle)
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(
                SQL_INSERT_AUDITORIA,
                (
                    actor_tipo, actor_id, ROL_AUDITORIA, accion, cliente_id, ip, user_agent,
                    resultado_base, duracion_ms, _json(detalle_base), objeto_tipo, objeto_id, reporte_id,
                ),
            )


__all__ = [
    "ACCION_CONSTANCIA",
    "ACCION_CONSTANCIA_CLIP",
    "CLAVES_CLAIMS",
    "NOMBRE_POOL",
    "OPCIONES_CONEXION",
    "SQL_STATEMENT_TIMEOUT",
    "VARIABLES_CONEXION",
    "LimitesConexion",
    "crear_pool",
    "ROL_AUDITORIA",
    "RESULTADOS_AUDITORIA",
    "RESULTADOS_DENEGADOS",
    "SQL_AUTENTICAR_CLIENTE",
    "SQL_COBERTURA",
    "SQL_CONF_CANCELAR",
    "SQL_CONF_CONFIRMAR",
    "SQL_CONF_PENDIENTES",
    "SQL_CONF_RESOLVER",
    "SQL_CONF_SOLICITAR",
    "SQL_CONSTANCIA_CLIP",
    "SQL_CONTEOS_CODIGO",
    "SQL_CONTEOS_ESTADO",
    "SQL_EXPEDIENTE_INTEGRACION",
    "SQL_GUARDRAILS",
    "SQL_INTEGRIDAD",
    "SQL_LATENCIAS",
    "SQL_LISTAR_REPORTES",
    "SQL_METRICAS_CLASIFICACION",
    "SQL_METRICAS_FRAUDE",
    "SQL_METRICAS_OCR",
    "SQL_OAUTH_APROBAR",
    "SQL_OAUTH_CANCELAR",
    "SQL_OAUTH_CANJEAR",
    "SQL_OAUTH_CLIENTE",
    "SQL_OAUTH_CREAR_TRANSACCION",
    "SQL_OAUTH_REGISTRAR_CLIENTE",
    "SQL_OAUTH_RESOLVER",
    "SQL_OAUTH_REVOCAR",
    "SQL_OAUTH_ROTAR",
    "SQL_OAUTH_TRANSACCION",
    "SQL_REGISTRAR_DECISION_MCP",
    "SQL_REPORTE_POR_NUMERO",
    "SQL_CLAVE_VIGENTE",
    "SQL_CONSTANCIA",
    "SQL_EVENTO_FIRMADO",
    "SQL_FIRMAR_EVENTO",
    "SQL_INSERT_AUDITORIA",
    "SQL_REGISTRAR_CONSTANCIA_CLIP",
    "SQL_REGISTRAR_DECISION",
    "SQL_SET_CLAIMS",
    "SQL_SOLICITAR_SELLO",
    "SQL_VERIFICAR_EXPEDIENTE",
    "RepositorioPostgres",
    "claims_para_base",
    "resultado_para_base",
]
