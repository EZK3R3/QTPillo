"""CLI: salida JSON por paso, códigos 0/1/2, informe y receptor sin secretos, todo sin red."""

from __future__ import annotations

import json

import mundo_falso as m
import pytest
from qtpillo_sim_externo.receptor import ReceptorLocal

SECRETOS = (m.CLAVE, m.CLAVE_RESTRINGIDA, m.JWT_VALIDADOR, m.CONTRASENA, m.CORREO, m.ANON)
CLAVES_PASO = {"escenario", "paso", "transporte", "peticion_resumen", "estado", "codigo", "esperado", "duracion_ms",
               "auditoria_esperada"}


def lineas(salida: str) -> list[dict]:
    return [json.loads(linea) for linea in salida.splitlines() if linea.strip()]


def sin_secretos(*textos: str) -> None:
    for texto in textos:
        for secreto in SECRETOS:
            assert secreto not in texto


def test_todos_por_los_dos_transportes_sale_0_con_un_json_por_paso(cli_main, mundo) -> None:
    codigo, salida, errores = cli_main(["todos", "--json"])
    pasos = lineas(salida)
    resumen = pasos.pop()
    assert codigo == 0, errores
    assert resumen == {"resumen": {"pasos": 30, "ok": 30, "fallo": 0, "omitido": 0, "planificado": 0}}
    assert all(CLAVES_PASO <= set(p) for p in pasos)
    assert {p["estado"] for p in pasos} == {"ok"}
    assert {p["transporte"] for p in pasos} == {"mcp", "rest"}
    assert len(mundo.base.decisiones) == 1
    sin_secretos(salida, errores)


def test_escenario_por_un_transporte_y_resumen_en_texto(cli_main) -> None:
    codigo, salida, errores = cli_main(["escenario", "verificar_integridad", "--transporte", "rest", "--semilla", "9"])
    (paso,) = lineas(salida)
    assert codigo == 0
    assert paso["peticion_resumen"]["http"] == f"GET /v1/integracion/expedientes/{m.DESIGNADO}/integridad"
    assert paso["respuesta_resumen"]["cadena_integra"] is True
    assert paso["auditoria_esperada"] == {"accion": "integracion.integridad_consultada", "resultado": "ok", "filas": 1}
    assert "pasos 1 · ok 1" in errores


def test_listar(cli_main) -> None:
    codigo, salida, _ = cli_main(["listar", "--json"])
    assert codigo == 0
    assert [e["nombre"] for e in json.loads(salida)][:2] == ["consultar_expediente", "listar_por_ciudad_estado"]
    codigo, salida, _ = cli_main(["listar"])
    assert codigo == 0 and len(salida.splitlines()) == 10


def test_dry_run_sin_configuracion_ni_red(cli_main, mundo) -> None:
    codigo, salida, _ = cli_main(["todos", "--dry-run", "--json"], entorno={})
    pasos = lineas(salida)
    assert codigo == 0
    assert pasos[-1]["resumen"]["planificado"] == 30
    assert mundo.enrutador.peticiones == []


@pytest.mark.parametrize(
    ("argv", "entorno", "variable"),
    [
        (["todos"], {}, "QTPILLO_SIM_EXTERNO_API_KEY"),
        (["todos", "--transporte", "mcp"], {"QTPILLO_SIM_EXTERNO_API_KEY": m.CLAVE}, "QTPILLO_MCP_URL"),
        (["todos"], {**m.ENTORNO, "QTPILLO_SIM_EXTERNO_API_KEY": "clave-corta"}, "QTPILLO_SIM_EXTERNO_API_KEY"),
        (["todos"], {**m.ENTORNO, "QTPILLO_API_URL": "http://api.externa.test"}, "QTPILLO_API_URL"),
        (["todos"], {**m.ENTORNO, "SUPABASE_URL": "https://otroproyectoxxxxxxxx.supabase.co"}, "SUPABASE_URL"),
        (["todos", "--receptor", "http://192.168.1.10:8765"], m.ENTORNO, "--receptor"),
    ],
)
def test_configuracion_invalida_sale_2_nombrando_la_variable_sin_su_valor(cli_main, argv, entorno, variable) -> None:
    codigo, salida, errores = cli_main(argv, entorno=entorno)
    assert codigo == 2
    assert variable in errores
    assert salida == ""
    assert "clave-corta" not in errores
    sin_secretos(errores)


