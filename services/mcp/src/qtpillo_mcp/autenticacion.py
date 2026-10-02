"""Identidad del cliente de integración: api key → `autenticar_cliente_integracion()` (DA-44).

- HTTP: `VerificadorApiKey` (un `TokenVerifier` de FastMCP) recibe el Bearer de cada petición. Una clave sin la forma
  `qtp_<64 hex>` se rechaza sin tocar la base; una clave desconocida, inactiva o vencida también (`None` → 401
  `api_key_invalida`). Un fallo de dependencia al resolver la clave (p. ej. `base_datos_no_disponible`) NO se enmascara
  como rechazo de credencial: se propaga y el transporte responde un error de servidor (no 401). La clave solo viaja a
  la función de la base; nunca se registra ni se compara aquí.
- stdio: el proceso se autentica una vez al arrancar con `QTPILLO_MCP_API_KEY` y todas las llamadas actúan por ese
  cliente (`cliente_fijo`); sin clave válida el proceso termina.

`cliente_de_peticion(fijo)` resuelve el cliente de la llamada en curso: primero el token HTTP verificado, después el
cliente fijo; `None` si no hay identidad.
"""

from __future__ import annotations

import json
import logging
from contextvars import ContextVar
from uuid import UUID

import anyio
from fastmcp.server.auth import AccessToken, TokenVerifier
from fastmcp.server.dependencies import get_access_token
from qtpillo_dominio.casos_uso.integracion import PATRON_API_KEY, autenticar_cliente
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.puertos import RepositorioServicio
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Receive, Scope, Send

_log = logging.getLogger("qtpillo_mcp.autenticacion")


class VerificadorApiKey(TokenVerifier):
    """`verify_token(api_key)` → `AccessToken(client_id=<uuid>, scopes=<ordenados>, claims={'nombre'})` o `None`."""

    def __init__(self, servicio: RepositorioServicio) -> None:
        super().__init__()
        self._servicio = servicio

    async def verify_token(self, token: str) -> AccessToken | None:
        if not isinstance(token, str) or not PATRON_API_KEY.fullmatch(token):
            return None
        try:
            cliente = await anyio.to_thread.run_sync(lambda: autenticar_cliente(token, servicio=self._servicio))
        except ErrorDominio as exc:
            if exc.code == "api_key_invalida":
                return None
            # Fallo de dependencia al resolver la clave (p. ej. `base_datos_no_disponible`): NO es un rechazo de
            # credencial, así que no se convierte en `None` (que FastMCP respondería como 401 `api_key_invalida`).
            # Se propaga y el transporte responde un error de servidor sin exponer el código, el detalle ni la clave.
            _log.warning("autenticacion no disponible code=%s", exc.code)
            raise
        return AccessToken(
            token=token,
            client_id=str(cliente.id),
            scopes=sorted(cliente.scopes),
            claims={"nombre": cliente.nombre},
        )


def cliente_desde_token(token: AccessToken | None) -> ClienteIntegracion | None:
    if token is None:
        return None
    try:
        cliente_id = UUID(token.client_id)
    except (ValueError, TypeError):
        return None
    nombre = str((token.claims or {}).get("nombre") or "")
    return ClienteIntegracion(id=cliente_id, nombre=nombre, scopes=frozenset(token.scopes))


def cliente_de_peticion(fijo: ClienteIntegracion | None) -> ClienteIntegracion | None:
    """Cliente de la llamada en curso: token HTTP verificado o, en stdio, el cliente autenticado al arrancar."""
    return cliente_desde_token(get_access_token()) or fijo


# ----------------------------------------------------------------------------- canal OpenCode

_integracion: ContextVar[ClienteIntegracion | None] = ContextVar("qtpillo_mcp_integracion", default=None)


def cliente_integracion_actual() -> ClienteIntegracion | None:
    """Cliente resuelto por `CabeceraIntegracion` para la petición en curso (canal OpenCode)."""
    return _integracion.get()


def usuario_de_peticion() -> Usuario | None:
    """`Usuario` OAuth de la llamada en curso; `None` en el canal legado (la tool usa `validador_jwt`)."""
    from qtpillo_mcp.oauth import usuario_oauth_de_token

    return usuario_oauth_de_token(get_access_token())


class CabeceraIntegracion:
    """ASGI: resuelve el cliente de integración desde `X-Qtpillo-Integracion-Key` una sola vez por petición.

    La api key del canal OpenCode viaja en una cabecera propia, distinta del bearer OAuth. Se autentica
    contra la base (misma función que el canal legado) y queda en un `ContextVar` que las tools leen;
    una clave ausente, mal formada o desconocida deja `None` (la tool responde `api_key_invalida`). Si la base
    no responde no es una clave inválida: la petición termina con 503 `base_datos_no_disponible` (el canal legado
    también responde un error de servidor). El valor de la cabecera nunca se registra.
    """

    def __init__(self, app: ASGIApp, *, servicio: RepositorioServicio, cabecera: str) -> None:
        self.app = app
        self._servicio = servicio
        self._cabecera = cabecera

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        clave = Headers(scope=scope).get(self._cabecera)
        cliente: ClienteIntegracion | None = None
        if clave and PATRON_API_KEY.fullmatch(clave):
            try:
                cliente = await anyio.to_thread.run_sync(lambda: autenticar_cliente(clave, servicio=self._servicio))
            except ErrorDominio as exc:
                if exc.tipo == "dependencia":
                    _log.warning("autenticacion no disponible code=%s canal=opencode", exc.code)
                    await responder_no_disponible(send, exc.code)
                    return
                cliente = None
        token = _integracion.set(cliente)
        try:
            await self.app(scope, receive, send)
        finally:
            _integracion.reset(token)


async def responder_no_disponible(send: Send, code: str) -> None:
    """503 `temporarily_unavailable` con el `code` de dependencia; sin la credencial ni el detalle."""
    cuerpo = json.dumps(
        {"error": "temporarily_unavailable", "code": code if code == "base_datos_no_disponible" else "error_interno"}
    ).encode()
    await send(
        {
            "type": "http.response.start",
            "status": 503,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(cuerpo)).encode()),
                (b"cache-control", b"no-store"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": cuerpo})


__all__ = [
    "CabeceraIntegracion",
    "VerificadorApiKey",
    "cliente_de_peticion",
    "cliente_desde_token",
    "cliente_integracion_actual",
    "responder_no_disponible",
    "usuario_de_peticion",
]
