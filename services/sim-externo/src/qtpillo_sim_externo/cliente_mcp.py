"""Cliente MCP de un sistema externo: SDK cliente oficial (`mcp`) sobre HTTP streamable, nunca JSON-RPC a mano.

`POST {QTPILLO_MCP_URL}/mcp` con `Authorization: Bearer <api key>`; el SDK negocia `initialize` y cada llamada es un
`tools/call`. El servidor no guarda sesión (HTTP sin estado), así que cada paso abre la suya con su credencial. El
JWT del validador viaja en el argumento `validador_jwt` de `aprobar`/`rechazar` y solo ahí.

Desenlaces que se traducen a `Respuesta`:
- `CallToolResult.isError = false` → `codigo = None`, `datos = structuredContent`.
- `CallToolResult.isError = true` → `codigo = content[0].text` (un código del catálogo).
- HTTP 401 antes de la sesión → `codigo` del cuerpo JSON (`api_key_invalida`).
- Sin respuesta → `transporte_no_disponible` o `transporte_tiempo_agotado`.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Mapping
from typing import Any

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.types import CallToolResult, TextContent

from qtpillo_sim_externo import Respuesta
from qtpillo_sim_externo.cliente_rest import FabricaHttp

RUTA_MCP = "/mcp"
DECISIONES = frozenset({"aprobar", "rechazar"})


class _Rechazo(Exception):
    """HTTP 4xx/5xx del servidor MCP antes de abrir la sesión (sin api key válida, por ejemplo)."""

    def __init__(self, codigo: str, estado: int) -> None:
        super().__init__(codigo)
        self.codigo = codigo
        self.estado = estado


def _codigo_http(respuesta: httpx.Response, cuerpo: bytes) -> str:
    try:
        datos = json.loads(cuerpo or b"{}")
    except ValueError:
        datos = {}
    codigo = datos.get("code") if isinstance(datos, dict) else None
    return codigo if isinstance(codigo, str) and codigo else f"http_{respuesta.status_code}"


def _buscar(exc: BaseException, tipo: type[BaseException]) -> BaseException | None:
    """Primera excepción de `tipo` dentro de grupos (`ExceptionGroup`) y cadenas `__cause__`/`__context__`."""
    pendientes, vistos = [exc], set()
    while pendientes:
        actual = pendientes.pop()
        if id(actual) in vistos:
            continue
        vistos.add(id(actual))
        if isinstance(actual, tipo):
            return actual
        if isinstance(actual, BaseExceptionGroup):
            pendientes.extend(actual.exceptions)
        for siguiente in (actual.__cause__, actual.__context__):
            if siguiente is not None:
                pendientes.append(siguiente)
    return None


def _respuesta_de_resultado(resultado: CallToolResult, duracion: int) -> Respuesta:
    if resultado.isError:
        textos = [bloque.text for bloque in resultado.content if isinstance(bloque, TextContent)]
        return Respuesta(textos[0].strip() if textos else "error_sin_codigo", None, duracion)
    datos = resultado.structuredContent
    return Respuesta(None, dict(datos) if isinstance(datos, Mapping) else None, duracion)


class ClienteMcp:
    """Una instancia por URL base del servidor MCP."""

    def __init__(self, url_base: str, fabrica: FabricaHttp) -> None:
        self.url = url_base.rstrip("/") + RUTA_MCP
        self.fabrica = fabrica

    def __repr__(self) -> str:
        return f"ClienteMcp(url={self.url!r})"

    async def llamar(
        self,
        api_key: str,
        tool: str,
        argumentos: Mapping[str, Any],
        *,
        validador_jwt: str | None = None,
        repetir: int = 1,
    ) -> list[Respuesta]:
        argumentos_tool = dict(argumentos)
        if tool in DECISIONES and validador_jwt:
            argumentos_tool["validador_jwt"] = validador_jwt
        inicio = time.perf_counter()
        rechazos: list[_Rechazo] = []

        async def vigilar(respuesta: httpx.Response) -> None:
            if respuesta.status_code >= 400 and respuesta.request.method == "POST":
                cuerpo = await respuesta.aread()
                rechazos.append(_Rechazo(_codigo_http(respuesta, cuerpo), respuesta.status_code))

        http = self.fabrica({"Authorization": f"Bearer {api_key}"})
        http.event_hooks["response"].append(vigilar)
        try:
            async with (
                http,
                streamable_http_client(self.url, http_client=http) as (lectura, escritura, _sesion),
                ClientSession(lectura, escritura) as sesion,
            ):
                await sesion.initialize()

                async def una() -> Respuesta:
                    propio = time.perf_counter()
                    resultado = await sesion.call_tool(tool, argumentos_tool)
                    return _respuesta_de_resultado(resultado, _ms(propio))

                return list(await asyncio.gather(*(una() for _ in range(repetir))))
        except Exception as exc:  # noqa: BLE001 — cualquier fallo del transporte se traduce a un código local
            duracion = _ms(inicio)
            if rechazos:
                rechazo = rechazos[0]
                return [Respuesta(rechazo.codigo, None, duracion, rechazo.estado)] * repetir
            if _buscar(exc, httpx.TimeoutException) is not None:
                return [Respuesta("transporte_tiempo_agotado", None, duracion)] * repetir
            return [Respuesta("transporte_no_disponible", None, duracion)] * repetir


def _ms(inicio: float) -> int:
    return max(0, round((time.perf_counter() - inicio) * 1000))


__all__ = ["RUTA_MCP", "ClienteMcp"]
