"""Cabeceras de seguridad en toda respuesta HTTP de la API, también en errores, 413 del tope, CORS y streams.

| cabecera | valor | por qué |
|---|---|---|
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | el navegador no vuelve a hablar HTTP plano con la API (2 años) |
| `X-Content-Type-Options` | `nosniff` | un JSON o un WAV nunca se interpreta como HTML o script |
| `Referrer-Policy` | `no-referrer` | ninguna URL de la API (números de expediente, ids) sale en `Referer` |
| `X-Frame-Options` | `DENY` | la API no se embebe en marcos (navegadores sin CSP 2) |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` | lo que devuelve la API no carga ni ejecuta nada si un navegador lo abre como documento |

Son cabeceras de respuesta: no afectan a CORS (que decide con `Origin` y sus propias cabeceras), al `text/event-stream`
del asistente ni al `audio/wav` de la voz, que la web consume con `fetch` y no como documento. Middleware ASGI puro (no
`BaseHTTPMiddleware`, que almacenaría los streams): solo añade al mensaje `http.response.start` las que la respuesta
no trae ya, sin tocar el cuerpo. Va por fuera de todo para cubrir también las respuestas de CORS y del tope del cuerpo.
"""

from __future__ import annotations

from collections.abc import Mapping

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

CABECERAS_SEGURIDAD: Mapping[str, str] = {
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
}


class CabecerasSeguridad:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def enviar(mensaje: Message) -> None:
            if mensaje["type"] == "http.response.start":
                cabeceras = MutableHeaders(scope=mensaje)
                for nombre, valor in CABECERAS_SEGURIDAD.items():
                    if nombre not in cabeceras:
                        cabeceras.append(nombre, valor)
            await send(mensaje)

        await self.app(scope, receive, enviar)


__all__ = ["CABECERAS_SEGURIDAD", "CabecerasSeguridad"]
