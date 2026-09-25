"""E7 (DA-52) — exactamente una fila de auditoría por llamada, en todo desenlace, sin motivo, JWT, api key ni placa."""

from __future__ import annotations

import dataclasses
import json

import apoyo_mcp as a
import dobles_dominio as d
import pytest
from qtpillo_dominio.modelos import RegistroAuditoria

from qtpillo_mcp.composicion import crear_servidor
from qtpillo_mcp.configuracion import ConfiguracionMcp
from qtpillo_mcp.herramientas.guia import URI_GUIA
from qtpillo_mcp.middleware.auditoria import (
    LONGITUD_USER_AGENT,
    SIN_RED,
    AuditorMcp,
    LlamadaMcp,
    contexto_red,
    escribir_auditoria,
    resultado_catalogo,
)

MOTIVO = "Placa y señal visibles en la evidencia"


def unica(servicio) -> RegistroAuditoria:
    assert len(servicio.auditorias) == 1, [(r.accion, r.resultado) for r in servicio.auditorias]
    registro = servicio.auditorias[0]
    assert registro.actor_tipo == "integracion"
    assert registro.cliente_integracion_id == d.CLIENTE_ID
    assert isinstance(registro.duracion_ms, int) and registro.duracion_ms >= 0
    assert registro.detalle["transporte"] == "memoria"
    crudo = json.dumps(registro.detalle, ensure_ascii=False, default=str)
    for secreto in (MOTIVO, a.JWT_VALIDO, a.JWT_INVALIDO, d.API_KEY, "ABC123"):
        assert secreto not in crudo
    return registro


def aprobar_args(**cambios) -> dict:
    return {"numero_expediente": a.NUMERO, "motivo": MOTIVO, "codigo_confirmado": "C.02", "validador_jwt": a.JWT_VALIDO, **cambios}


def test_exito_una_fila_del_dominio(llamar, servicio) -> None:
    servicio.expediente_int = a.fila_expediente()
    llamar("consultar_expediente", {"numero_expediente": a.NUMERO})
    registro = unica(servicio)
    assert (registro.accion, registro.resultado, registro.actor_id) == ("mcp.consultar_expediente", "ok", None)
    assert registro.detalle["numero_expediente"] == a.NUMERO


def test_decision_lleva_actor_validador_y_hash_del_motivo(llamar, servicio) -> None:
    servicio.reporte_por_numero = d.REPORTE_ID
    servicio.decision_mcp = a.decision_base()
    llamar("aprobar", aprobar_args(validador_ref="operador-7"))
    registro = unica(servicio)
    assert (registro.accion, registro.resultado, registro.actor_id) == ("mcp.aprobar", "ok", d.UID)
    assert registro.detalle["hash_motivo"] == d.sha256_hex(MOTIVO.encode("utf-8"))
    assert registro.detalle["validador_ref"] == "operador-7"
    assert registro.detalle["accion"] == "aprobar"
    assert (registro.reporte_id, registro.objeto_tipo, registro.objeto_id) == (d.REPORTE_ID, "decision", d.DECISION_ID)
    assert registro.detalle["evento_id"] == 41 and registro.detalle["firma"] in {"firmada", "pendiente"}
    assert d.HASH_EVENTO not in json.dumps(registro.detalle, default=str)


def test_decision_sin_validador_auditada_como_validador_invalido(llamar, servicio) -> None:
    llamar("aprobar", aprobar_args(validador_jwt=a.JWT_INVALIDO))
    registro = unica(servicio)
    assert (registro.accion, registro.resultado, registro.actor_id) == ("mcp.aprobar", "validador_invalido", None)


def test_denegacion_por_scope_una_fila_del_middleware(crear, servicio) -> None:
    servidor = crear(a.cliente_con("expedientes:leer"))
    a.ejecutar(a.llamar(servidor, "estadisticas", {}))
    registro = unica(servicio)
    assert (registro.accion, registro.resultado) == ("mcp.estadisticas", "scope_insuficiente")


def test_validacion_una_fila_sin_valores(llamar, servicio) -> None:
    llamar("aprobar", aprobar_args(motivo="corto"))
    registro = unica(servicio)
    assert (registro.accion, registro.resultado) == ("mcp.aprobar", "contrato_invalido")
    assert "corto" not in json.dumps(registro.detalle)


def test_error_de_dominio_una_fila(llamar, servicio) -> None:
    servicio.expediente_int = None
    llamar("consultar_expediente", {"numero_expediente": a.NUMERO})
    assert unica(servicio).resultado == "expediente_inexistente"


def test_verificacion_normaliza_el_codigo_publico(llamar, servicio) -> None:
    servicio.expediente = None
    llamar("verificar_integridad", {"numero_expediente": a.NUMERO})
    registro = unica(servicio)
    assert (registro.accion, registro.resultado) == ("mcp.verificar_integridad", "expediente_inexistente")
    assert registro.detalle["numero_expediente"] == a.NUMERO


