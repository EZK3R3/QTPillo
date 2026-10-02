"""Guardia de las copias literales de los contratos del expediente del validador en las migraciones y pgTAP 140-145."""
import json

import pytest

import literales_expediente_contracts as le


def test_literales_copias_vigentes_exactas():
    problemas, resumen = le.check()
    assert problemas == [], problemas
    assert "pendientes" not in resumen


@pytest.mark.parametrize("nombre", sorted({n for nombres in le.ESPERADOS.values() for n in nombres}))
def test_literales_detecta_una_copia_que_deriva(nombre):
    exacta = f"select extensions.json_matches_schema('{le.texto_sql(nombre)}'::json, x);"
    [(encontrado, valor, _, _)] = list(le.copias(exacta))
    assert encontrado == nombre and valor == le.expandido(nombre)
    derivado = json.loads(le.texto_sql(nombre).replace("''", "'"))
    derivado["properties"]["campo_ajeno"] = {"type": "string"}
    sql = "'" + json.dumps(derivado, ensure_ascii=False, separators=(",", ":")).replace("'", "''") + "'::json"
    [(_, valor, _, _)] = list(le.copias(f"select extensions.json_matches_schema({sql}, x);"))
    assert valor != le.expandido(nombre)


def test_literales_cubre_los_contratos_de_los_lotes_140_a_145():
    cubiertos = {n for nombres in le.ESPERADOS.values() for n in nombres}
    assert {"retroalimentacion_solicitud.v1", "metricas_retroalimentacion.v1", "casos_parecidos.v1",
            "preferencia_entrenamiento.v1", "caso_entrenamiento.v1", "neurocnt_casos_referencia.v1",
            "metricas_concordancia_evaluador.v1"} == cubiertos
