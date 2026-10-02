"""Dirección del cliente, una sola regla para los límites, los rechazos y la auditoría.

En producción la API corre en un contenedor detrás de Traefik (Dokploy, red overlay `dokploy-network` = 10.0.1.0/24),
el único proxy delante: Traefik agrega al final de `X-Forwarded-For` la dirección del par que se le conectó. Por eso
la dirección del cliente es la **última** entrada de `X-Forwarded-For`, nunca la primera (la escribe el cliente y
puede inventarla); sin la cabecera, el par TCP. uvicorn arranca con `--proxy-headers` y confía solo en
`FORWARDED_ALLOW_IPS` (defecto de la imagen 10.0.1.0/24), así que su `request.client` coincide con esta regla.

Por qué se lee `X-Forwarded-For` aquí y no solo `request.client`: la regla tiene que valer igual detrás de uvicorn y
sin él (el `TestClient` de las pruebas no pasa por el `ProxyHeadersMiddleware` de uvicorn) y no depender de cómo se
arranque el servidor. En producción las dos fuentes dan la misma dirección: el contenedor no publica su puerto y solo
Traefik, desde la red de confianza, le habla, así que la última entrada es la que agregó Traefik y es también la que
uvicorn pone en `request.client` (la primera no confiable desde la derecha). Si el puerto de la API quedara expuesto
sin Traefik delante, un cliente podría elegir la dirección con la que lo limitan: ese despliegue no es admitido.

- `ip_cliente(request)`: la dirección tal cual (sin puerto, corchetes ni zona) si es una IP válida; si no, None. Es la
  que se guarda en `auditoria_log.ip` (columna `inet`).
- `ip_de(request)`: la identidad de red de los límites: `ip_cliente` normalizada con `normalizar_ip` (una IPv6 cuenta
  por su /64 y una IPv4 mapeada en IPv6 como la IPv4) o, si no es una IP, el valor recortado.
"""

from __future__ import annotations

import ipaddress

from starlette.requests import Request

LONGITUD_IP = 64
PREFIJO_IPV6 = 64


def _sin_adornos(valor: str) -> str:
    texto = valor.strip()
    if texto.startswith("[") and "]" in texto:
        texto = texto[1 : texto.index("]")]
    elif texto.count(":") == 1:
        texto = texto.split(":", 1)[0]
    return texto.split("%", 1)[0]


def normalizar_ip(valor: str) -> str:
    """IPv4 tal cual; IPv6 como su red /64 (IPv4 mapeada → IPv4); sin corchetes, zona ni puerto; otra cosa, recortada."""
    try:
        ip = ipaddress.ip_address(_sin_adornos(valor))
    except ValueError:
        return valor.strip()[:LONGITUD_IP]
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.IPv6Network((ip, PREFIJO_IPV6), strict=False))
    return str(ip)


def direccion_declarada(request: Request) -> str:
    """Última entrada no vacía de `X-Forwarded-For` o, sin ella, el host del par TCP (`"desconocida"` si no hay)."""
    reenviada = request.headers.get("x-forwarded-for")
    if reenviada:
        ultima = reenviada.split(",")[-1].strip()
        if ultima:
            return ultima
    return request.client.host if request.client is not None else "desconocida"


def ip_cliente(request: Request) -> str | None:
    """Dirección del cliente como IP válida (IPv4 mapeada → IPv4), o None si lo declarado no es una IP."""
    try:
        ip = ipaddress.ip_address(_sin_adornos(direccion_declarada(request)))
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return str(ip.ipv4_mapped)
    return str(ip)


def ip_de(request: Request) -> str:
    """Identidad de red de los límites: la dirección de `direccion_declarada` normalizada con `normalizar_ip`."""
    return normalizar_ip(direccion_declarada(request))


__all__ = ["LONGITUD_IP", "PREFIJO_IPV6", "direccion_declarada", "ip_cliente", "ip_de", "normalizar_ip"]
