"""E1 — configuración por entorno: falla nombrando la variable (nunca el valor) y `repr` sin secretos."""

from __future__ import annotations

import apoyo_mcp as a
import dobles_dominio as d
import pytest

from qtpillo_mcp.configuracion import ConfiguracionMcp, ErrorConfiguracion

REF = "tbfavkyhghnxzjtbtedt"
REMOTO = {
    "SUPABASE_URL": f"https://{REF}.supabase.co",
    "SUPABASE_API_DB_URL": f"postgresql://qtpillo_api.{REF}:clave-remota@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
    "QTPILLO_MCP_TRANSPORTE": "http",
}


def cargar(**cambios: str) -> ConfiguracionMcp:
    return ConfiguracionMcp.desde_entorno({**a.ENTORNO_MINIMO, **cambios})


def falla(variable: str, **cambios: str) -> str:
    with pytest.raises(ErrorConfiguracion) as excinfo:
        entorno = {**a.ENTORNO_MINIMO, **cambios}
        ConfiguracionMcp.desde_entorno({k: v for k, v in entorno.items() if v is not None})
    mensaje = str(excinfo.value)
    assert mensaje.startswith(variable), mensaje
    for valor in cambios.values():
        if valor and len(valor) > 6:
            assert valor not in mensaje
    return mensaje


def test_valores_por_defecto() -> None:
    config = cargar()
    assert (config.transporte, config.host, config.port, config.path, config.rps, config.burst) == (
        "stdio", "127.0.0.1", 8100, "/mcp", 5.0, 10
    )
    assert config.origenes_permitidos == ()
    assert config.jwks_url == "http://127.0.0.1:54321/auth/v1/.well-known/jwks.json"
    assert config.jwt_issuer == "http://127.0.0.1:54321/auth/v1"


def test_remoto_en_http_ignora_la_clave_de_proceso() -> None:
    config = ConfiguracionMcp.desde_entorno({**REMOTO, "QTPILLO_MCP_API_KEY": d.API_KEY})
    assert (config.transporte, config.api_key_stdio) == ("http", None)


@pytest.mark.parametrize("variable", ["SUPABASE_URL", "SUPABASE_API_DB_URL"])
def test_variable_obligatoria_ausente(variable) -> None:
    falla(variable, **{variable: None})


def test_stdio_exige_api_key() -> None:
    falla("QTPILLO_MCP_API_KEY", QTPILLO_MCP_API_KEY=None)
    falla("QTPILLO_MCP_API_KEY", QTPILLO_MCP_API_KEY="qtp_corta-y-secreta")


def test_host_fuera_de_los_refs_permitidos() -> None:
    falla("SUPABASE_URL", SUPABASE_URL="https://otroproyectoxxxxxxxxx.supabase.co")
    falla("SUPABASE_API_DB_URL", SUPABASE_API_DB_URL="postgresql://u:clave-secreta@db.evil.example.com:5432/postgres")
    falla("QTPILLO_SUPABASE_REFS_PERMITIDOS", QTPILLO_SUPABASE_REFS_PERMITIDOS="NoValido")


@pytest.mark.parametrize(
    ("variable", "valor"),
    [
        ("QTPILLO_MCP_TRANSPORTE", "sse"),
        ("QTPILLO_MCP_PORT", "0"),
        ("QTPILLO_MCP_PORT", "puerto"),
        ("QTPILLO_MCP_PATH", "mcp"),
        ("QTPILLO_MCP_PATH", "/salud"),
        ("QTPILLO_MCP_RPS", "0"),
        ("QTPILLO_MCP_BURST", "1.5"),
        ("QTPILLO_MCP_HOST", "host con espacios"),
        ("QTPILLO_MCP_LOG_LEVEL", "TRACE"),
        ("QTPILLO_JWT_ALGORITMOS", "HS256"),
        ("OTS_CALENDARS", "ftp://calendario"),
    ],
)
def test_valores_fuera_de_las_guardas(variable, valor) -> None:
    falla(variable, **{variable: valor})


def test_origenes_cors_lista_cerrada() -> None:
    config = cargar(QTPILLO_MCP_ORIGENES_PERMITIDOS="https://backoffice.qtpillo.test, http://localhost:4200,https://backoffice.qtpillo.test")
    assert config.origenes_permitidos == ("https://backoffice.qtpillo.test", "http://localhost:4200")


@pytest.mark.parametrize("valor", ["*", "http://backoffice.qtpillo.test", "https://backoffice.qtpillo.test/ruta", "backoffice"])
def test_origen_sin_https_o_comodin_se_rechaza(valor) -> None:
    falla("QTPILLO_MCP_ORIGENES_PERMITIDOS", QTPILLO_MCP_ORIGENES_PERMITIDOS=valor)


