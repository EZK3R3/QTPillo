"""Cliente del espejo REST `/v1/integracion/*` (lo que usaría SSDD/Dei) con `httpx`.

| tool | petición |
|---|---|
| `consultar_expediente` | `GET /v1/integracion/expedientes/{numero_expediente}` |
| `listar_reportes` | `GET /v1/integracion/reportes?estado=…&ciudad=…&desde=…&hasta=…&codigo_infraccion=…&limite=…&cursor=…` |
| `aprobar` / `rechazar` | `POST /v1/integracion/expedientes/{numero_expediente}/decisiones` con cuerpo `decision_solicitud.v1` |
| `verificar_integridad` | `GET /v1/integracion/expedientes/{numero_expediente}/integridad` |
| `estadisticas` | `GET /v1/integracion/estadisticas?origen=…` |

Cabeceras: `Authorization: Bearer <api key>`; en decisiones, `Qtpillo-Validador: Bearer <jwt del validador>` y, si hay
`validador_ref`, `Qtpillo-Validador-Ref`. Un error llega como `problema.v1` y su `code` es el código del catálogo.
"""

from __future__ import annotations

import asyncio
import ssl
import time
from collections.abc import Callable, Mapping
from typing import Any
from urllib.parse import quote

import httpx

from qtpillo_sim_externo import Respuesta

PREFIJO = "/v1/integracion"
CABECERA_VALIDADOR = "Qtpillo-Validador"
CABECERA_VALIDADOR_REF = "Qtpillo-Validador-Ref"
DECISIONES = frozenset({"aprobar", "rechazar"})

FabricaHttp = Callable[[Mapping[str, str]], httpx.AsyncClient]


def fabrica_http(timeout: float, transporte: httpx.AsyncBaseTransport | None = None) -> FabricaHttp:
    """Clientes `httpx` con las cabeceras dadas, sin redirecciones; `transporte` solo en pruebas (sin red).

    Todos comparten un único contexto TLS (almacén de confianza del sistema, verificación completa): sin él, cada
    `httpx.AsyncClient` vuelve a cargar el paquete de certificados, y en Windows eso cuesta segundos por paso.
    """
    contexto_tls = ssl.create_default_context()

    def crear(cabeceras: Mapping[str, str]) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            headers=dict(cabeceras),
            timeout=httpx.Timeout(timeout, read=timeout),
            follow_redirects=False,
            transport=transporte,
            verify=contexto_tls,
        )

    return crear


def peticion(tool: str, argumentos: Mapping[str, Any]) -> tuple[str, str, dict[str, Any], dict[str, Any] | None]:
    """`(método, ruta, parámetros, cuerpo)` de la tool; la ruta lleva el número de expediente codificado."""
    numero = quote(str(argumentos.get("numero_expediente", "")), safe="")
    if tool == "consultar_expediente":
        return "GET", f"{PREFIJO}/expedientes/{numero}", {}, None
    if tool == "verificar_integridad":
        return "GET", f"{PREFIJO}/expedientes/{numero}/integridad", {}, None
    if tool == "listar_reportes":
        claves = ("estado", "ciudad", "desde", "hasta", "codigo_infraccion", "limite", "cursor")
        return "GET", f"{PREFIJO}/reportes", {k: argumentos[k] for k in claves if k in argumentos}, None
    if tool == "estadisticas":
        return "GET", f"{PREFIJO}/estadisticas", {k: argumentos[k] for k in ("origen",) if k in argumentos}, None
    if tool in DECISIONES:
        claves = ("motivo", "codigo_confirmado", "literal_confirmado") if tool == "aprobar" else ("motivo", "categoria_motivo")
        cuerpo = {"accion": tool, **{k: argumentos[k] for k in claves if k in argumentos}}
        return "POST", f"{PREFIJO}/expedientes/{numero}/decisiones", {}, cuerpo
    raise ValueError(f"tool fuera del contrato: {tool}")


def _codigo_de_error(respuesta: httpx.Response) -> str:
    try:
        cuerpo = respuesta.json()
    except ValueError:
        return f"http_{respuesta.status_code}"
    codigo = cuerpo.get("code") if isinstance(cuerpo, dict) else None
    return codigo if isinstance(codigo, str) and codigo else f"http_{respuesta.status_code}"


class ClienteRest:
    """Una instancia por URL base; cada llamada abre su cliente `httpx` con la credencial de ese paso."""

    def __init__(self, url_base: str, fabrica: FabricaHttp) -> None:
        self.url_base = url_base.rstrip("/")
        self.fabrica = fabrica

    def __repr__(self) -> str:
        return f"ClienteRest(url_base={self.url_base!r})"

    async def llamar(
        self,
        api_key: str,
        tool: str,
        argumentos: Mapping[str, Any],
        *,
        validador_jwt: str | None = None,
        repetir: int = 1,
    ) -> list[Respuesta]:
        metodo, ruta, parametros, cuerpo = peticion(tool, argumentos)
        cabeceras = {"Authorization": f"Bearer {api_key}", "Accept": "application/json"}
        if tool in DECISIONES:
            if validador_jwt:
                cabeceras[CABECERA_VALIDADOR] = f"Bearer {validador_jwt}"
            if argumentos.get("validador_ref"):
                cabeceras[CABECERA_VALIDADOR_REF] = str(argumentos["validador_ref"])
        async with self.fabrica(cabeceras) as http:

            async def una() -> Respuesta:
                inicio = time.perf_counter()
                try:
                    respuesta = await http.request(metodo, f"{self.url_base}{ruta}", params=parametros, json=cuerpo)
                except httpx.TimeoutException:
                    return Respuesta("transporte_tiempo_agotado", None, _ms(inicio))
                except httpx.HTTPError:
                    return Respuesta("transporte_no_disponible", None, _ms(inicio))
                duracion = _ms(inicio)
                if respuesta.is_success:
                    try:
                        datos = respuesta.json()
                    except ValueError:
                        return Respuesta("respuesta_no_json", None, duracion, respuesta.status_code)
                    return Respuesta(None, datos if isinstance(datos, dict) else None, duracion, respuesta.status_code)
                return Respuesta(_codigo_de_error(respuesta), None, duracion, respuesta.status_code)

            return list(await asyncio.gather(*(una() for _ in range(repetir))))


def _ms(inicio: float) -> int:
    return max(0, round((time.perf_counter() - inicio) * 1000))


__all__ = ["CABECERA_VALIDADOR", "CABECERA_VALIDADOR_REF", "ClienteRest", "FabricaHttp", "fabrica_http", "peticion"]
