"""Capas ASGI de la raíz HTTP del MCP: cabeceras de seguridad, `Host`/`Origin` permitidos y tope de cuerpo.

- `CabecerasSeguridad` añade a TODA respuesta (también 401, 413, 421 y 5xx de las capas internas) HSTS, `nosniff`,
  `Referrer-Policy: no-referrer` y `X-Frame-Options: DENY`, sin pisar una cabecera que la respuesta ya traiga.
- `HostsPermitidos` protege las rutas MCP contra DNS rebinding con la validación del SDK (`TransportSecuritySettings`):
  FastMCP 3.2 crea el gestor de sesiones sin `security_settings`, así que la comprobación vive aquí. `Host` fuera de
  `QTPILLO_MCP_HOSTS_PERMITIDOS` → 421; `Origin` presente y fuera de la lista CORS → 403.
- `LimiteCuerpo` rechaza en las rutas MCP un cuerpo mayor que `QTPILLO_MCP_MAX_CUERPO_BYTES` con 413, por
  `Content-Length` o por lo leído, antes de que el transporte lo cargue entero (`RequestBodyLimitMiddleware` del SDK).
  Las rutas OAuth acotan su propio cuerpo (`oauth.LONGITUD_MAXIMA_CUERPO`).
"""

from __future__ import annotations

from collections.abc import Iterable

from mcp.server.transport_security import (
    RequestBodyLimitMiddleware,
    TransportSecurityMiddleware,
    TransportSecuritySettings,
)
from starlette.requests import HTTPConnection
from starlette.types import ASGIApp, Message, Receive, Scope, Send

CABECERAS_SEGURIDAD: tuple[tuple[bytes, bytes], ...] = (
    (b"strict-transport-security", b"max-age=63072000; includeSubDomains"),
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"no-referrer"),
    (b"x-frame-options", b"DENY"),
)


def _en_rutas(scope: Scope, prefijos: tuple[str, ...]) -> bool:
    ruta = scope.get("path", "")
    return any(ruta == p or ruta.startswith(p + "/") for p in prefijos)


class CabecerasSeguridad:
    """Añade las cabeceras de seguridad a cada `http.response.start` que no las traiga."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def enviar(mensaje: Message) -> None:
            if mensaje["type"] == "http.response.start":
                cabeceras = list(mensaje.get("headers", []))
                presentes = {nombre.lower() for nombre, _ in cabeceras}
                cabeceras.extend((n, v) for n, v in CABECERAS_SEGURIDAD if n not in presentes)
                mensaje = {**mensaje, "headers": cabeceras}
            await send(mensaje)

        await self.app(scope, receive, enviar)


class HostsPermitidos:
    """DNS rebinding: en las rutas MCP, `Host` debe estar en la lista y un `Origin` presente, entre los permitidos."""

    def __init__(
        self, app: ASGIApp, *, prefijos: Iterable[str], hosts: Iterable[str], origenes: Iterable[str] = ()
    ) -> None:
        self.app = app
        self.prefijos = tuple(p.rstrip("/") for p in prefijos)
        self.seguridad = TransportSecurityMiddleware(
            TransportSecuritySettings(
                enable_dns_rebinding_protection=True, allowed_hosts=list(hosts), allowed_origins=list(origenes)
            )
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("method") == "OPTIONS" or not _en_rutas(scope, self.prefijos):
            await self.app(scope, receive, send)
            return
        # `is_post=False`: el tipo de contenido lo valida el propio transporte; aquí solo Host y Origin.
        rechazo = await self.seguridad.validate_request(HTTPConnection(scope), is_post=False)
        if rechazo is not None:
            await rechazo(scope, receive, send)
            return
        await self.app(scope, receive, send)


class LimiteCuerpo:
    """413 en las rutas MCP con un cuerpo mayor que `maximo`; el resto de rutas pasa sin tocar."""

    def __init__(self, app: ASGIApp, *, prefijos: Iterable[str], maximo: int) -> None:
        self.app = app
        self.prefijos = tuple(p.rstrip("/") for p in prefijos)
        self.acotada = RequestBodyLimitMiddleware(app, maximo)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("method") not in ("GET", "HEAD", "OPTIONS") and _en_rutas(
            scope, self.prefijos
        ):
            await self.acotada(scope, receive, send)
            return
        await self.app(scope, receive, send)


__all__ = ["CABECERAS_SEGURIDAD", "CabecerasSeguridad", "HostsPermitidos", "LimiteCuerpo"]
