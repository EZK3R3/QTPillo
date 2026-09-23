"""1.4 — los diez escenarios × dos transportes sin red, con la auditoría que el servidor deja por cada llamada."""

from __future__ import annotations

from collections import Counter

import mundo_falso as m
import pytest
from qtpillo_sim_externo import Respuesta
from qtpillo_sim_externo.escenarios import Contexto, cargar, clave_invalida, evaluar, necesita_expediente

ESCENARIOS = cargar()
MATRIZ = [(nombre, transporte) for nombre in ESCENARIOS for transporte in ("mcp", "rest")]


def test_se_cargan_los_diez_escenarios_del_contrato() -> None:
    assert len(ESCENARIOS) == 10
    assert next(iter(ESCENARIOS)) == "consultar_expediente"
    assert list(ESCENARIOS)[-1] == "rate_limit"  # la ráfaga agota el cupo: nada corre detrás


@pytest.mark.parametrize(("nombre", "transporte"), MATRIZ, ids=[f"{n}-{t}" for n, t in MATRIZ])
def test_escenario_cumple_por_transporte_y_deja_su_auditoria(nombre, transporte, mundo, ejecutar) -> None:
    escenario = ESCENARIOS[nombre]
    resultados = ejecutar([escenario], transporte)
    pasos = [p for p in escenario["pasos"] if transporte in p["espera"]]
    assert [r.paso for r in resultados] == [p["id"] for p in pasos]
    assert [(r.paso, r.estado, r.motivo) for r in resultados] == [(p["id"], "ok", None) for p in pasos]

    # Una fila de auditoría por llamada, con la acción y el resultado que declara el escenario.
    esperadas: Counter = Counter()
    for paso in pasos:
        espera = paso["espera"][transporte]
        esperadas[espera["auditoria_accion"]] += paso.get("repetir", 1)
    obtenidas = Counter(accion for accion, _ in mundo.base.acciones())
    assert obtenidas == esperadas
    for paso in pasos:
        espera = paso["espera"][transporte]
        resultados_accion = {r for a, r in mundo.base.acciones() if a == espera["auditoria_accion"]}
        assert espera.get("codigo", "ok") in resultados_accion


def test_decision_con_validador_encadena_custodia_y_la_repeticion_es_idempotente(mundo, ejecutar) -> None:
    resultados = ejecutar([ESCENARIOS["decidir_con_validador"], ESCENARIOS["decision_repetida_idempotente"]], "mcp")
    decision = next(r for r in resultados if r.paso == "aprobar_con_validador")
    assert decision.custodia_esperada == "decision_registrada"
    assert decision.respuesta_resumen["repetida"] is False
    assert decision.respuesta_resumen["custodia"]["secuencia"] == 10
    repetidas = [r for r in resultados if r.escenario == "decision_repetida_idempotente" and r.paso.startswith("aprobar")]
    assert [r.respuesta_resumen["repetida"] for r in repetidas] == [True, True]
    assert len(mundo.base.decisiones) == 1  # una sola decisión real en toda la corrida
    assert mundo.verificador.tokens.count(m.JWT_VALIDADOR) == 3


def test_rest_decision_nueva_es_201_y_repetida_200(ejecutar) -> None:
    resultados = ejecutar([ESCENARIOS["decision_repetida_idempotente"]], "rest")
    assert [r.http_estado for r in resultados] == [200, 201, 200]


def test_rate_limit_mcp_limita_parte_de_la_rafaga_y_rest_no(ejecutar) -> None:
    (mcp,) = ejecutar([ESCENARIOS["rate_limit"]], "mcp")
    assert mcp.repeticiones["total"] == 30
    assert mcp.repeticiones["ok"] == 25 and mcp.repeticiones["limite_llamadas"] == 5
    (rest,) = ejecutar([ESCENARIOS["rate_limit"]], "rest")
    assert rest.repeticiones == {"total": 30, "ok": 30}


