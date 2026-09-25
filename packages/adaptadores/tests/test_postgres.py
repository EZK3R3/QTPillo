"""`RepositorioPostgres` de integración con una conexión psycopg falsa: SQL parametrizado, claims en la misma transacción,
traducción de errores, conversión de tipos y `resultado` de auditoría dentro del enum de la base. Sin red ni base."""

from __future__ import annotations

import ast
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg.errors
import pytest

from qtpillo_adaptadores.postgres import (
    SQL_CONTEOS_CODIGO,
    SQL_CONTEOS_ESTADO,
    SQL_COBERTURA,
    SQL_EXPEDIENTE_INTEGRACION,
    SQL_GUARDRAILS,
    SQL_INSERT_AUDITORIA,
    SQL_INTEGRIDAD,
    SQL_LATENCIAS,
    SQL_LISTAR_REPORTES,
    SQL_METRICAS_CLASIFICACION,
    SQL_METRICAS_FRAUDE,
    SQL_METRICAS_OCR,
    SQL_REGISTRAR_DECISION_MCP,
    SQL_REPORTE_POR_NUMERO,
    SQL_SET_CLAIMS,
    RepositorioPostgres,
    resultado_para_base,
)
from qtpillo_adaptadores.traduccion import LISTA_DECISION
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import Cursor, DecisionIntegracionBase, FiltrosListado, RegistroAuditoria

DSN = "postgresql://qtpillo_api:x@127.0.0.1:54322/postgres"
UID = UUID("11111111-1111-4111-8111-111111111111")
REPORTE_ID = UUID("22222222-2222-4222-8222-222222222222")
DECISION_ID = UUID("77777777-7777-4777-8777-777777777777")
CLIENTE_ID = UUID("88888888-8888-4888-8888-888888888888")
HASH = "ab" * 32
AHORA = datetime(2026, 9, 15, 12, 0, tzinfo=UTC)
NUMERO = "QTP-2026-000123"
USUARIO = Usuario(uid=UID, anonimo=False, jwt="eyJ.secreto.firma", claims={"sub": str(UID), "role": "authenticated", "exp": 1})
SRC = Path(__file__).resolve().parents[1] / "src" / "qtpillo_adaptadores"


# ----------------------------------------------------------------------------- conexión falsa


class CursorFalso:
    def __init__(self, conexion: ConexionFalsa) -> None:
        self._conexion = conexion
        self._resultado: Any = None

    def execute(self, sql: str, params: Any = None) -> None:
        self._conexion.actual.append((sql, params))
        self._resultado = self._conexion.responder(sql, params)

    def fetchone(self) -> Any:
        return self._resultado

    def fetchall(self) -> list[Any]:
        return list(self._resultado or [])

    def __enter__(self) -> CursorFalso:
        return self

    def __exit__(self, *_: object) -> None:
        return None


@dataclass
class ConexionFalsa:
    responder: Any
    actual: list[tuple[str, Any]] = field(default_factory=list)
    transacciones: list[list[tuple[str, Any]]] = field(default_factory=list)
    estados: list[str] = field(default_factory=list)

    def cursor(self) -> CursorFalso:
        return CursorFalso(self)

    def __enter__(self) -> ConexionFalsa:
        return self

    def __exit__(self, tipo: object, *_: object) -> None:
        self.estados.append("commit" if tipo is None else "rollback")
        self.transacciones.append(list(self.actual))
        self.actual = []


def repositorio(responder) -> tuple[RepositorioPostgres, list[ConexionFalsa]]:
    conexiones: list[ConexionFalsa] = []

    def conectar(dsn: str, **kwargs: Any) -> ConexionFalsa:
        assert kwargs == {"autocommit": False, "prepare_threshold": None}
        conexion = ConexionFalsa(responder)
        conexiones.append(conexion)
        return conexion

    return RepositorioPostgres(DSN, conectar=conectar), conexiones


def error_pg(sqlstate: str, mensaje: str) -> Exception:
    return psycopg.errors.lookup(sqlstate)(mensaje)


# ----------------------------------------------------------------------------- frontera


