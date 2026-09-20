"""T1 — contratos: carga de los diez, validación con `$ref`, constructores base y errores seguros."""

from __future__ import annotations

import pytest
from jsonschema import Draft202012Validator

import dobles_clasificador as d
from qtpillo_clasificador import (
    CONTRATOS,
    CapacidadesInvalidas,
    ConsultaInvalida,
    ContratoInvalido,
    ErrorNucleo,
    EvaluacionInvalida,
    HechosInvalidos,
    cargar_esquema,
    construir_trabajo,
    validar_contrato,
    validador,
)

PAYLOADS = d.payloads_canonicos()


def test_los_diez_contratos_estan_cargados() -> None:
    assert len(CONTRATOS) == 10
    assert set(CONTRATOS) == set(PAYLOADS)
    for nombre in CONTRATOS:
        esquema = cargar_esquema(nombre)
        assert esquema["title"] == f"neurocnt_{nombre}.v1"
        assert esquema["properties"]["schema_version"]["const"] == f"neurocnt_{nombre}.v1"
        assert validador(nombre) is not None


def test_los_diez_esquemas_son_draft_2020_12_validos() -> None:
    for nombre in CONTRATOS:
        Draft202012Validator.check_schema(cargar_esquema(nombre))


def test_los_payloads_canonicos_validan_en_los_diez() -> None:
    for nombre, payload in PAYLOADS.items():
        assert validar_contrato(nombre, payload) is payload


@pytest.mark.parametrize("nombre", sorted(PAYLOADS))
def test_rechaza_vacio_version_extra_y_nulo(nombre: str) -> None:
    valido = PAYLOADS[nombre]
    invalidos = (
        {},
        dict(valido, schema_version="publicado_ajeno"),
        dict(valido, campo_extra="x"),
        dict(valido, schema_version=None),
    )
    for invalido in invalidos:
        with pytest.raises(ContratoInvalido) as excinfo:
            validar_contrato(nombre, invalido)
        assert excinfo.value.codigo == "contrato_invalido"
        assert excinfo.value.detalle["errores"]


def test_el_error_no_filtra_el_valor_rechazado() -> None:
    secreto = "PLACA-ABC123-ULTRA-SECRETA"
    payload = d.payload("trabajo", analisis_id=secreto, reporte_id=d.U, pipeline_version="neurocnt.v1", idempotency_key="job:1")
    with pytest.raises(ContratoInvalido) as excinfo:
        validar_contrato("trabajo", payload)
    assert secreto not in str(excinfo.value)
    assert secreto not in repr(excinfo.value.detalle)


def test_validador_de_contrato_desconocido() -> None:
    with pytest.raises(ContratoInvalido):
        validador("inexistente")
    with pytest.raises(ContratoInvalido):
        cargar_esquema("inexistente")


def test_construir_trabajo_valido_y_rechazos() -> None:
    trabajo = construir_trabajo(analisis_id=d.U, reporte_id=d.OTRO, pipeline_version="neurocnt.v1", idempotency_key="job:1")
    validar_contrato("trabajo", trabajo)
    with pytest.raises(ContratoInvalido):
        construir_trabajo(analisis_id=d.U, reporte_id=d.U, pipeline_version="", idempotency_key="job:1")
    with pytest.raises(ContratoInvalido):
        construir_trabajo(analisis_id="no-uuid", reporte_id=d.U, pipeline_version="neurocnt.v1", idempotency_key="job:1")


def test_el_ref_entre_esquemas_se_resuelve() -> None:
    caso = PAYLOADS["caso_clasificacion"]
    assert caso["hechos"][0]["hecho_id"] == d.U
    roto = dict(caso, hechos=[dict(caso["hechos"][0], clave="placa")])
    with pytest.raises(ContratoInvalido):
        validar_contrato("caso_clasificacion", roto)


@pytest.mark.parametrize(
    ("clase", "codigo"),
    [
        (ContratoInvalido, "contrato_invalido"),
        (HechosInvalidos, "hechos_invalidos"),
        (ConsultaInvalida, "consulta_invalida"),
        (EvaluacionInvalida, "evaluacion_invalida"),
        (CapacidadesInvalidas, "capacidades_invalidas"),
    ],
)
def test_subclases_de_error_nucleo(clase: type[ErrorNucleo], codigo: str) -> None:
    assert clase.CODIGO == codigo
    assert clase().codigo == codigo
    assert isinstance(clase(), ErrorNucleo)
