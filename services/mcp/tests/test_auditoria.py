"""E7 (DA-51) — exactamente una fila de auditoría por llamada, en todo desenlace, sin motivo, JWT, api key ni placa."""

from __future__ import annotations

import json

import apoyo_mcp as a
import dobles_dominio as d
import pytest
from qtpillo_dominio.modelos import RegistroAuditoria

from qtpillo_mcp.configuracion import ConfiguracionMcp
from qtpillo_mcp.middleware.auditoria import AuditorMcp, LlamadaMcp, resultado_catalogo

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
