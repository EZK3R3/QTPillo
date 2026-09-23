"""E5 — `verificar_expediente`: salida validada contra `verificacion_expediente.v1`; nunca datos fuera del contrato."""

from __future__ import annotations

import dobles_dominio as d
import pytest
from qtpillo_contratos import VerificacionExpedienteV1
from qtpillo_dominio.casos_uso.verificacion import PATRON_EXPEDIENTE, verificar_expediente
from qtpillo_dominio.errores import ErrorDominio

NUMERO = "QTP-2026-000123"


def test_expediente_existente_devuelve_el_contrato_validado(servicio) -> None:
    servicio.expediente = d.expediente_valido(NUMERO)
    resultado = verificar_expediente(NUMERO, servicio=servicio)
    assert isinstance(resultado, VerificacionExpedienteV1)
    assert resultado.numero_expediente == NUMERO
    assert resultado.cadena.integra is True
    assert servicio.llamadas == ["verificar_expediente"]


def test_expediente_inexistente_es_no_encontrado(servicio) -> None:
    servicio.expediente = None
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_expediente(NUMERO, servicio=servicio)
    assert (excinfo.value.code, excinfo.value.tipo) == ("expediente_no_encontrado", "no_encontrado")


@pytest.mark.parametrize(
    "numero", ["QTP-1-2", "qtp-2026-000123", "QTP-2026-000123; drop", "", "QTP-2026-0001234", " QTP-2026-000123"]
)
def test_numero_fuera_del_patron_no_toca_la_base(servicio, numero: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_expediente(numero, servicio=servicio)
    assert (excinfo.value.code, excinfo.value.tipo) == ("contrato_invalido", "invalido")
    assert servicio.llamadas == []


def test_el_patron_publicado_es_el_del_anexo() -> None:
    assert PATRON_EXPEDIENTE.pattern == r"^QTP-[0-9]{4}-[0-9]{6}$"


@pytest.mark.parametrize(
    "alterar",
    [
        lambda e: e | {"placa": "ABC123"},  # campo extra con dato personal
        lambda e: {k: v for k, v in e.items() if k != "cadena"},  # falta un requerido
        lambda e: e | {"estado": "inventado"},  # enum roto
        lambda e: e | {"recibido_en": "2026-09-15T10:00:00+00:00"},  # formato distinto del contrato (minuto Z)
    ],
    ids=["campo_extra", "falta_requerido", "enum", "formato_fecha"],
)
def test_salida_fuera_de_esquema_es_respuesta_invalida(servicio, alterar) -> None:
    servicio.expediente = alterar(d.expediente_valido(NUMERO))
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_expediente(NUMERO, servicio=servicio)
    assert (excinfo.value.code, excinfo.value.tipo) == ("respuesta_invalida", "dependencia")
    assert excinfo.value.detalle == {}


def test_error_dominio_del_servicio_se_propaga(servicio) -> None:
    servicio.expediente = ErrorDominio("base_datos_no_disponible", "dependencia")
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_expediente(NUMERO, servicio=servicio)
    assert excinfo.value.code == "base_datos_no_disponible"
