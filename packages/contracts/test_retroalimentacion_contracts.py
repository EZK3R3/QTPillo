"""retroalimentacion_solicitud.v1 en SQL: la copia literal del lote 116 y la tabla de casos que comparte con pgTAP."""
import pytest
from jsonschema import Draft7Validator, Draft202012Validator

import retroalimentacion_contracts as rc


def test_la_validacion_del_lote_116_es_copia_exacta():
    rc.check()


def test_esquema_sin_palabras_clave_fuera_de_pg_jsonschema():
    assert rc.incompatibilidades_pg_jsonschema(rc.esquema()) == []


@pytest.mark.parametrize("etiqueta, solicitud, aceptada", rc.CASOS, ids=[c[0] for c in rc.CASOS])
def test_casos_en_2020_12_y_draft_7(etiqueta, solicitud, aceptada):
    assert Draft202012Validator(rc.cargar()).is_valid(solicitud) == aceptada
    assert Draft7Validator(rc.esquema()).is_valid(solicitud) == aceptada


def test_hay_casos_aceptados_y_rechazados_de_cada_tipo_de_objetivo():
    tipos = {(c[1]["objetivo_tipo"], c[2]) for c in rc.CASOS if "objetivo_tipo" in c[1]}
    for tipo in ("vehiculo", "reporte", "clasificacion", "hecho", "score", "senal"):
        assert (tipo, True) in tipos, tipo
    assert any(not c[2] for c in rc.CASOS)


def test_la_solicitud_no_admite_lo_que_copia_el_servidor():
    for clave in ("valor_sistema", "fuente", "modelo_id", "prompt_version", "analisis_id", "validador_id"):
        assert not Draft7Validator(rc.esquema()).is_valid({**rc.base(), clave: None}), clave


def test_casos_sql_tiene_una_fila_por_caso():
    texto = rc.casos_sql()
    assert texto.count("::jsonb,") == len(rc.CASOS)
    assert texto.startswith("(values") and texto.endswith("as caso(etiqueta, solicitud, aceptada)")