def test_escenario_inexistente_sale_2(cli_main) -> None:
    codigo, _, errores = cli_main(["escenario", "borrar_todo"])
    assert codigo == 2 and "escenario inexistente" in errores


def test_argumentos_invalidos_salen_2(cli_main) -> None:
    assert cli_main(["todos", "--transporte", "grpc"])[0] == 2
    assert cli_main(["todos", "--semilla", "-1"])[0] == 2


def test_un_paso_que_no_cumple_sale_1(cli_main, mundo) -> None:
    mundo.base.expedientes[m.DESIGNADO]["estado"] = "rechazado"  # otra persona ya decidió: la aprobación no procede
    codigo, salida, _ = cli_main(["escenario", "decidir_con_validador", "--transporte", "mcp"])
    fallo = lineas(salida)[-1]
    assert codigo == 1
    assert (fallo["estado"], fallo["codigo"]) == ("fallo", "decision_estado_invalido")
    assert fallo["motivo"] == "codigo decision_estado_invalido"


def test_sin_sesion_de_validador_la_decision_se_omite(cli_main, mundo) -> None:
    entorno = {k: v for k, v in m.ENTORNO.items() if k != "QTPILLO_VALIDADOR_PASSWORD"}
    codigo, salida, _ = cli_main(["escenario", "decidir_con_validador", "--transporte", "rest"], entorno=entorno)
    pasos = lineas(salida)
    assert codigo == 0
    assert [(p["paso"], p["estado"]) for p in pasos] == [
        ("consultar", "ok"), ("aprobar_sin_validador", "ok"), ("aprobar_con_validador", "omitido")]
    assert pasos[-1]["motivo"] == "sin_sesion_validador"
    assert mundo.base.decisiones == {}


def test_password_grant_rechazado_es_fallo_sin_detalle(cli_main) -> None:
    entorno = {**m.ENTORNO, "QTPILLO_VALIDADOR_PASSWORD": "otra-contrasena"}
    codigo, salida, errores = cli_main(["escenario", "decidir_con_validador", "--transporte", "mcp"], entorno=entorno)
    ultimo = lineas(salida)[-1]
    assert codigo == 1
    assert (ultimo["estado"], ultimo["codigo"]) == ("fallo", "sesion_validador_rechazada")
    assert "otra-contrasena" not in salida + errores


def test_sin_clave_restringida_el_escenario_de_scope_se_omite(cli_main) -> None:
    entorno = {k: v for k, v in m.ENTORNO.items() if k != "QTPILLO_SIM_EXTERNO_API_KEY_RESTRINGIDA"}
    codigo, salida, _ = cli_main(["escenario", "error_scope_faltante"], entorno=entorno)
    assert codigo == 0
    assert {(p["estado"], p["motivo"]) for p in lineas(salida)} == {("omitido", "sin_clave_restringida")}


def test_informe_markdown_sin_claves_ni_jwt(cli_main, tmp_path) -> None:
    ruta = tmp_path / "informe.md"
    codigo, _, _ = cli_main(["todos", "--informe", str(ruta)])
    texto = ruta.read_text(encoding="utf-8")
    assert codigo == 0
    assert texto.startswith("# Informe del simulador externo")
    assert "## decidir_con_validador · mcp" in texto and "## rate_limit · rest" in texto
    assert "mcp.autenticacion → api_key_invalida" in texto
    assert "decision_registrada" in texto
    sin_secretos(texto)


def test_receptor_recibe_cada_paso_sin_secretos(cli_main) -> None:
    with ReceptorLocal() as receptor:
        codigo, salida, _ = cli_main(["escenario", "decision_repetida_idempotente", "--receptor", receptor.url])
        recibidos = receptor.recibidos
    assert codigo == 0
    assert recibidos == lineas(salida)
    assert [r["paso"] for r in recibidos] == ["consultar", "aprobar", "aprobar_de_nuevo"] * 2
    sin_secretos(json.dumps(recibidos, ensure_ascii=False))
    assert all("placa" not in json.dumps(r) for r in recibidos)
