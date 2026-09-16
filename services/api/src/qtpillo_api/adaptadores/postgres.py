"""Conexión `qtpillo_api` con psycopg 3 (puerto `RepositorioServicio`; DA-24, DA-36).

Una conexión por llamada (`autocommit=False`, `prepare_threshold=None` para el pooler), nombres siempre calificados
(`public.`; el `search_path` no se confía) y parámetros por marcador, nunca interpolados. Solo `registrar_decision`
fija `request.jwt.claims` con `set_config(..., true)` y llama a `registrar_decision_api` en la MISMA transacción;
firma, sello, constancias y auditoría van en transacciones propias sin claims. Los errores se traducen por prefijo del
mensaje y SQLSTATE (`traduccion.py`); el texto de la base nunca sale de aquí.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg

from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import DecisionBase, EventoCustodia, RegistroAuditoria

from qtpillo_api.adaptadores.traduccion import (
    LISTA_DECISION,
    LISTA_FIRMA,
    LISTA_SELLO,
    LISTA_VACIA,
    ListaBlanca,
    traducir,
)

Conectar = Callable[..., Any]
CLAVES_CLAIMS = ("sub", "role", "aud", "exp", "is_anonymous")
ROL_AUDITORIA = "api"
ACCION_CONSTANCIA = "api.original_recibido"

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
SQL_INSERT_AUDITORIA = (
    "insert into public.auditoria_log "
    "(actor_tipo, actor_id, rol, accion, cliente_integracion_id, ip, user_agent, resultado, duracion_ms, detalle) "
    "values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)"
)


def _json(datos: Mapping[str, object]) -> str:
    return json.dumps(datos, sort_keys=True, ensure_ascii=False, separators=(",", ":"), default=str)


def claims_para_base(usuario: Usuario) -> str:
    """JSON con los claims verificados que la base lee como una sesión de Supabase Auth (`sub`, `role`, `is_anonymous`…)."""
    claims = {clave: usuario.claims[clave] for clave in CLAVES_CLAIMS if clave in usuario.claims}
    claims["sub"] = str(usuario.uid)
    claims["role"] = "authenticated"
    claims["is_anonymous"] = bool(usuario.anonimo)
    return _json(claims)


class RepositorioPostgres:
    def __init__(self, dsn: str, *, conectar: Conectar = psycopg.connect) -> None:
        self._dsn = dsn
        self._conectar = conectar

    @contextmanager
    def _transaccion(self, lista: ListaBlanca, *, code_duplicado: str = "conflicto") -> Iterator[Any]:
        try:
            conexion = self._conectar(self._dsn, autocommit=False, prepare_threshold=None)
        except psycopg.Error as exc:
            raise ErrorDominio("base_datos_no_disponible", "dependencia") from exc
        try:
            with conexion, conexion.cursor() as cursor:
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
    ) -> None:
        with self._transaccion(LISTA_VACIA) as cursor:
            cursor.execute(
                SQL_INSERT_AUDITORIA,
                (actor_tipo, actor_id, ROL_AUDITORIA, accion, cliente_id, ip, user_agent, resultado, duracion_ms, _json(detalle)),
            )


__all__ = [
    "ACCION_CONSTANCIA",
    "CLAVES_CLAIMS",
    "ROL_AUDITORIA",
    "SQL_AUTENTICAR_CLIENTE",
    "SQL_CLAVE_VIGENTE",
    "SQL_CONSTANCIA",
    "SQL_EVENTO_FIRMADO",
    "SQL_FIRMAR_EVENTO",
    "SQL_INSERT_AUDITORIA",
    "SQL_REGISTRAR_DECISION",
    "SQL_SET_CLAIMS",
    "SQL_SOLICITAR_SELLO",
    "SQL_VERIFICAR_EXPEDIENTE",
    "RepositorioPostgres",
    "claims_para_base",
]