def test_excepcion_fuera_del_dominio_una_fila_del_middleware(llamar, servicio) -> None:
    servicio.expediente = RuntimeError("boom")
    llamar("verificar_integridad", {"numero_expediente": a.NUMERO})
    assert unica(servicio).resultado == "error_interno"


def test_excepcion_dentro_del_dominio_una_fila(llamar, servicio) -> None:
    servicio.expediente_int = RuntimeError("boom")
    llamar("consultar_expediente", {"numero_expediente": a.NUMERO})
    assert unica(servicio).resultado == "error_interno"


def test_limite_una_fila_por_llamada_rechazada(crear, servicio) -> None:
    configuracion = ConfiguracionMcp.desde_entorno({**a.ENTORNO_MINIMO, "QTPILLO_MCP_RPS": "0.1", "QTPILLO_MCP_BURST": "1"})
    servidor = crear(a.cliente_con(*a.TODOS_LOS_SCOPES), configuracion)
    servicio.datos_estadisticas = a.datos_estadisticas()
    primera = a.ejecutar(a.llamar(servidor, "estadisticas", {}))
    segunda = a.ejecutar(a.llamar(servidor, "estadisticas", {}))
    assert (primera.is_error, a.texto(segunda)) == (False, "limite_llamadas")
    assert [(r.accion, r.resultado) for r in servicio.auditorias] == [
        ("mcp.estadisticas", "ok"),
        ("mcp.estadisticas", "limite_llamadas"),
    ]


def test_fallo_del_auditor_no_cambia_la_respuesta(llamar, servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    servicio.fallo_auditar = RuntimeError("base caida")
    resultado = llamar("estadisticas", {})
    assert resultado.is_error is False


def test_auditor_mcp_conserva_duracion_y_detalle_del_dominio() -> None:
    destino = d.AuditorFalso()
    llamada = LlamadaMcp(herramienta="listar_reportes", transporte="stdio", cliente=None)
    llamada.detalle["numero_expediente"] = a.NUMERO
    AuditorMcp(destino, llamada).auditar(
        RegistroAuditoria(accion="integracion.reportes_listados", actor_tipo="integracion", resultado="ok", detalle={"items": 2}, duracion_ms=17)
    )
    registro = destino.registros[0]
    assert (registro.accion, registro.duracion_ms) == ("mcp.listar_reportes", 17)
    assert registro.detalle == {"numero_expediente": a.NUMERO, "items": 2, "transporte": "stdio"}
    assert llamada.auditado is True


@pytest.mark.parametrize(
    ("entrada", "salida"),
    [("ok", "ok"), ("scope_insuficiente", "scope_insuficiente"), ("expediente_no_encontrado", "expediente_inexistente"),
     ("respuesta_invalida", "error_interno"), ("X-invalido", "error_interno")],
)
def test_resultado_siempre_del_catalogo(entrada, salida) -> None:
    assert resultado_catalogo(entrada) == salida


# --------------------------------------------------------------- A-07: ningún desenlace atendido queda sin fila


def test_tool_inexistente_deja_una_fila_desconocida(llamar, servicio) -> None:
    llamar("borrar_todo", {"lo_que_sea": 1})
    registro = unica(servicio)
    assert (registro.accion, registro.resultado) == ("mcp.desconocida", "contrato_invalido")
    assert registro.detalle["herramienta"] == "borrar_todo"


def test_nombre_de_tool_fuera_de_forma_no_entra_en_el_detalle(llamar, servicio) -> None:
    """El nombre lo elige el cliente: la acción es fija y el detalle solo acepta un identificador corto."""
    llamar("Borrar TODO; drop table reportes -- " + "x" * 200, {})
    registro = unica(servicio)
    assert (registro.accion, registro.resultado) == ("mcp.desconocida", "contrato_invalido")
    assert "herramienta" not in registro.detalle
    assert "drop table" not in json.dumps(registro.detalle).lower()


def test_lectura_de_la_guia_deja_una_fila_de_recurso(servidor, servicio) -> None:
    a.ejecutar(a.leer_recurso(servidor, URI_GUIA))
    registro = unica(servicio)
    assert (registro.accion, registro.resultado) == ("mcp.recurso", "ok")
    assert registro.detalle["recurso"] == URI_GUIA


def test_recurso_inexistente_deja_una_fila_de_recurso(servidor, servicio) -> None:
    with pytest.raises(Exception):  # noqa: B017 — el cliente levanta el error del recurso; importa la fila
        a.ejecutar(a.leer_recurso(servidor, "qtpillo://integracion/secretos"))
    registro = unica(servicio)
    assert (registro.accion, registro.resultado) == ("mcp.recurso", "contrato_invalido")
    assert registro.detalle["recurso"] == "qtpillo://integracion/secretos"


def test_listar_tools_no_deja_fila(servidor, servicio) -> None:
    """Una fila por llamada atendida, no por mensaje: `tools/list` no es actividad sobre el expediente."""
    a.ejecutar(a.listar_tools(servidor))
    assert servicio.auditorias == []


# --------------------------------------------------------------- A-08: origen de red en HTTP, nunca en detalle


class ServicioConRed:
    """Doble que sí ofrece `auditar_con_contexto`, como `RepositorioPostgres`; registra el origen de cada fila."""

    def __init__(self, base) -> None:
        object.__setattr__(self, "base", base)
        object.__setattr__(self, "contextos", [])

    def auditar(self, registro: RegistroAuditoria) -> None:
        self.contextos.append((None, None))
        self.base.auditar(registro)

    def auditar_con_contexto(self, registro: RegistroAuditoria, *, ip=None, user_agent=None) -> None:
        self.contextos.append((ip, user_agent))
        self.base.auditar(registro)

    def __getattr__(self, nombre: str):
        return getattr(self.base, nombre)

    def __setattr__(self, nombre: str, valor) -> None:
        setattr(self.base, nombre, valor)


AUTORIZADO_HTTP = {"Authorization": f"Bearer {d.API_KEY}", **a.ACEPTA_MCP}


def test_http_registra_ip_y_user_agent_en_sus_columnas(servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    envoltorio = ServicioConRed(servicio)
    app = a.app_http(envoltorio, cliente=a.cliente_con("estadisticas:leer"))
    (respuesta,) = a.http(
        app,
        [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**AUTORIZADO_HTTP, "User-Agent": "innti-agente/2.1"}})],
    )
    assert respuesta.status_code == 200
    registro = servicio.auditorias[0]
    assert (registro.accion, registro.resultado, registro.detalle["transporte"]) == ("mcp.estadisticas", "ok", "http")
    ip, user_agent = envoltorio.contextos[0]
    assert ip is not None
    assert user_agent == "innti-agente/2.1"
    # El origen de red vive en sus columnas (que la retención anula), nunca en `detalle`.
    assert "ip" not in registro.detalle and "user_agent" not in registro.detalle
    assert "innti-agente" not in json.dumps(registro.detalle)