@pytest.mark.parametrize("archivo", sorted(SRC.rglob("*.py")), ids=lambda p: p.name)
def test_los_adaptadores_no_importan_servicios(archivo: Path) -> None:
    raices: set[str] = set()
    for nodo in ast.walk(ast.parse(archivo.read_text(encoding="utf-8"))):
        if isinstance(nodo, ast.Import):
            raices.update(a.name.split(".")[0] for a in nodo.names)
        elif isinstance(nodo, ast.ImportFrom) and nodo.level == 0 and nodo.module:
            raices.add(nodo.module.split(".")[0])
    assert not raices & {"qtpillo_api", "qtpillo_mcp", "qtpillo_worker", "qtpillo_simulador", "fastapi", "starlette"}


def test_ningun_adaptador_menciona_service_role() -> None:
    for archivo in SRC.rglob("*.py"):
        texto = archivo.read_text(encoding="utf-8").lower()
        assert "service_role" not in texto and "service-role" not in texto, archivo.name


def test_la_lista_de_decision_traduce_la_solicitud_invalida() -> None:
    assert LISTA_DECISION["decision_solicitud_invalida"] == ("decision_solicitud_invalida", "invalido")


# ----------------------------------------------------------------------------- decisión por integración


def fila_decision(repetida: bool = False) -> tuple:
    return (DECISION_ID, AHORA, "aprobado", 41, 7, HASH, repetida)


def test_registrar_decision_mcp_fija_claims_y_llama_la_funcion_en_la_misma_transaccion() -> None:
    repo, conexiones = repositorio(lambda sql, params: fila_decision() if sql == SQL_REGISTRAR_DECISION_MCP else None)

    base = repo.registrar_decision_mcp(USUARIO, REPORTE_ID, {"accion": "aprobar", "motivo": "m" * 10}, CLIENTE_ID)

    assert base == DecisionIntegracionBase(
        decision_id=DECISION_ID, creado_en=AHORA, estado_reporte="aprobado", evento=base.evento, repetida=False
    )
    assert (base.evento.id, base.evento.secuencia, base.evento.hash) == (41, 7, HASH)
    [transaccion] = conexiones[0].transacciones
    (sql_claims, (claims,)), (sql_funcion, params) = transaccion
    assert (sql_claims, sql_funcion) == (SQL_SET_CLAIMS, SQL_REGISTRAR_DECISION_MCP)
    assert json.loads(claims) == {"sub": str(UID), "role": "authenticated", "exp": 1, "is_anonymous": False}
    assert params[0] == REPORTE_ID and json.loads(params[1]) == {"accion": "aprobar", "motivo": "m" * 10}
    assert params[2] == CLIENTE_ID
    assert conexiones[0].estados == ["commit"]
    assert "%s" in SQL_REGISTRAR_DECISION_MCP and "public.registrar_decision_mcp" in SQL_REGISTRAR_DECISION_MCP


def test_registrar_decision_mcp_devuelve_repetida() -> None:
    repo, _ = repositorio(lambda sql, params: fila_decision(True) if sql == SQL_REGISTRAR_DECISION_MCP else None)
    assert repo.registrar_decision_mcp(USUARIO, REPORTE_ID, {}, CLIENTE_ID).repetida is True


@pytest.mark.parametrize(
    "fila",
    [
        None,
        (DECISION_ID, AHORA, "aprobado", 41, 7, HASH),
        (DECISION_ID, AHORA, "aprobado", None, 7, HASH, False),
        (DECISION_ID, datetime(2026, 9, 15), "aprobado", 41, 7, HASH, False),
        (DECISION_ID, AHORA, "aprobado", 41, 7, HASH, "no"),
    ],
)
def test_registrar_decision_mcp_fila_fuera_de_forma_es_respuesta_invalida(fila) -> None:
    repo, _ = repositorio(lambda sql, params: fila if sql == SQL_REGISTRAR_DECISION_MCP else None)
    with pytest.raises(ErrorDominio) as exc:
        repo.registrar_decision_mcp(USUARIO, REPORTE_ID, {}, CLIENTE_ID)
    assert exc.value.code == "respuesta_invalida"


