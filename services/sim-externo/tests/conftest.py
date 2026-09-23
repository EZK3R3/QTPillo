"""Fixtures del simulador externo: mundo sin red (MCP real en memoria, REST y GoTrue con `MockTransport`).

`mundo_falso.py` se carga por ruta y se registra en `sys.modules` para no poner en `sys.path` una carpeta con
`conftest.py` (funciona con `--import-mode=importlib`, como el resto de suites de `pnpm verify`).
"""

from __future__ import annotations

import asyncio
import importlib.util
import io
import sys
from pathlib import Path

import pytest

if "mundo_falso" not in sys.modules:
    _spec = importlib.util.spec_from_file_location("mundo_falso", Path(__file__).resolve().parent / "mundo_falso.py")
    assert _spec is not None and _spec.loader is not None
    _modulo = importlib.util.module_from_spec(_spec)
    sys.modules["mundo_falso"] = _modulo
    _spec.loader.exec_module(_modulo)

import mundo_falso as m
from qtpillo_sim_externo import cli
from qtpillo_sim_externo.configuracion import ConfiguracionSimulador


@pytest.fixture
def mundo() -> m.Mundo:
    return m.crear_mundo()


@pytest.fixture
def config() -> ConfiguracionSimulador:
    return ConfiguracionSimulador.desde_entorno(m.ENTORNO)


@pytest.fixture
def ejecutar(mundo):
    """Ejecuta escenarios con `cli.ejecutar` dentro del lifespan del servidor MCP en memoria."""

    def correr(escenarios, transporte=None, semilla=None, configuracion=None, *, dry_run=False):
        async def dentro():
            async with mundo.contexto():
                return await cli.ejecutar(
                    escenarios, transporte, semilla, configuracion or ConfiguracionSimulador.desde_entorno(m.ENTORNO),
                    dry_run=dry_run, transporte_http=mundo.enrutador,
                )

        return asyncio.run(dentro())

    return correr


@pytest.fixture
def cli_main(mundo):
    """`cli.main(argv)` con el mundo en memoria; devuelve `(código, stdout, stderr)`."""

    def correr(argv, entorno=None):
        salida, errores = io.StringIO(), io.StringIO()
        codigo = cli.main(
            argv,
            entorno=m.ENTORNO if entorno is None else entorno,
            transporte_http=mundo.enrutador,
            contexto=mundo.contexto,
            salida=salida,
            errores=errores,
        )
        return codigo, salida.getvalue(), errores.getvalue()

    return correr
