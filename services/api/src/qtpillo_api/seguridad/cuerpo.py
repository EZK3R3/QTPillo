"""Tope del cuerpo de cada petición: 413 `problema.v1` ANTES de leerlo, por `Content-Length` o cortando el stream.

Starlette parsea el multipart completo (con temporales en disco) y FastAPI lee todo el JSON antes de que la ruta vea
un byte, así que `archivo.read(TAMANO_MAXIMO_ORIGINAL + 1)` por sí solo no protege el host: un JWT anónimo bastaría
para agotar disco y CPU. Este middleware ASGI puro se ejecuta antes del enrutador y decide por método y ruta:

| petición | tope | `code` |
|---|---|---|
| `POST /v1/reportes/{id}/originales` | 1572864 + 16384 bytes (original más margen del multipart) | `original_demasiado_grande` |
| cualquier otra | 65536 bytes | `cuerpo_demasiado_grande` |

Con `Content-Length` por encima del tope responde 413 sin invocar la aplicación (ni autenticación ni dominio) y con
`Connection: close`, para que uvicorn cierre el socket en vez de drenar el resto del cuerpo. Sin `Content-Length`
(`Transfer-Encoding: chunked`) envuelve `receive` y, al superar el tope, lanza `ProblemaHttp` desde la lectura del
cuerpo: FastAPI re-lanza las `HTTPException` (`ProblemaHttp` lo es) y el manejador registrado responde el mismo 413;
Starlette cierra los temporales del multipart al abortar. El dominio conserva su comprobación como segunda barrera.
El 413 del tope se decide antes que la autenticación: es más barato que resolver el JWKS y el tope es público en el
contrato, así que no revela nada.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass

from starlette.requests import Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from qtpillo_dominio.casos_uso.ingesta import TAMANO_MAXIMO_ORIGINAL
from qtpillo_dominio.casos_uso.ingesta_clip import TAMANO_MAXIMO_CLIP

from qtpillo_api.rutas import PREFIJO
from qtpillo_api.rutas.errores import DETALLES_FIJOS, ProblemaHttp, respuesta_problema

MARGEN_MULTIPART = 16 * 1024
TOPE_CUERPO_JSON = 64 * 1024
CABECERAS_CIERRE = {"Connection": "close"}
PATRON_ORIGINALES = re.compile(rf"^{re.escape(PREFIJO)}/reportes/[^/]+/originales/?$")
PATRON_CLIP = re.compile(rf"^{re.escape(PREFIJO)}/reportes/[^/]+/clip/?$")
PATRON_LONGITUD = re.compile(r"[0-9]+")


@dataclass(frozen=True)
class Tope:
    """Máximo de bytes admitidos en el cuerpo y `code` del `problema.v1` con el que se rechaza."""

    maximo: int
    code: str


TOPE_JSON = Tope(TOPE_CUERPO_JSON, "cuerpo_demasiado_grande")
TOPE_ORIGINAL = Tope(TAMANO_MAXIMO_ORIGINAL + MARGEN_MULTIPART, "original_demasiado_grande")
TOPE_CLIP = Tope(TAMANO_MAXIMO_CLIP + MARGEN_MULTIPART, "clip_demasiado_grande")


def tope_para(metodo: str, ruta: str) -> Tope:
    """Tope del original/clip solo para `POST …/originales` o `…/clip`; todo lo demas usa el tope general."""
    if metodo.upper() == "POST":
        if PATRON_ORIGINALES.fullmatch(ruta):
            return TOPE_ORIGINAL
        if PATRON_CLIP.fullmatch(ruta):
            return TOPE_CLIP
    return TOPE_JSON


def longitud_declarada(cabeceras: Iterable[tuple[bytes, bytes]]) -> int | None:
    """`Content-Length` como entero no negativo; ausente o mal formado → None (el servidor ya rechaza los inválidos)."""
    for nombre, valor in cabeceras:
        if nombre.lower() == b"content-length":
            texto = valor.decode("latin-1").strip()
            return int(texto) if PATRON_LONGITUD.fullmatch(texto) else None
    return None


def ruta_de(scope: Scope) -> str:
    """Ruta sin `root_path`, como la ve el enrutador."""
    ruta: str = scope.get("path", "")
    raiz: str = scope.get("root_path", "")
    if raiz and ruta.startswith(raiz) and (len(ruta) == len(raiz) or ruta[len(raiz)] == "/"):
        return ruta[len(raiz) :]
    return ruta


def problema_cuerpo(tope: Tope) -> ProblemaHttp:
    return ProblemaHttp(413, tope.code, detail=DETALLES_FIJOS.get(tope.code), cabeceras=CABECERAS_CIERRE)


class LimiteCuerpo:
    """Middleware ASGI puro (no `BaseHTTPMiddleware`): debe envolver `receive` y responder sin consumir el cuerpo."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        tope = tope_para(scope.get("method", ""), ruta_de(scope))
        declarada = longitud_declarada(scope.get("headers", ()))
        if declarada is not None and declarada > tope.maximo:
            await respuesta_problema(Request(scope), problema_cuerpo(tope))(scope, receive, send)
            return

        recibidos = 0

        async def receive_acotado() -> Message:
            nonlocal recibidos
            mensaje = await receive()
            if mensaje["type"] == "http.request":
                recibidos += len(mensaje.get("body", b""))
                if recibidos > tope.maximo:
                    raise problema_cuerpo(tope)
            return mensaje

        await self.app(scope, receive_acotado, send)


__all__ = [
    "CABECERAS_CIERRE",
    "LimiteCuerpo",
    "MARGEN_MULTIPART",
    "PATRON_CLIP",
    "PATRON_ORIGINALES",
    "TOPE_CLIP",
    "TOPE_CUERPO_JSON",
    "TOPE_JSON",
    "TOPE_ORIGINAL",
    "Tope",
    "longitud_declarada",
    "problema_cuerpo",
    "ruta_de",
    "tope_para",
]