@pytest.mark.parametrize(
    "sqlstate,mensaje,code",
    [
        ("42501", "permission denied", "acceso_denegado"),
        ("22023", "decision_solicitud_invalida: cliente inactivo", "decision_solicitud_invalida"),
        ("P0001", "decision_autoevaluacion: autor del reporte", "decision_autoevaluacion"),
        ("P0001", "decision_no_autorizada: rol", "decision_no_autorizada"),
        ("P0002", "reporte_inexistente: no existe", "reporte_no_encontrado"),
        ("P0001", "decision_estado_invalido: cerrado", "decision_estado_invalido"),
        ("57P01", "terminating connection", "base_datos_no_disponible"),
    ],
)
def test_registrar_decision_mcp_traduce_y_deshace(sqlstate: str, mensaje: str, code: str) -> None:
    def responder(sql: str, params: Any) -> Any:
        if sql == SQL_REGISTRAR_DECISION_MCP:
            raise error_pg(sqlstate, mensaje)
        return None

    repo, conexiones = repositorio(responder)
    with pytest.raises(ErrorDominio) as exc:
        repo.registrar_decision_mcp(USUARIO, REPORTE_ID, {}, CLIENTE_ID)
    assert exc.value.code == code
    assert conexiones[0].estados == ["rollback"]
    assert mensaje not in repr(exc.value)


def test_conexion_imposible_es_base_datos_no_disponible() -> None:
    def conectar(dsn: str, **kwargs: Any) -> Any:
        raise psycopg.OperationalError("sin red")

    with pytest.raises(ErrorDominio) as exc:
        RepositorioPostgres(DSN, conectar=conectar).reporte_id_por_numero(NUMERO)
    assert exc.value.code == "base_datos_no_disponible"


# ----------------------------------------------------------------------------- lecturas


def test_reporte_id_por_numero() -> None:
    repo, conexiones = repositorio(lambda sql, params: (str(REPORTE_ID),))
    assert repo.reporte_id_por_numero(NUMERO) == REPORTE_ID
    assert conexiones[0].transacciones[0] == [(SQL_REPORTE_POR_NUMERO, (NUMERO,))]
    repo, _ = repositorio(lambda sql, params: None)
    assert repo.reporte_id_por_numero(NUMERO) is None


@pytest.mark.parametrize("valor", [{"numero_expediente": NUMERO}, json.dumps({"numero_expediente": NUMERO})])
def test_expediente_integracion_devuelve_el_objeto(valor) -> None:
    repo, conexiones = repositorio(lambda sql, params: (valor,))
    assert repo.expediente_integracion(NUMERO) == {"numero_expediente": NUMERO}
    assert conexiones[0].transacciones[0] == [(SQL_EXPEDIENTE_INTEGRACION, (NUMERO,))]


def test_expediente_integracion_none_y_fuera_de_forma() -> None:
    repo, _ = repositorio(lambda sql, params: None)
    assert repo.expediente_integracion(NUMERO) is None
    repo, _ = repositorio(lambda sql, params: (None,))
    assert repo.expediente_integracion(NUMERO) is None
    repo, _ = repositorio(lambda sql, params: ([1, 2],))
    with pytest.raises(ErrorDominio) as exc:
        repo.expediente_integracion(NUMERO)
    assert exc.value.code == "respuesta_invalida"


def test_el_sql_del_expediente_lee_como_qtpillo_api_con_nombres_calificados() -> None:
    for tabla in ("public.reportes", "public.evidencias", "public.decisiones", "antifraude.scores", "public.verificar_cadena"):
        assert tabla in SQL_EXPEDIENTE_INTEGRACION
    assert SQL_EXPEDIENTE_INTEGRACION.count("%s") == 1
    assert "motivo" not in SQL_EXPEDIENTE_INTEGRACION.replace("categoria_motivo", "")
    assert "autor_id" not in SQL_EXPEDIENTE_INTEGRACION


def test_listar_reportes_parametriza_filtros_y_cursor() -> None:
    recibido = datetime(2026, 9, 15, 10, 0, 1, tzinfo=UTC)
    fila = (REPORTE_ID, NUMERO, "en_revision", "Medellín", recibido, "C.14", Decimal("55.50"), "revisar")
    repo, conexiones = repositorio(lambda sql, params: [fila])
    filtros = FiltrosListado(
        estados=("en_revision",), ciudad="Medellín", desde=AHORA, hasta=AHORA, codigo_infraccion="C.14"
    )
    cursor = Cursor(recibido_en=recibido, id=REPORTE_ID)

    [resultado] = repo.listar_reportes(filtros, 21, cursor)

    assert resultado == {
        "id": str(REPORTE_ID),
        "numero_expediente": NUMERO,
        "estado": "en_revision",
        "ciudad": "Medellín",
        "recibido_en": recibido,
        "codigo_infraccion": "C.14",
        "score": 55.5,
        "decision_umbral": "revisar",
    }
    [(sql, params)] = conexiones[0].transacciones[0]
    assert sql == SQL_LISTAR_REPORTES
    assert params == {
        "estados": ["en_revision"],
        "ciudad": "Medellín",
        "desde": AHORA,
        "hasta": AHORA,
        "codigo": "C.14",
        "cursor_en": recibido,
        "cursor_id": REPORTE_ID,
        "limite": 21,
    }
    assert "order by r.recibido_en desc, r.id desc" in SQL_LISTAR_REPORTES
    assert "numero_expediente is not null" in SQL_LISTAR_REPORTES
    assert (
        "exists (select 1 from public.custodia_eventos ce where ce.reporte_id = r.id "
        "and ce.accion = 'estado_cambiado' and ce.payload->>'a' = 'en_revision')"
    ) in SQL_LISTAR_REPORTES


