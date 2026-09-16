"""`ErrorDominio`, identidades y tipos internos: lo mínimo que la API y el MCP asumen del dominio."""

from __future__ import annotations

from dataclasses import FrozenInstanceError
from datetime import UTC, datetime

import dobles_dominio as d
import pytest
from qtpillo_dominio.errores import TIPOS_ERROR, ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import RegistroAuditoria, a_iso8601


def test_error_dominio_expone_code_tipo_y_detalle_copiado() -> None:
    detalle = {"eje": "autor", "ventana_minutos": 60, "maximo": 10}
    error = ErrorDominio("limite_ingesta", "limite", detalle)
    assert (error.code, error.tipo) == ("limite_ingesta", "limite")
    assert error.detalle == detalle
    assert error.detalle is not detalle
    assert str(error) == "limite_ingesta"


def test_error_dominio_sin_detalle_es_dict_vacio() -> None:
    error = ErrorDominio("acceso_denegado", "prohibido")
    assert error.detalle == {}
    assert isinstance(error, Exception)
    assert repr(error) == "ErrorDominio(code='acceso_denegado', tipo='prohibido', detalle={})"


def test_cliente_integracion_normaliza_los_scopes_a_frozenset() -> None:
    cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="dei", scopes={"a", "b"})  # type: ignore[arg-type]
    assert cliente.scopes == frozenset({"a", "b"})
    assert isinstance(cliente.scopes, frozenset)


@pytest.mark.parametrize("code", ["", "Mayuscula", "1inicio", "con-guion", "ab", "a" * 62, "con espacio"])
def test_error_dominio_rechaza_code_fuera_del_patron_de_problema_v1(code: str) -> None:
    with pytest.raises(ValueError):
        ErrorDominio(code, "invalido")


def test_error_dominio_rechaza_tipo_desconocido() -> None:
    with pytest.raises(ValueError):
        ErrorDominio("cualquier_cosa", "fatal")  # type: ignore[arg-type]


def test_tipos_de_error_son_los_siete_del_anexo() -> None:
    assert set(TIPOS_ERROR) == {"invalido", "no_autenticado", "prohibido", "no_encontrado", "conflicto", "limite", "dependencia"}


def test_repr_y_str_de_usuario_no_contienen_jwt_ni_claims(usuario: Usuario) -> None:
    texto = repr(usuario) + " " + str(usuario)
    assert "eyJ" not in texto
    assert "secreto" not in texto
    assert "authenticated" not in texto
    assert "claims" not in texto
    assert str(d.UID) in texto
    assert "anonimo=False" in texto


def test_usuario_conserva_jwt_y_claims_para_los_puertos(usuario: Usuario) -> None:
    assert usuario.jwt == "eyJ.secreto.firma"
    assert usuario.claims["sub"] == str(d.UID)


def test_usuario_es_inmutable(usuario: Usuario) -> None:
    with pytest.raises(FrozenInstanceError):
        usuario.uid = d.OTRO_UID  # type: ignore[misc]


def test_cliente_integracion_conoce_sus_scopes(cliente: ClienteIntegracion) -> None:
    assert cliente.tiene_scope("integridad:verificar")
    assert not cliente.tiene_scope("datos_personales:leer")
    assert isinstance(cliente.scopes, frozenset)


def test_registro_auditoria_valida_accion_y_actor() -> None:
    registro = RegistroAuditoria(accion="api.url_evidencia_firmada", actor_tipo="sistema", resultado="ok", actor_id=d.UID)
    assert registro.detalle == {}
    assert registro.cliente_integracion_id is None
    with pytest.raises(ValueError):
        RegistroAuditoria(accion="API.Mala", actor_tipo="sistema", resultado="ok")
    with pytest.raises(ValueError):
        RegistroAuditoria(accion="api.ok", actor_tipo="ciudadano", resultado="ok")  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        RegistroAuditoria(accion="api.ok", actor_tipo="sistema", resultado="Con Espacios")


def test_registro_auditoria_copia_el_detalle() -> None:
    detalle = {"original": True}
    registro = RegistroAuditoria(accion="api.ok", actor_tipo="sistema", resultado="ok", detalle=detalle)
    detalle["original"] = False
    assert registro.detalle == {"original": True}


def test_a_iso8601_exige_zona_horaria() -> None:
    assert a_iso8601(datetime(2026, 9, 15, 12, 0, 0, tzinfo=UTC)) == "2026-09-15T12:00:00+00:00"
    with pytest.raises(ValueError):
        a_iso8601(datetime(2026, 9, 15, 12, 0, 0))
