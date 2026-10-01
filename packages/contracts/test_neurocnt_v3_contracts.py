"""Lote 123: CHECK de la entrada de la evaluación (unión v1-v2-v3) y de neurocnt_casos_referencia.v1, copias literales."""
from jsonschema import Draft7Validator

import neurocnt_v3_contracts as nc


def test_las_copias_del_lote_123_son_exactas():
    nc.check()


def test_la_union_acepta_cada_generacion_y_rechaza_null():
    validador = Draft7Validator(nc.union())
    validador.validate(nc.ejemplo(nc.V3, "valido"))
    assert not validador.is_valid(None)
    assert len(nc.union()["anyOf"]) == 3


def test_el_interruptor_encendido_de_la_version_1_cumple_su_contrato():
    Draft7Validator(nc._expandido(nc.CONFIG)).validate(
        {"schema_version": "neurocnt_casos_referencia.v1", "habilitado": True, "max_casos": 3})
    assert not Draft7Validator(nc._expandido(nc.CONFIG)).is_valid(
        {"schema_version": "neurocnt_casos_referencia.v1", "habilitado": True, "max_casos": 11})


def test_la_migracion_siembra_el_valor_encendido():
    texto = nc.migraciones()[0].read_text(encoding="utf-8")
    assert '{"schema_version":"neurocnt_casos_referencia.v1","habilitado":true,"max_casos":3}' in texto