def test_listar_reportes_sin_filtros_ni_cursor() -> None:
    repo, conexiones = repositorio(lambda sql, params: [])
    assert repo.listar_reportes(FiltrosListado(), 5, None) == []
    params = conexiones[0].transacciones[0][0][1]
    assert {k: v for k, v in params.items() if k != "limite"} == dict.fromkeys(
        ("estados", "ciudad", "desde", "hasta", "codigo", "cursor_en", "cursor_id")
    )


def respuestas_estadisticas(sql: str, params: Any) -> Any:
    return {
        SQL_COBERTURA: (10, 8, 2, Decimal("80.00"), 1),
        SQL_METRICAS_FRAUDE: [("recaptura", 3, 1, 0, 4, Decimal("0.7500"), Decimal("1.0000"), Decimal("0.8571"))],
        SQL_METRICAS_CLASIFICACION: [("C.02", 4, 3, Decimal("0.7500")), (None, 1, 0, None)],
        SQL_METRICAS_OCR: (4, 4, Decimal("1.0000")),
        SQL_LATENCIAS: [("clasificacion_vlm", 8, 1200.0, 2400.0, 5200.0, 9100.0)],
        SQL_INTEGRIDAD: (10, 10, Decimal("100.00")),
        SQL_GUARDRAILS: (2, 2, Decimal("1.0000"), 0, Decimal("0.0000"), 1),
        SQL_CONTEOS_ESTADO: [("aprobado", 3)],
        SQL_CONTEOS_CODIGO: [("C.02", 3)],
    }[sql]


def test_estadisticas_reales_convierten_tipos_en_una_transaccion() -> None:
    repo, conexiones = repositorio(respuestas_estadisticas)
    datos = repo.estadisticas("real")
    assert datos["cobertura"] == {
        "corridas_totales": 10, "corridas_reales": 8, "corridas_simuladas": 2, "pct_real": 80.0, "contextos_simulados": 1
    }
    metricas = datos["metricas"]
    assert metricas["fraude"] == [
        {"categoria": "recaptura", "vp": 3, "fp": 1, "fn": 0, "vn": 4, "precision": 0.75, "recall": 1.0, "f1": 0.8571}
    ]
    assert metricas["clasificacion"][1] == {"codigo_esperado": None, "muestras": 1, "aciertos": 0, "accuracy": None}
    assert metricas["ocr"] == {"muestras": 4, "aciertos": 4, "exactitud": 1.0}
    assert metricas["integridad"] == {"reportes": 10, "integros": 10, "pct_integros": 100.0}
    assert metricas["guardrails"]["tasa_deteccion"] == 1.0
    assert datos["conteos"] == {"por_estado": [{"estado": "aprobado", "total": 3}], "por_codigo": [{"codigo": "C.02", "total": 3}]}
    assert len(conexiones) == 1 and conexiones[0].estados == ["commit"]
    sentencias = [sql for sql, _ in conexiones[0].transacciones[0]]
    assert len(sentencias) == 9
    assert [p for sql, p in conexiones[0].transacciones[0] if sql in (SQL_CONTEOS_ESTADO, SQL_CONTEOS_CODIGO)] == [("real",)] * 2


def test_estadisticas_simuladas_no_leen_las_vistas_de_metricas() -> None:
    repo, conexiones = repositorio(respuestas_estadisticas)
    datos = repo.estadisticas("simulado")
    assert datos["metricas"] is None
    sentencias = [sql for sql, _ in conexiones[0].transacciones[0]]
    assert sentencias == [SQL_COBERTURA, SQL_CONTEOS_ESTADO, SQL_CONTEOS_CODIGO]


