"""E8 — límite de llamadas por cliente: superar la ráfaga da `limite_llamadas`; otro cliente no se ve afectado."""

from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID

import apoyo_mcp as a
import pytest
from fastmcp.exceptions import ToolError

from qtpillo_mcp.middleware.limites import SIN_CLIENTE, LimitePorCliente

OTRO_CLIENTE = UUID("12121212-1212-4212-8212-121212121212")


def contexto(nombre: str = "estadisticas"):
    return SimpleNamespace(message=SimpleNamespace(name=nombre, arguments={}), method="tools/call")


async def siguiente(_context):
    return "ok"


def test_rafaga_por_cliente_y_aislamiento_entre_clientes() -> None:
    actual = {"cliente": a.cliente_con("estadisticas:leer")}
    limite = LimitePorCliente(max_requests_per_second=0.01, burst_capacity=2, resolver_cliente=lambda: actual["cliente"])

    async def escenario() -> list[str]:
        resultados = []
        for _ in range(3):
            try:
                resultados.append(await limite.on_call_tool(contexto(), siguiente))
            except ToolError as exc:
                resultados.append(str(exc))
        actual["cliente"] = a.cliente_con("estadisticas:leer", cliente_id=OTRO_CLIENTE)
        resultados.append(await limite.on_call_tool(contexto(), siguiente))
        return resultados

    assert a.ejecutar(escenario()) == ["ok", "ok", "limite_llamadas", "ok"]


def test_listar_herramientas_no_consume_la_rafaga() -> None:
    limite = LimitePorCliente(max_requests_per_second=0.01, burst_capacity=1, resolver_cliente=lambda: None)

    async def escenario() -> list[str]:
        salida = [await limite.on_request(contexto(), siguiente) for _ in range(5)]
        salida.append(await limite.on_call_tool(contexto(), siguiente))
        return salida

    assert a.ejecutar(escenario()) == ["ok"] * 6
    assert list(limite.limiters) == [SIN_CLIENTE]


def test_limite_desde_el_servidor(crear, config, servicio) -> None:
    from qtpillo_mcp.configuracion import ConfiguracionMcp

    configuracion = ConfiguracionMcp.desde_entorno({**a.ENTORNO_MINIMO, "QTPILLO_MCP_RPS": "0.1", "QTPILLO_MCP_BURST": "2"})
    servidor = crear(a.cliente_con(*a.TODOS_LOS_SCOPES), configuracion)
    servicio.datos_estadisticas = a.datos_estadisticas()
    textos = [a.texto(a.ejecutar(a.llamar(servidor, "estadisticas", {}))) for _ in range(3)]
    assert textos[2] == "limite_llamadas"
    assert "limite_llamadas" not in textos[:2]


@pytest.mark.parametrize("burst", [1, 3])
def test_capacidad_configurable(burst) -> None:
    limite = LimitePorCliente(max_requests_per_second=1, burst_capacity=burst, resolver_cliente=lambda: None)
    assert limite.burst_capacity == burst
