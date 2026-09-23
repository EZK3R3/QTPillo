"""Fronteras del simulador externo (DA-43), por AST y texto, sin importar los módulos.

Un sistema externo real solo tiene HTTP, el SDK cliente oficial de MCP y los contratos publicados: el código de
`src/` no importa la base, el dominio, los adaptadores ni ningún servicio de QTPillo; no arma JSON-RPC a mano; no
nombra `service_role`; solo `configuracion.py` lee el entorno. El único destino que no es el MCP, la API o GoTrue es
el receptor, y su guarda solo admite loopback (`test_configuracion_y_clientes.py`).
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

SRC = Path(__file__).resolve().parents[1] / "src" / "qtpillo_sim_externo"
MODULOS = sorted(SRC.glob("*.py"))
PROHIBIDOS = ("qtpillo_api", "qtpillo_mcp", "qtpillo_dominio", "qtpillo_adaptadores", "qtpillo_worker",
              "qtpillo_simulador", "qtpillo_pixelguard", "qtpillo_clasificador", "psycopg", "fastmcp", "supabase")


def importados(ruta: Path) -> set[str]:
    nombres: set[str] = set()
    for nodo in ast.walk(ast.parse(ruta.read_text(encoding="utf-8"))):
        if isinstance(nodo, ast.Import):
            nombres |= {alias.name for alias in nodo.names}
        elif isinstance(nodo, ast.ImportFrom) and nodo.module:
            nombres.add(nodo.module)
    return nombres


def test_estan_los_ocho_modulos_del_diseno() -> None:
    assert {p.stem for p in MODULOS} >= {"cli", "configuracion", "escenarios", "cliente_mcp", "cliente_rest",
                                         "sesion_validador", "receptor", "informe"}


@pytest.mark.parametrize("ruta", MODULOS, ids=lambda p: p.stem)
def test_no_importa_nada_de_qtpillo_salvo_contratos(ruta: Path) -> None:
    for nombre in importados(ruta):
        assert not nombre.split(".")[0] in PROHIBIDOS, f"{ruta.name} importa {nombre}"


@pytest.mark.parametrize("ruta", MODULOS, ids=lambda p: p.stem)
def test_sin_service_role_ni_jsonrpc_a_mano(ruta: Path) -> None:
    texto = ruta.read_text(encoding="utf-8")
    assert "service_role" not in texto
    assert '"jsonrpc"' not in texto and "'jsonrpc'" not in texto


@pytest.mark.parametrize("ruta", MODULOS, ids=lambda p: p.stem)
def test_solo_configuracion_lee_el_entorno(ruta: Path) -> None:
    arbol = ast.parse(ruta.read_text(encoding="utf-8"))
    usa_entorno = any(
        isinstance(nodo, ast.Attribute) and nodo.attr in {"environ", "getenv"} and isinstance(nodo.value, ast.Name)
        and nodo.value.id == "os"
        for nodo in ast.walk(arbol)
    )
    assert usa_entorno is (ruta.stem == "configuracion")


def test_el_cliente_mcp_usa_el_sdk_oficial() -> None:
    nombres = importados(SRC / "cliente_mcp.py")
    assert {"mcp", "mcp.client.streamable_http"} <= nombres