def test_estadisticas_sin_permiso_sobre_una_vista_es_acceso_denegado() -> None:
    def responder(sql: str, params: Any) -> Any:
        if sql == SQL_METRICAS_FRAUDE:
            raise error_pg("42501", "permission denied for table dataset_muestras")
        return respuestas_estadisticas(sql, params)

    repo, _ = repositorio(responder)
    with pytest.raises(ErrorDominio) as exc:
        repo.estadisticas("real")
    assert exc.value.code == "acceso_denegado"


def test_estadisticas_vista_vacia_cuenta_cero() -> None:
    def responder(sql: str, params: Any) -> Any:
        return None if sql in (SQL_METRICAS_OCR, SQL_COBERTURA) else respuestas_estadisticas(sql, params)

    datos = repositorio(responder)[0].estadisticas("real")
    assert datos["metricas"]["ocr"] == {"muestras": 0, "aciertos": 0, "exactitud": 0}
    assert datos["cobertura"]["corridas_totales"] == 0


# ----------------------------------------------------------------------------- auditoría dentro del enum


@pytest.mark.parametrize(
    "resultado,esperado,codigo",
    [
        ("ok", "ok", None),
        ("error", "error", None),
        ("denegado", "denegado", None),
        ("scope_insuficiente", "denegado", "scope_insuficiente"),
        ("validador_invalido", "denegado", "validador_invalido"),
        ("expediente_inexistente", "error", "expediente_inexistente"),
        ("pendiente", "error", "pendiente"),
    ],
)
def test_resultado_para_base(resultado: str, esperado: str, codigo: str | None) -> None:
    base, detalle = resultado_para_base(resultado, {"numero_expediente": NUMERO})
    assert base == esperado
    assert detalle.get("codigo") == codigo
    assert detalle["numero_expediente"] == NUMERO


def test_auditar_guarda_el_code_en_detalle_y_el_resultado_del_enum() -> None:
    repo, conexiones = repositorio(lambda sql, params: None)
    repo.auditar(
        RegistroAuditoria(
            accion="integracion.expediente_consultado",
            actor_tipo="integracion",
            resultado="scope_insuficiente",
            cliente_integracion_id=CLIENTE_ID,
            detalle={"numero_expediente": NUMERO},
            duracion_ms=3,
        )
    )
    [(sql, params)] = conexiones[0].transacciones[0]
    assert sql == SQL_INSERT_AUDITORIA
    assert params[:5] == ("integracion", None, "api", "integracion.expediente_consultado", CLIENTE_ID)
    assert (params[7], params[8]) == ("denegado", 3)
    assert json.loads(params[9]) == {"numero_expediente": NUMERO, "codigo": "scope_insuficiente"}
    assert params[10:] == (None, None, None)


def test_auditar_escribe_reporte_y_objeto_en_sus_columnas() -> None:
    repo, conexiones = repositorio(lambda sql, params: None)
    repo.auditar(
        RegistroAuditoria(
            accion="api.sello_solicitado",
            actor_tipo="sistema",
            resultado="ok",
            detalle={"enviado_a_calendario": True, "evento_id": 41},
            reporte_id=REPORTE_ID,
            objeto_tipo="sello",
            objeto_id=CLIENTE_ID,
        )
    )
    [(sql, params)] = conexiones[0].transacciones[0]
    assert "objeto_tipo, objeto_id, reporte_id" in sql
    assert params[10:] == ("sello", CLIENTE_ID, REPORTE_ID)
    assert json.loads(params[9]) == {"enviado_a_calendario": True, "evento_id": 41}


@pytest.mark.parametrize(
    ("objeto_tipo", "objeto_id"), [("sello", None), (None, CLIENTE_ID), ("Sello", CLIENTE_ID), ("x", CLIENTE_ID)]
)
def test_objeto_de_auditoria_va_completo_y_con_nombre_de_la_base(objeto_tipo, objeto_id) -> None:  # noqa: ANN001
    with pytest.raises(ValueError):
        RegistroAuditoria(accion="api.sello_solicitado", actor_tipo="sistema", resultado="ok", objeto_tipo=objeto_tipo, objeto_id=objeto_id)