def test_escritura_sin_expediente_designado_se_omite_y_la_lectura_descubre_por_semilla(ejecutar, mundo) -> None:
    from qtpillo_sim_externo.configuracion import ConfiguracionSimulador

    config = ConfiguracionSimulador.desde_entorno({**m.ENTORNO, "QTPILLO_SIM_EXTERNO_EXPEDIENTE": ""})
    resultados = ejecutar([ESCENARIOS["decidir_con_validador"]], "mcp", configuracion=config)
    assert [(r.paso, r.estado) for r in resultados] == [
        ("consultar", "ok"),
        ("aprobar_sin_validador", "omitido"),
        ("aprobar_con_validador", "omitido"),
    ]
    assert {r.motivo for r in resultados[1:]} == {"escritura_sin_expediente_designado"}
    assert mundo.base.decisiones == {}
    assert resultados[0].peticion_resumen["numero_expediente"] in mundo.base.expedientes


def test_la_misma_semilla_elige_los_mismos_expedientes_y_otra_semilla_no() -> None:
    numeros = [f"QTP-2026-{n:06d}" for n in range(1, 40)]

    def elegir(semilla):
        contexto = Contexto(semilla)
        return contexto.variables["expediente_inexistente"], contexto.elegir_expediente(list(reversed(numeros)))

    assert elegir(7) == elegir(7)
    assert elegir(7) != elegir(8)
    assert elegir(7)[0].startswith("QTP-0000-")
    assert clave_invalida(7) == clave_invalida(7) != clave_invalida(8)
    assert clave_invalida(7).startswith("qtp_") and len(clave_invalida(7)) == 68


def test_corridas_con_la_misma_semilla_piden_lo_mismo(ejecutar) -> None:
    primera = ejecutar([ESCENARIOS["error_expediente_inexistente"]], "rest", semilla=42)
    segunda = ejecutar([ESCENARIOS["error_expediente_inexistente"]], "rest", semilla=42)
    otra = ejecutar([ESCENARIOS["error_expediente_inexistente"]], "rest", semilla=43)
    assert [r.peticion_resumen for r in primera] == [r.peticion_resumen for r in segunda]
    assert [r.peticion_resumen for r in primera] != [r.peticion_resumen for r in otra]


def test_dry_run_no_llama_a_nada(mundo, ejecutar) -> None:
    resultados = ejecutar(list(ESCENARIOS.values()), dry_run=True)
    assert {r.estado for r in resultados} == {"planificado"}
    assert mundo.enrutador.peticiones == []
    assert len(resultados) == sum(len(p["espera"]) for e in ESCENARIOS.values() for p in e["pasos"])


def test_necesita_expediente() -> None:
    assert necesita_expediente(ESCENARIOS["consultar_expediente"])
    assert not necesita_expediente(ESCENARIOS["error_api_key_invalida"])


@pytest.mark.parametrize(
    ("espera", "respuestas", "cumple"),
    [
        ({"codigo": "limite_llamadas", "auditoria_accion": "mcp.x_y"}, [Respuesta(None, {}, 1), Respuesta("limite_llamadas", None, 1)], True),
        ({"codigo": "limite_llamadas", "auditoria_accion": "mcp.x_y"}, [Respuesta(None, {}, 1)], False),
        ({"codigo": "limite_llamadas", "auditoria_accion": "mcp.x_y"}, [Respuesta("error_interno", None, 1), Respuesta("limite_llamadas", None, 1)], False),
        ({"codigo": "api_key_invalida", "http_estado": 401, "auditoria_accion": "integracion.x_y"}, [Respuesta("api_key_invalida", None, 1, 403)], False),
        ({"resultado": {"contrato": "listado_reportes.v1"}, "auditoria_accion": "mcp.x_y"}, [Respuesta(None, {"items": []}, 1)], False),
        ({"resultado": {"contrato": "listado_reportes.v1", "campos": {"limite": 5}}, "auditoria_accion": "mcp.x_y"},
         [Respuesta(None, {"items": [], "limite": 10, "siguiente_cursor": None}, 1)], False),
        ({"resultado": {"contrato": "listado_reportes.v1", "campos": {"limite": 10}}, "auditoria_accion": "mcp.x_y"},
         [Respuesta(None, {"items": [], "limite": 10, "siguiente_cursor": None}, 1)], True),
        ({"resultado": {"contrato": "listado_reportes.v1"}, "auditoria_accion": "mcp.x_y"}, [Respuesta("scope_insuficiente", None, 1)], False),
    ],
)
def test_evaluar(espera, respuestas, cumple) -> None:
    obtenido, motivo = evaluar(espera, respuestas, "rest")
    assert obtenido is cumple
    assert (motivo is None) is cumple
