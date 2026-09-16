"""Configuración: variables, guarda de host y repr sin secretos."""

from __future__ import annotations

import pytest

from qtpillo_simulador.configuracion import (
    Configuracion,
    ConfiguracionInvalida,
    host_permitido,
)

ENTORNO = {
    "SUPABASE_URL": "https://tbfavkyhghnxzjtbtedt.supabase.co/",
    "SUPABASE_ANON_KEY": "anon-clave-publica",
    "SUPABASE_SERVICE_ROLE_KEY": "service-role-secreto",
    "QTPILLO_SIMULADOR_DB_URL": "postgresql://qtpillo_simulador:contrasena-secreta@127.0.0.1:5432/postgres",
    "QTPILLO_ADMIN_EMAIL": "admin@example.test",
    "QTPILLO_ADMIN_PASSWORD": "clave-admin-secreta",
}


def test_repr_no_expone_secretos():
    config = Configuracion.desde_entorno(ENTORNO)
    texto = repr(config)
    for secreto in ("anon-clave-publica", "service-role-secreto", "contrasena-secreta", "admin@example.test",
                    "clave-admin-secreta"):
        assert secreto not in texto
    assert "tbfavkyhghnxzjtbtedt.supabase.co" in texto
    assert "simulador-dev" in texto
    assert config.supabase_url == "https://tbfavkyhghnxzjtbtedt.supabase.co"


def test_exigir_lista_las_variables_que_faltan():
    config = Configuracion.desde_entorno({})
    with pytest.raises(ConfiguracionInvalida) as exc:
        config.exigir("db_url", "admin_password")
    assert "QTPILLO_SIMULADOR_DB_URL" in str(exc.value)
    assert "QTPILLO_ADMIN_PASSWORD" in str(exc.value)


@pytest.mark.parametrize("host,usuario,esperado", [
    ("localhost", None, True),
    ("127.0.0.1", None, True),
    ("tbfavkyhghnxzjtbtedt.supabase.co", None, True),
    ("db.tbfavkyhghnxzjtbtedt.supabase.co", None, True),
    ("aws-0-us-east-1.pooler.supabase.com", "qtpillo_simulador.tbfavkyhghnxzjtbtedt", True),
    ("aws-0-us-east-1.pooler.supabase.com", "qtpillo_simulador.otroprojectoref", False),
    ("aws-0-us-east-1.pooler.supabase.com", None, False),
    ("otroprojectoref.supabase.co", None, False),
    ("evil.example.com", None, False),
    (None, None, False),
])
def test_guarda_de_host(host, usuario, esperado):
    assert host_permitido(host, ("tbfavkyhghnxzjtbtedt",), usuario=usuario) is esperado


def test_validar_hosts_rechaza_proyecto_ajeno():
    config = Configuracion.desde_entorno({**ENTORNO, "SUPABASE_URL": "https://otro.supabase.co"})
    with pytest.raises(ConfiguracionInvalida):
        config.validar_hosts(supabase=True)
    config = Configuracion.desde_entorno(
        {**ENTORNO, "QTPILLO_SIMULADOR_DB_URL": "postgresql://qtpillo_simulador:x@db.otro.supabase.co:5432/postgres"})
    with pytest.raises(ConfiguracionInvalida):
        config.validar_hosts(base=True)


def test_refs_permitidos_configurables():
    config = Configuracion.desde_entorno({**ENTORNO, "QTPILLO_SUPABASE_REFS_PERMITIDOS": "abcdefghijklmnopqrst, tbfavkyhghnxzjtbtedt"})
    assert config.refs_permitidos == ("abcdefghijklmnopqrst", "tbfavkyhghnxzjtbtedt")
    config.validar_hosts(supabase=True, base=True)


def test_simulador_id_valida_patron():
    with pytest.raises(ConfiguracionInvalida):
        Configuracion.desde_entorno({**ENTORNO, "QTPILLO_SIMULADOR_ID": "Sim Con Espacios"})
    assert Configuracion.desde_entorno({**ENTORNO, "QTPILLO_SIMULADOR_ID": "sim_e2e-01"}).simulador_id == "sim_e2e-01"