def test_http_sin_api_key_tambien_registra_el_origen(servicio) -> None:
    envoltorio = ServicioConRed(servicio)
    app = a.app_http(envoltorio, cliente=None)
    (respuesta,) = a.http(
        app,
        [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "User-Agent": "curl/8.7"}})],
    )
    assert respuesta.status_code == 401
    assert [(r.accion, r.resultado) for r in servicio.auditorias] == [("mcp.autenticacion", "api_key_invalida")]
    ip, user_agent = envoltorio.contextos[0]
    assert ip is not None and user_agent == "curl/8.7"


def test_stdio_y_memoria_no_inventan_origen_de_red(servicio, adaptadores) -> None:
    """Sin transporte de red no hay par TCP ni cabeceras: las columnas quedan nulas, no con un valor inventado."""
    servicio.datos_estadisticas = a.datos_estadisticas()
    envoltorio = ServicioConRed(servicio)
    servidor = crear_servidor(
        ConfiguracionMcp.desde_entorno(a.ENTORNO_MINIMO),
        dataclasses.replace(adaptadores, servicio=envoltorio),
        cliente_fijo=a.cliente_con("estadisticas:leer"),
    )
    a.ejecutar(a.llamar(servidor, "estadisticas", {}))
    assert envoltorio.contextos == [(None, None)]


def test_user_agent_se_recorta(servicio) -> None:
    servicio.datos_estadisticas = a.datos_estadisticas()
    envoltorio = ServicioConRed(servicio)
    app = a.app_http(envoltorio, cliente=a.cliente_con("estadisticas:leer"))
    a.http(
        app,
        [("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**AUTORIZADO_HTTP, "User-Agent": "u" * 500}})],
    )
    _, user_agent = envoltorio.contextos[0]
    assert len(user_agent) == LONGITUD_USER_AGENT


@pytest.mark.parametrize("transporte", ["stdio", "memoria", "desconocido"])
def test_contexto_red_vacio_fuera_de_http(transporte) -> None:
    assert contexto_red(transporte) == SIN_RED


def test_escribir_auditoria_sin_red_usa_el_puerto_simple() -> None:
    destino = d.AuditorFalso()
    registro = RegistroAuditoria(accion="mcp.estadisticas", actor_tipo="integracion", resultado="ok")
    escribir_auditoria(destino, registro, SIN_RED)
    assert destino.registros == [registro]
