"""E7 — `Configuracion.desde_entorno`: guardas de proyecto, clave de recibos, CORS, algoritmos; `repr` sin secretos."""

from __future__ import annotations

import pytest

import dobles_api as da
from qtpillo_api.configuracion import Configuracion, ErrorConfiguracion


def entorno(**cambios: str | None) -> dict[str, str]:
    env = dict(da.ENTORNO_PRUEBA)
    for clave, valor in cambios.items():
        if valor is None:
            env.pop(clave, None)
        else:
            env[clave] = valor
    return env


def test_carga_los_valores_por_defecto() -> None:
    config = Configuracion.desde_entorno(entorno(QTPILLO_API_CORS_ORIGENES=None))
    assert config.cors_origenes == ("http://localhost:4200",)
    assert config.host == "127.0.0.1" and config.port == 8000 and config.log_level == "INFO"
    assert config.refs_permitidos == frozenset({"tbfavkyhghnxzjtbtedt"})
    assert config.jwt_algoritmos == ("ES256",)
    assert config.ots_calendars == () and config.firma_privada_path is None
    assert config.jwks_url == f"{da.SUPABASE_URL}/auth/v1/.well-known/jwks.json"
    assert config.jwt_issuer == f"{da.SUPABASE_URL}/auth/v1"


def test_repr_y_str_no_exponen_secretos() -> None:
    config = Configuracion.desde_entorno(entorno())
    texto = repr(config) + str(config)
    for secreto in (da.ANON_KEY, da.SERVICE_ROLE_KEY, "clave@127.0.0.1", da.CLAVE_RECIBOS_B64):
        assert secreto not in texto
    assert "127.0.0.1:54321" in texto


@pytest.mark.parametrize(
    "url",
    [
        "https://tbfavkyhghnxzjtbtedt.supabase.co",
        "https://tbfavkyhghnxzjtbtedt.supabase.co/",
        "http://localhost:54321",
        "http://127.0.0.1:54321",
    ],
)
def test_acepta_el_proyecto_permitido_y_loopback(url: str) -> None:
    config = Configuracion.desde_entorno(entorno(SUPABASE_URL=url))
    assert not config.supabase_url.endswith("/")


@pytest.mark.parametrize(
    "url",
    [
        "https://abcdefghijklmnopqrst.supabase.co",
        "http://tbfavkyhghnxzjtbtedt.supabase.co",
        "https://evil.example.org",
        "https://tbfavkyhghnxzjtbtedt.supabase.co/rest/v1",
        "ftp://127.0.0.1",
        "",
    ],
)
def test_rechaza_proyectos_ajenos_o_formas_invalidas(url: str) -> None:
    with pytest.raises(ErrorConfiguracion) as exc:
        Configuracion.desde_entorno(entorno(SUPABASE_URL=url))
    assert "SUPABASE_URL" in str(exc.value)


def test_admite_otro_ref_solo_si_esta_en_la_lista() -> None:
    env = entorno(SUPABASE_URL="https://abcdefghijklmnopqrst.supabase.co", QTPILLO_SUPABASE_REFS_PERMITIDOS="abcdefghijklmnopqrst,tbfavkyhghnxzjtbtedt")
    assert Configuracion.desde_entorno(env).refs_permitidos == frozenset({"abcdefghijklmnopqrst", "tbfavkyhghnxzjtbtedt"})
    with pytest.raises(ErrorConfiguracion):
        Configuracion.desde_entorno(entorno(QTPILLO_SUPABASE_REFS_PERMITIDOS="MAYUSCULAS"))


