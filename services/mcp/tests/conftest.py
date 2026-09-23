"""Fixtures de `services/mcp`: servidor compuesto con dobles de los puertos (sin red ni base) y cliente MCP en memoria.

Añade `packages/dominio/tests` a `sys.path` para reutilizar `dobles_dominio` (como la API) y carga `apoyo_mcp.py` por
ruta (registrado en `sys.modules`) para no poner en `sys.path` una carpeta con `conftest.py`. Funciona con
`--import-mode=importlib`. `llamar` ejecuta una tool con `fastmcp.Client(transport=servidor)` sin levantar excepción
(`raise_on_error=False`) para inspeccionar `is_error` y el código.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[3]
if str(RAIZ / "packages/dominio/tests") not in sys.path:
    sys.path.insert(0, str(RAIZ / "packages/dominio/tests"))

if "apoyo_mcp" not in sys.modules:
    _spec = importlib.util.spec_from_file_location("apoyo_mcp", Path(__file__).resolve().parent / "apoyo_mcp.py")
    assert _spec is not None and _spec.loader is not None
    _modulo = importlib.util.module_from_spec(_spec)
    sys.modules["apoyo_mcp"] = _modulo
    _spec.loader.exec_module(_modulo)

import apoyo_mcp as a  # noqa: E402
import dobles_dominio as d  # noqa: E402
from fastmcp import FastMCP  # noqa: E402
from qtpillo_dominio.identidad import ClienteIntegracion  # noqa: E402

from qtpillo_mcp.composicion import crear_servidor  # noqa: E402
from qtpillo_mcp.configuracion import ConfiguracionMcp  # noqa: E402
from qtpillo_mcp.herramientas.comun import Adaptadores  # noqa: E402


@pytest.fixture
def config() -> ConfiguracionMcp:
    return ConfiguracionMcp.desde_entorno(a.ENTORNO_MINIMO)


@pytest.fixture
def servicio() -> d.RepositorioServicioFalso:
    return d.RepositorioServicioFalso()


@pytest.fixture
def verificador_jwt() -> a.VerificadorJwtFalso:
    return a.VerificadorJwtFalso()


@pytest.fixture
def firmador() -> d.FirmadorEventosFalso:
    return d.FirmadorEventosFalso()


@pytest.fixture
def calendario() -> d.CalendarioFalso:
    return d.CalendarioFalso()


@pytest.fixture
def adaptadores(servicio, verificador_jwt, firmador, calendario) -> Adaptadores:
    return Adaptadores(
        servicio=servicio,
        verificador_jwt=verificador_jwt,
        reloj=d.RelojFijo(),
        huella=d.HuellaFalsa(),
        firmador=firmador,
        calendario=calendario,
    )


@pytest.fixture
def cliente() -> ClienteIntegracion:
    return a.cliente_con(*a.TODOS_LOS_SCOPES)


@pytest.fixture
def crear(config, adaptadores):
    """Fábrica: servidor con el cliente fijo indicado (stdio simulado) y configuración opcional."""

    def fabrica(cliente_fijo: ClienteIntegracion | None, configuracion: ConfiguracionMcp | None = None) -> FastMCP:
        return crear_servidor(configuracion or config, adaptadores, cliente_fijo=cliente_fijo)

    return fabrica


@pytest.fixture
def servidor(crear, cliente) -> FastMCP:
    return crear(cliente)


@pytest.fixture
def llamar(servidor):
    def llamada(herramienta: str, argumentos: dict | None = None, *, en: FastMCP | None = None):
        return a.ejecutar(a.llamar(en or servidor, herramienta, argumentos))

    return llamada