def test_repr_sin_secretos(tmp_path) -> None:
    config = cargar(QTPILLO_FIRMA_PRIVADA_PATH=str(tmp_path / "firma.pem"), OTS_CALENDARS="https://a.calendar")
    texto = repr(config)
    assert "secreto-db" not in texto and d.API_KEY not in texto and "<definida>" in texto
    assert str(config) == texto
    assert config.firma_privada_path == tmp_path / "firma.pem"
    assert config.ots_calendars == ("https://a.calendar",)


# ----------------------------------------------------------------------------- OAuth de OpenCode

PUBLICO = {
    "QTPILLO_MCP_PUBLIC_URL": "https://mcp.qtpillo.test",
    "QTPILLO_MCP_BACKOFFICE_URL": "https://backoffice.qtpillo.test",
}


def test_oauth_sin_urls_no_esta_habilitado() -> None:
    config = cargar()
    assert (config.public_url, config.backoffice_url) == (None, None)
    assert config.opencode_habilitado is False


def test_oauth_con_urls_queda_habilitado_y_ttl_por_defecto() -> None:
    config = cargar(**PUBLICO)
    assert config.opencode_habilitado is True
    assert (config.oauth_access_ttl, config.oauth_refresh_ttl, config.oauth_codigo_ttl, config.confirmacion_ttl) == (
        300, 28800, 120, 600
    )
    assert config.ruta_opencode == "/mcp/opencode"


def test_public_url_exige_https_sin_query_ni_fragment() -> None:
    falla("QTPILLO_MCP_PUBLIC_URL", QTPILLO_MCP_PUBLIC_URL="http://mcp.qtpillo.test")
    falla("QTPILLO_MCP_PUBLIC_URL", QTPILLO_MCP_PUBLIC_URL="https://mcp.qtpillo.test?x=1")


def test_backoffice_url_solo_origen() -> None:
    falla("QTPILLO_MCP_BACKOFFICE_URL", QTPILLO_MCP_BACKOFFICE_URL="https://backoffice.qtpillo.test/ruta")


@pytest.mark.parametrize(
    ("variable", "valor"),
    [
        ("QTPILLO_MCP_OAUTH_ACCESS_TTL_SEGUNDOS", "10"),
        ("QTPILLO_MCP_OAUTH_ACCESS_TTL_SEGUNDOS", "1000"),
        ("QTPILLO_MCP_OAUTH_REFRESH_TTL_SEGUNDOS", "60"),
        ("QTPILLO_MCP_OAUTH_CODIGO_TTL_SEGUNDOS", "10"),
        ("QTPILLO_MCP_CONFIRMACION_TTL_SEGUNDOS", "4000"),
    ],
)
def test_ttl_fuera_de_rango(variable, valor) -> None:
    falla(variable, **{variable: valor})


def test_repr_incluye_las_urls_publicas_sin_secretos(tmp_path) -> None:
    config = cargar(**PUBLICO)
    texto = repr(config)
    assert "https://mcp.qtpillo.test" in texto and "oauth_access_ttl=300" in texto


# ----------------------------------------------------------------------------- superficie HTTP


def test_defectos_de_la_superficie_http() -> None:
    config = cargar(**PUBLICO)
    assert config.redirects_permitidos == ()
    assert config.hosts_permitidos[0] == "mcp.qtpillo.test"
    assert {"127.0.0.1:*", "localhost:*", "[::1]:*"} <= set(config.hosts_permitidos)
    assert config.max_cuerpo_bytes == 64 * 1024
    assert config.proxies_confiables == ("10.0.1.0/24",)


def test_listas_de_la_superficie_http() -> None:
    config = cargar(
        QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS="https://Agente.Quipux.example/, https://otro.example:8443",
        QTPILLO_MCP_HOSTS_PERMITIDOS="mcp.qtpillo.com, mcp.qtpillo.com:*",
        QTPILLO_MCP_MAX_CUERPO_BYTES="2048",
        FORWARDED_ALLOW_IPS="10.0.1.0/24, 172.18.0.5",
    )
    assert config.redirects_permitidos == ("https://agente.quipux.example", "https://otro.example:8443")
    assert config.hosts_permitidos == ("mcp.qtpillo.com", "mcp.qtpillo.com:*")
    assert config.max_cuerpo_bytes == 2048
    assert config.proxies_confiables == ("10.0.1.0/24", "172.18.0.5/32")


@pytest.mark.parametrize(
    ("variable", "valor"),
    [
        ("QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS", "http://agente.example"),
        ("QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS", "https://agente.example/cb"),
        ("QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS", "https://*.example"),
        ("QTPILLO_MCP_HOSTS_PERMITIDOS", "*"),
        ("QTPILLO_MCP_HOSTS_PERMITIDOS", "mcp.qtpillo.com/ruta"),
        ("QTPILLO_MCP_MAX_CUERPO_BYTES", "10"),
        ("FORWARDED_ALLOW_IPS", "*"),
        ("FORWARDED_ALLOW_IPS", "traefik"),
    ],
)
def test_superficie_http_fuera_de_las_guardas(variable, valor) -> None:
    falla(variable, **{variable: valor})