@pytest.mark.parametrize(
    "db_url",
    [
        "postgresql://qtpillo_api:x@127.0.0.1:54322/postgres",
        "postgresql://qtpillo_api:x@db.tbfavkyhghnxzjtbtedt.supabase.co:5432/postgres",
        "postgresql://qtpillo_api.tbfavkyhghnxzjtbtedt:x@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    ],
)
def test_acepta_la_base_directa_el_pooler_del_ref_y_loopback(db_url: str) -> None:
    assert Configuracion.desde_entorno(entorno(SUPABASE_API_DB_URL=db_url)).supabase_api_db_url == db_url


@pytest.mark.parametrize(
    "db_url",
    [
        "postgresql://qtpillo_api:x@db.abcdefghijklmnopqrst.supabase.co:5432/postgres",
        "postgresql://qtpillo_api.abcdefghijklmnopqrst:x@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
        "postgresql://qtpillo_api:x@evil.example.org:5432/postgres",
        "mysql://qtpillo_api:x@127.0.0.1/postgres",
    ],
)
def test_rechaza_bases_de_otros_proyectos(db_url: str) -> None:
    with pytest.raises(ErrorConfiguracion) as exc:
        Configuracion.desde_entorno(entorno(SUPABASE_API_DB_URL=db_url))
    assert "SUPABASE_API_DB_URL" in str(exc.value)


@pytest.mark.parametrize("clave", ["", "corta", "AAAA", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==", "no-es-base64!!"])
def test_rechaza_una_clave_de_recibos_corta_o_invalida(clave: str) -> None:
    with pytest.raises(ErrorConfiguracion) as exc:
        Configuracion.desde_entorno(entorno(QTPILLO_API_RECIBO_CLAVE=clave))
    assert "QTPILLO_API_RECIBO_CLAVE" in str(exc.value)


def test_acepta_la_clave_de_recibos_en_base64_urlsafe_sin_relleno() -> None:
    config = Configuracion.desde_entorno(entorno(QTPILLO_API_RECIBO_CLAVE="_-" * 22))
    assert len(config.recibo_clave) == 33


@pytest.mark.parametrize("origenes", ["*", "http://localhost:4200,*", "localhost:4200", "http://localhost:4200/app", ""])
def test_rechaza_origenes_cors_invalidos(origenes: str) -> None:
    with pytest.raises(ErrorConfiguracion) as exc:
        Configuracion.desde_entorno(entorno(QTPILLO_API_CORS_ORIGENES=origenes))
    assert "QTPILLO_API_CORS_ORIGENES" in str(exc.value)


def test_normaliza_los_origenes_cors() -> None:
    config = Configuracion.desde_entorno(entorno(QTPILLO_API_CORS_ORIGENES=" http://localhost:4200/ , https://bo.qtpillo.test"))
    assert config.cors_origenes == ("http://localhost:4200", "https://bo.qtpillo.test")


@pytest.mark.parametrize("algoritmos", ["HS256", "ES256,HS512", "none", ""])
def test_rechaza_algoritmos_simetricos_o_vacios(algoritmos: str) -> None:
    with pytest.raises(ErrorConfiguracion) as exc:
        Configuracion.desde_entorno(entorno(QTPILLO_JWT_ALGORITMOS=algoritmos))
    assert "QTPILLO_JWT_ALGORITMOS" in str(exc.value)


def test_calendarios_puerto_nivel_y_ruta_de_firma() -> None:
    config = Configuracion.desde_entorno(
        entorno(OTS_CALENDARS="https://a.calendar/, https://b.calendar", QTPILLO_API_PORT="8080", QTPILLO_API_LOG_LEVEL="debug", QTPILLO_FIRMA_PRIVADA_PATH="/fuera/del/repo/firma.pem")
    )
    assert config.ots_calendars == ("https://a.calendar", "https://b.calendar")
    assert config.port == 8080 and config.log_level == "DEBUG"
    assert str(config.firma_privada_path).endswith("firma.pem")
    for invalido in ({"QTPILLO_API_PORT": "0"}, {"QTPILLO_API_PORT": "abc"}, {"OTS_CALENDARS": "calendario"}, {"QTPILLO_API_LOG_LEVEL": "TRACE"}):
        with pytest.raises(ErrorConfiguracion):
            Configuracion.desde_entorno(entorno(**invalido))


@pytest.mark.parametrize("variable", ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_API_DB_URL", "QTPILLO_API_RECIBO_CLAVE"])
def test_las_obligatorias_faltantes_nombran_la_variable(variable: str) -> None:
    with pytest.raises(ErrorConfiguracion) as exc:
        Configuracion.desde_entorno(entorno(**{variable: None}))
    assert variable in str(exc.value)


def test_la_configuracion_de_documentacion_es_loopback_y_valida() -> None:
    config = Configuracion.para_documentacion()
    assert config.supabase_url.startswith("http://127.0.0.1")
    assert len(config.recibo_clave) >= 32
