"""E6 — integración: api key solo por `autenticar_cliente_integracion`, scope `integridad:verificar`, auditoría en todo desenlace."""

from __future__ import annotations

import dobles_dominio as d
import pytest
from qtpillo_contratos import VerificacionExpedienteV1
from qtpillo_dominio.casos_uso.integracion import (
    PATRON_API_KEY,
    SCOPE_INTEGRIDAD,
    autenticar_cliente,
    verificar_integridad_integracion,
)
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion

NUMERO = "QTP-2026-000123"


@pytest.mark.parametrize(
    "api_key", ["", "qtp_abc", "Bearer qtp_" + "0f" * 32, d.API_KEY.upper(), d.API_KEY + "0", "qtp-" + "0f" * 32]
)
def test_api_key_con_formato_invalido_es_no_autenticado_sin_tocar_la_base(servicio, api_key: str) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        autenticar_cliente(api_key, servicio=servicio)
    assert (excinfo.value.code, excinfo.value.tipo) == ("api_key_invalida", "no_autenticado")
    assert servicio.llamadas == []


def test_api_key_desconocida_es_no_autenticado(servicio) -> None:
    servicio.cliente = None
    with pytest.raises(ErrorDominio) as excinfo:
        autenticar_cliente(d.API_KEY, servicio=servicio)
    assert excinfo.value.code == "api_key_invalida"
    assert servicio.llamadas == ["autenticar_cliente"]


def test_api_key_valida_devuelve_el_cliente(servicio, cliente: ClienteIntegracion) -> None:
    servicio.cliente = cliente
    assert autenticar_cliente(d.API_KEY, servicio=servicio) is cliente
    assert PATRON_API_KEY.pattern == r"^qtp_[0-9a-f]{64}$"


def test_sin_scope_es_prohibido_auditado_y_sin_consultar_la_base(servicio, auditor) -> None:
    sin_scope = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset({"consultar_expediente"}))

    with pytest.raises(ErrorDominio) as excinfo:
        verificar_integridad_integracion(sin_scope, NUMERO, servicio=servicio, auditor=auditor)

    assert (excinfo.value.code, excinfo.value.tipo) == ("scope_insuficiente", "prohibido")
    assert servicio.llamadas == []
    assert auditor.acciones() == ["integracion.integridad_consultada"]
    registro = auditor.registros[0]
    assert (registro.actor_tipo, registro.cliente_integracion_id, registro.actor_id) == ("integracion", d.CLIENTE_ID, None)
    assert registro.resultado == "scope_insuficiente"
    assert SCOPE_INTEGRIDAD == "integridad:verificar"


def test_con_scope_devuelve_la_verificacion_y_audita_ok(servicio, auditor, cliente) -> None:
    servicio.expediente = d.expediente_valido(NUMERO)

    resultado = verificar_integridad_integracion(cliente, NUMERO, servicio=servicio, auditor=auditor)

    assert isinstance(resultado, VerificacionExpedienteV1)
    assert resultado.numero_expediente == NUMERO
    assert [r.resultado for r in auditor.registros] == ["ok"]
    assert auditor.registros[0].cliente_integracion_id == d.CLIENTE_ID
    assert auditor.registros[0].detalle == {}


def test_expediente_inexistente_se_audita_y_se_propaga(servicio, auditor, cliente) -> None:
    servicio.expediente = None
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_integridad_integracion(cliente, NUMERO, servicio=servicio, auditor=auditor)
    assert excinfo.value.code == "expediente_no_encontrado"
    assert [r.resultado for r in auditor.registros] == ["expediente_no_encontrado"]


def test_numero_invalido_se_audita_sin_tocar_la_base(servicio, auditor, cliente) -> None:
    with pytest.raises(ErrorDominio) as excinfo:
        verificar_integridad_integracion(cliente, "QTP-x", servicio=servicio, auditor=auditor)
    assert excinfo.value.code == "contrato_invalido"
    assert servicio.llamadas == []
    assert [r.resultado for r in auditor.registros] == ["contrato_invalido"]


def test_fallo_de_auditoria_no_rompe_la_verificacion(servicio, auditor, cliente) -> None:
    servicio.expediente = d.expediente_valido(NUMERO)
    auditor.fallo = RuntimeError("auditoria caida")
    assert verificar_integridad_integracion(cliente, NUMERO, servicio=servicio, auditor=auditor).numero_expediente == NUMERO
