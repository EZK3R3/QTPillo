"""Transporte hacia ``innti-dev``: destino por allowlist de host y respuesta acotada.

La API key de ``innti-dev`` solo viaja a los hosts aprobados, en cualquier entorno,
y la respuesta se lee en streaming hasta un tope de bytes: un cuerpo mayor se marca
como excedido sin cargarlo entero en memoria. Lo usan los adaptadores visual y
evaluador de NeuroCNT; no conoce contratos, prompts ni la orquestación.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import Any, Mapping
from urllib.parse import urlsplit

from ...config import HOSTS_APROBADOS_INNTI_DEV


def destino_https_aprobado(url: str, hosts_aprobados: frozenset[str]) -> bool:
    """HTTPS, sin credenciales, query, fragmento ni puerto, y host en ``hosts_aprobados``.

    Cada clave de proveedor tiene su propia lista: el llamador pasa la del
    proveedor dueño de la clave que va a enviar. Una lista vacía no aprueba nada.
    """
    try:
        partes = urlsplit(str(url))
        puerto = partes.port
    except ValueError:
        return False
    return (
        partes.scheme == "https"
        and partes.hostname is not None
        and partes.hostname.lower() in hosts_aprobados
        and partes.username is None
        and partes.password is None
        and puerto is None
        and not partes.query
        and not partes.fragment
    )


def destino_innti_aprobado(url: str) -> bool:
    """Destino al que puede viajar `INNTI_DEV_API_KEY` (gateway de Quipux)."""
    return destino_https_aprobado(url, HOSTS_APROBADOS_INNTI_DEV)


@dataclass(frozen=True)
class RespuestaAcotada:
    """Estado, cabeceras y como mucho ``limite`` bytes del cuerpo ya leídos."""

    status_code: int
    headers: Mapping[str, str]
    content: bytes
    excedida: bool = False

    def json(self) -> Any:
        if self.excedida:
            raise ValueError("respuesta_excedida")
        return json.loads(self.content.decode("utf-8"))


def post_json_acotado(
    cliente: Any, url: str, *, cuerpo: Mapping[str, Any], cabeceras: Mapping[str, str],
    limite_bytes: int,
) -> RespuestaAcotada:
    """POST JSON leyendo la respuesta en streaming hasta ``limite_bytes``.

    Una ``Content-Length`` declarada mayor que el tope corta sin leer el cuerpo; si
    no hay cabecera, la lectura se detiene al superar el tope. Los bytes contados son
    los ya decodificados, de modo que una compresión no esquiva el límite.
    """
    with cliente.stream("POST", url, json=dict(cuerpo), headers=dict(cabeceras)) as respuesta:
        declarado = respuesta.headers.get("content-length")
        if declarado is not None and declarado.strip().isdigit() and int(declarado) > limite_bytes:
            return RespuestaAcotada(respuesta.status_code, respuesta.headers, b"", True)
        partes: list[bytes] = []
        total = 0
        for trozo in respuesta.iter_bytes():
            total += len(trozo)
            if total > limite_bytes:
                return RespuestaAcotada(respuesta.status_code, respuesta.headers, b"", True)
            partes.append(trozo)
        return RespuestaAcotada(respuesta.status_code, respuesta.headers, b"".join(partes))


__all__ = [
    "HOSTS_APROBADOS_INNTI_DEV",
    "RespuestaAcotada",
    "destino_https_aprobado",
    "destino_innti_aprobado",
    "post_json_acotado",
]
