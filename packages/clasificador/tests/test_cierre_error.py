"""T6 — cierre (`completado`) y error seguro (`diagnostico_seguro`)."""

from __future__ import annotations

import pytest

import dobles_clasificador as d
from qtpillo_clasificador import (
    MENSAJES_SEGUROS,
    CapacidadesInvalidas,
    ConsultaInvalida,
    ContratoInvalido,
    EvaluacionInvalida,
    HechosInvalidos,
    construir_completado,
    construir_error,
    diagnostico_seguro,
    validar_contrato,
)

OMISION = {"capacidad": "restriccion_por_placa", "motivo": "sin_digito_restriccion"}


def test_completado_sin_omisiones_es_completada() -> None:
    completado = construir_completado(ejecucion_id=d.U, analisis_id=d.U, clasificaciones_ids=[d.U], capacidades_omitidas=[])
    assert completado["estado"] == "completada"
    validar_contrato("completado", completado)


def test_completado_con_omisiones_es_completada_con_omisiones() -> None:
    completado = construir_completado(
        ejecucion_id=d.U,
        analisis_id=d.U,
        clasificaciones_ids=[d.U, d.OTRO],
        capacidades_omitidas=[OMISION],
    )
    assert completado["estado"] == "completada_con_omisiones"
    validar_contrato("completado", completado)


def test_completado_rechaza_ids_y_omisiones_duplicadas() -> None:
    with pytest.raises(ContratoInvalido):
        construir_completado(ejecucion_id=d.U, analisis_id=d.U, clasificaciones_ids=[d.U, d.U], capacidades_omitidas=[])
    with pytest.raises(ContratoInvalido):
        construir_completado(
            ejecucion_id=d.U,
            analisis_id=d.U,
            clasificaciones_ids=[d.U],
            capacidades_omitidas=[OMISION, dict(OMISION)],
        )


def test_construir_error_valido_y_rechazos() -> None:
    error = construir_error(
        ejecucion_id=d.U,
        etapa="extraccion_visual",
        codigo="salida_vlm_invalida",
        mensaje_seguro="Salida fuera de contrato.",
    )
    assert error["reintentable"] is False
    validar_contrato("error", error)

    with pytest.raises(ContratoInvalido):
        construir_error(ejecucion_id=d.U, etapa="etapa_inexistente", codigo="x", mensaje_seguro="y")
    with pytest.raises(ContratoInvalido):
        construir_error(ejecucion_id=d.U, etapa="extraccion_visual", codigo="NoValido", mensaje_seguro="y")
    with pytest.raises(ContratoInvalido):
        construir_error(ejecucion_id=d.U, etapa="extraccion_visual", codigo="valido", mensaje_seguro="")
    with pytest.raises(ContratoInvalido):
        construir_error(ejecucion_id=d.U, etapa="extraccion_visual", codigo="valido", mensaje_seguro="x" * 241)


def test_diagnostico_seguro_no_reintenta_ni_filtra_valores() -> None:
    original = HechosInvalidos({"errores": ("hechos[0].clave_fuera_del_catalogo",)})
    error = diagnostico_seguro(original, ejecucion_id=d.U, etapa="extraccion_visual")
    assert error["codigo"] == "hechos_invalidos"
    assert error["reintentable"] is False
    assert error["etapa"] == "extraccion_visual"
    validar_contrato("error", error)
    assert all(len(mensaje) <= 240 for mensaje in MENSAJES_SEGUROS.values())


def test_diagnostico_seguro_usa_mensaje_generico_para_codigo_desconocido() -> None:
    error = diagnostico_seguro(HechosInvalidos(codigo="codigo_no_mapeado"), ejecucion_id=d.U, etapa="persistencia")
    assert error["codigo"] == "codigo_no_mapeado"
    assert error["mensaje_seguro"] == MENSAJES_SEGUROS["error_nucleo"]
    validar_contrato("error", error)


@pytest.mark.parametrize(
    "error",
    [
        ContratoInvalido({"errores": ("VALOR_SECRETO",)}),
        HechosInvalidos({"errores": ("VALOR_SECRETO",)}),
        ConsultaInvalida({"errores": ("VALOR_SECRETO",)}),
        EvaluacionInvalida({"errores": ("VALOR_SECRETO",)}),
        CapacidadesInvalidas({"errores": ("VALOR_SECRETO",)}),
    ],
)
def test_diagnostico_seguro_de_cada_subclase_es_valido_sin_valores(error: Exception) -> None:
    payload = diagnostico_seguro(error, ejecucion_id=d.U, etapa="persistencia")
    validar_contrato("error", payload)
    assert payload["reintentable"] is False
    assert payload["mensaje_seguro"] == MENSAJES_SEGUROS[error.codigo]
    assert "VALOR_SECRETO" not in payload["mensaje_seguro"]
