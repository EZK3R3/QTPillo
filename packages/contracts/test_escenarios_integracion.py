"""Escenarios de integración (examples/escenarios/*.json) y modo demo de la consola (integracion_demo.v1).

Los escenarios son la fuente única del simulador `services/sim-externo` y de la consola del backoffice: cada archivo
cumple `escenario_integracion.v1`, se llama como su `nombre` y usa solo argumentos, credenciales y variables que los
dos ejecutores conocen. `integracion_demo.v1` se copia literal en un CHECK de pg_jsonschema, así que no puede usar
palabras clave que pg_jsonschema no aplica (DA-37).
"""
import json
import re
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from check_contracts import SCHEMAS, expand, incompatibilidades_pg_jsonschema

ESCENARIOS = Path(__file__).parent / "examples" / "escenarios"
ESQUEMA = json.loads((SCHEMAS / "escenario_integracion.v1.json").read_text(encoding="utf-8"))
NOMBRES = ESQUEMA["properties"]["nombre"]["enum"]
DECISIONES = {"aprobar", "rechazar"}
VARIABLE = re.compile(r"\$\{([a-z_]+)\}")
VARIABLES = {"expediente", "expediente_inexistente", "codigo_expediente"}
# Argumentos admitidos por cada tool (contrato 5↔6); validador_jwt nunca aparece en un escenario.
ARGUMENTOS = {
    "consultar_expediente": {"numero_expediente"},
    "listar_reportes": {"estado", "ciudad", "desde", "hasta", "codigo_infraccion", "limite", "cursor"},
    "aprobar": {"numero_expediente", "motivo", "codigo_confirmado", "literal_confirmado", "validador_ref"},
    "rechazar": {"numero_expediente", "motivo", "categoria_motivo", "validador_ref"},
    "verificar_integridad": {"numero_expediente"},
    "estadisticas": {"origen"},
}
OBLIGATORIOS = {
    "consultar_expediente": {"numero_expediente"},
    "aprobar": {"numero_expediente", "motivo", "codigo_confirmado"},
    "rechazar": {"numero_expediente", "motivo", "categoria_motivo"},
    "verificar_integridad": {"numero_expediente"},
}


def escenarios():
    return sorted(ESCENARIOS.glob("*.json"))


def test_hay_exactamente_los_diez_escenarios_del_contrato():
    assert sorted(p.stem for p in escenarios()) == sorted(NOMBRES)
    assert len(NOMBRES) == 10


@pytest.mark.parametrize("path", escenarios(), ids=lambda p: p.stem)
def test_escenario_cumple_el_contrato_y_se_llama_como_su_nombre(path):
    documento = json.loads(path.read_text(encoding="utf-8"))
    Draft202012Validator(expand(ESQUEMA, ESQUEMA), format_checker=FormatChecker()).validate(documento)
    assert documento["nombre"] == path.stem


@pytest.mark.parametrize("path", escenarios(), ids=lambda p: p.stem)
def test_escenario_valida_con_el_modelo_pydantic_generado(path):
    from qtpillo_contratos import EscenarioIntegracionV1

    modelo = EscenarioIntegracionV1.model_validate(json.loads(path.read_text(encoding="utf-8")))
    assert modelo.nombre == path.stem


@pytest.mark.parametrize("path", escenarios(), ids=lambda p: p.stem)
def test_pasos_coherentes_con_las_tools(path):
    documento = json.loads(path.read_text(encoding="utf-8"))
    ids = [paso["id"] for paso in documento["pasos"]]
    assert len(ids) == len(set(ids)), ids
    for paso in documento["pasos"]:
        tool, argumentos = paso["tool"], paso["argumentos"]
        assert set(argumentos) <= ARGUMENTOS[tool], (paso["id"], set(argumentos) - ARGUMENTOS[tool])
        assert OBLIGATORIOS.get(tool, set()) <= set(argumentos), paso["id"]
        assert paso["escribe"] is (tool in DECISIONES), paso["id"]
        assert ("validador" in paso) is (tool in DECISIONES), paso["id"]
        assert set(paso["espera"]) <= set(documento["transportes"]), paso["id"]
        for valor in json.dumps(argumentos, ensure_ascii=False).split('"'):
            for variable in VARIABLE.findall(valor):
                assert variable in VARIABLES, (paso["id"], variable)
        for transporte, espera in paso["espera"].items():
            prefijo = "mcp." if transporte == "mcp" else "integracion."
            assert espera["auditoria_accion"].startswith(prefijo), (paso["id"], transporte)
            if transporte == "mcp":
                assert "http_estado" not in espera, paso["id"]


def test_ningun_escenario_lleva_credenciales_ni_jwt():
    for path in escenarios():
        texto = path.read_text(encoding="utf-8")
        assert "validador_jwt" not in texto
        assert not re.search(r"qtp_[0-9a-f]{64}", texto)
        assert not re.search(r"eyJ[A-Za-z0-9_-]{5,}", texto)


def test_escenarios_con_escritura_deciden_como_maximo_una_vez_por_expediente():
    """Los dos escenarios que deciden repiten la misma aprobación (mismo motivo y código): una sola decisión real."""
    aprobaciones = set()
    for path in escenarios():
        for paso in json.loads(path.read_text(encoding="utf-8"))["pasos"]:
            if paso["escribe"] and paso.get("validador") == "sesion":
                aprobaciones.add(json.dumps({k: v for k, v in paso["argumentos"].items()}, sort_keys=True))
    assert len(aprobaciones) == 1


def test_integracion_demo_es_compatible_con_pg_jsonschema():
    documento = json.loads((SCHEMAS / "integracion_demo.v1.json").read_text(encoding="utf-8"))
    assert incompatibilidades_pg_jsonschema(expand(documento, documento)) == []
    assert documento["additionalProperties"] is False
    assert documento["properties"]["ocultar"]["items"]["enum"] == [
        "rotar_clave",
        "desactivar_cliente",
        "rechazar",
        "playground_libre",
    ]
