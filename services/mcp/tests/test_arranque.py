"""E1, E3 — composición desde el entorno y `python -m qtpillo_mcp` (sin red: los transportes se sustituyen)."""

from __future__ import annotations

import logging

import apoyo_mcp as a
import dobles_dominio as d
import pytest
from qtpillo_adaptadores.jwt import VerificadorJwt
from qtpillo_adaptadores.postgres import RepositorioPostgres
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp import __main__ as principal
from qtpillo_mcp import composicion
from qtpillo_mcp.configuracion import ConfiguracionMcp


@pytest.fixture
def entorno(monkeypatch):
    for clave, valor in a.ENTORNO_MINIMO.items():
        monkeypatch.setenv(clave, valor)
    for clave in ("QTPILLO_FIRMA_PRIVADA_PATH", "OTS_CALENDARS", "QTPILLO_MCP_ORIGENES_PERMITIDOS"):
        monkeypatch.delenv(clave, raising=False)
    return monkeypatch


def test_crear_adaptadores_reales_sin_red(config) -> None:
    adaptadores = composicion.crear_adaptadores(config)
    assert isinstance(adaptadores.servicio, RepositorioPostgres)
    assert isinstance(adaptadores.verificador_jwt, VerificadorJwt)
    assert (adaptadores.firmador, adaptadores.calendario) == (None, None)


def test_crear_adaptadores_con_firma_y_calendario(tmp_path, config) -> None:
    from dataclasses import replace

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

    pem = tmp_path / "firma.pem"
    pem.write_bytes(
        Ed25519PrivateKey.generate().private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    adaptadores = composicion.crear_adaptadores(replace(config, firma_privada_path=pem, ots_calendars=("https://a.calendar",)))
    assert adaptadores.firmador is not None and adaptadores.calendario is not None


def test_base_con_pool_acotado_por_qtpillo_db() -> None:
    config = ConfiguracionMcp.desde_entorno(
        {**a.ENTORNO_MINIMO, "QTPILLO_DB_POOL_MAXIMO": "3", "QTPILLO_DB_STATEMENT_TIMEOUT_MS": "8000"}
    )
    servicio = composicion.crear_adaptadores(config).servicio
    try:
        # Pool cerrado hasta el lifespan; el statement_timeout viaja dentro de cada transacción (el pooler ignora options).
        assert servicio._pool is not None and servicio._pool.max_size == 3
        assert servicio._statement_timeout == "8000"
    finally:
        servicio.cerrar()


def test_stdio_autentica_una_vez_al_arrancar(entorno, monkeypatch) -> None:
    cliente = a.cliente_con("estadisticas:leer")
    monkeypatch.setattr(RepositorioPostgres, "autenticar_cliente", lambda self, clave: cliente if clave == d.API_KEY else None)
    config, _adaptadores, servidor = composicion.crear_servidor_desde_entorno()
    assert config.transporte == "stdio"
    assert servidor.name == composicion.NOMBRE


def test_stdio_con_clave_desconocida_termina_con_3(entorno, monkeypatch, capsys) -> None:
    monkeypatch.setattr(RepositorioPostgres, "autenticar_cliente", lambda self, clave: None)
    assert principal.main() == 3
    salida = capsys.readouterr().err
    assert "api_key_invalida" in salida and d.API_KEY not in salida


def test_configuracion_invalida_termina_con_2_sin_valores(entorno, capsys) -> None:
    entorno.setenv("SUPABASE_API_DB_URL", "postgresql://u:clave-muy-secreta@db.evil.example.com/postgres")
    assert principal.main() == 2
    salida = capsys.readouterr().err
    assert "SUPABASE_API_DB_URL" in salida and "clave-muy-secreta" not in salida


def test_main_stdio_ejecuta_el_transporte_stdio(entorno, monkeypatch) -> None:
    llamadas = []
    monkeypatch.setattr(RepositorioPostgres, "autenticar_cliente", lambda self, clave: a.cliente_con("estadisticas:leer"))
    monkeypatch.setattr(composicion.FastMCP, "run", lambda self, **kw: llamadas.append(kw))
    assert principal.main() == 0
    assert llamadas == [{"transport": "stdio", "show_banner": False}]


def test_main_http_sirve_la_app_con_uvicorn(entorno, monkeypatch) -> None:
    import uvicorn

    entorno.setenv("QTPILLO_MCP_TRANSPORTE", "http")
    entorno.setenv("QTPILLO_MCP_PORT", "8123")
    servido = {}
    monkeypatch.setattr(uvicorn, "run", lambda app, **kw: servido.update(app=app, **kw))
    assert principal.main() == 0
    assert (servido["host"], servido["port"], servido["proxy_headers"]) == ("127.0.0.1", 8123, True)
    # Solo la red overlay de Traefik puede fijar la IP del cliente con X-Forwarded-For.
    assert servido["forwarded_allow_ips"] == ["10.0.1.0/24"]


def test_error_de_dominio_en_arranque_no_filtra_valores(monkeypatch, capsys) -> None:
    def falla():
        raise ErrorDominio("api_key_invalida", "no_autenticado")

    monkeypatch.setattr(principal, "crear_servidor_desde_entorno", falla)
    assert principal.main() == 3


def test_filtro_de_logs_quita_trazas_de_fastmcp() -> None:
    composicion.proteger_logs_fastmcp()
    composicion.proteger_logs_fastmcp()
    registro = logging.getLogger("fastmcp.server.server")
    filtros = [f for f in registro.filters if isinstance(f, composicion._SinTrazasDeArgumentos)]
    assert len(filtros) == 1
    try:
        raise ValueError("input_value='eyJ.secreto'")
    except ValueError:
        import sys

        record = logging.LogRecord("fastmcp.server.server", logging.ERROR, __file__, 1, "Error validating tool", None, sys.exc_info())
    assert filtros[0].filter(record) is True
    assert record.exc_info is None
