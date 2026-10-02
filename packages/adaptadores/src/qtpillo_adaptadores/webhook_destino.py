"""Publicadores del aviso saliente (implementan el puerto `Publicador` del dominio) y la firma detached.

- `FirmadorAvisoEd25519`: envuelve `FirmadorEd25519` (clave vigente de custodia) y expone `kid`/`huella`/`firmar`.
- `PublicadorHttp`: entrega real por httpx con cuerpo canónico y defensa de red (abajo); sin reintento interno.
- `PublicadorMock`: destino simulado (también desplegable en prod) que valida esquema y cabeceras y responde
  aleatoriamente éxito o fallo; `seed`/`rng` inyectables solo en pruebas. Sin fallback ni redirección.

Ninguno usa la clave de servicio.

Defensa de red de `PublicadorHttp` (el destino lo configura la administración con `publicar_configuracion`, auditado,
pero una URL mal puesta o un DNS comprometido no deben volver el worker o la API contra la red interna):

1. Forma: `https://`, sin credenciales ni fragmento. `http://` y loopback solo con `permitir_loopback=True` (pruebas).
2. Host: si `QTPILLO_WEBHOOK_HOSTS_PERMITIDOS` (coma, hosts exactos) no está vacía, el host debe estar en ella.
3. Resolución: se resuelven TODAS las direcciones A/AAAA y se rechaza el destino si alguna no es pública (loopback,
   privada, link-local, site-local, multicast, reservada, no especificada o no global). Una IPv6 que transporta una
   IPv4 (mapeada `::ffff:0:0/96`, compatible `::/96`, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, Teredo) se juzga
   además por esa IPv4: Python marca como globales `fec0::/10`, `64:ff9b::7f00:1` y `::7f00:1`.
4. Conexión fijada a la primera IP validada, conservando `Host` y SNI (el certificado se valida contra el nombre):
   un segundo DNS distinto (rebinding) no cambia el destino.
5. Sin redirecciones (`follow_redirects=False`: un 3xx es un fallo), respuesta leída en streaming con tope
   `MAX_RESPUESTA_BYTES` (64 KiB) y plazo TOTAL `timeout_ms`, que incluye esperar turno, resolver el nombre,
   conectar y leer: la resolución y la entrega corren en un hilo propio y quien publica recibe `timeout` al vencer
   el plazo aunque el DNS tarde o el destino gotee bytes; ese hilo cierra su cliente y termina al agotar los plazos
   por operación. Como mucho `MAX_ENTREGAS_EN_CURSO` entregas a la vez por proceso: sin turno dentro del plazo, la
   entrega no se intenta y devuelve `destino_ocupado` (`entrega_no_intentada(error)` es True: quien publica no debe
   consumir un intento automático por ella).
"""

from __future__ import annotations

import base64
import ipaddress
import os
import random
import socket
import threading
import time
from collections.abc import Callable, Iterable, Mapping
from typing import Any, Protocol
from urllib.parse import urlsplit, urlunsplit

import httpx
from pydantic import ValidationError

from qtpillo_contratos import AvisoDecisionV1
from qtpillo_dominio.casos_uso.webhook_saliente import (
    CABECERA_AVISO_ID,
    CABECERA_FIRMA,
    CABECERA_HASH,
    cabecera_firma,
)

from qtpillo_adaptadores.firma import FirmadorEd25519

TIMEOUT_MS = 5000
MAX_RESPUESTA_BYTES = 64 * 1024
MAX_ENTREGAS_EN_CURSO = 4
VARIABLE_HOSTS = "QTPILLO_WEBHOOK_HOSTS_PERMITIDOS"
CABECERAS_EXIGIDAS = (CABECERA_AVISO_ID, CABECERA_FIRMA, CABECERA_HASH)
HOSTS_LOOPBACK = frozenset({"localhost", "127.0.0.1", "::1"})
ERRORES_NO_INTENTADOS = frozenset({"destino_ocupado"})
NAT64 = ipaddress.IPv6Network("64:ff9b::/96")

Resolver = Callable[..., Any]
Entrega = tuple[bool, "int | None", "str | None"]


class ResultadoEntrega(Protocol):
    """`(ok, http_status, error)`; `error` vacío cuando `ok`."""


class DestinoRechazado(Exception):
    """El destino no pasa la defensa de red; `codigo` es el error estable de la entrega."""

    def __init__(self, codigo: str) -> None:
        super().__init__(codigo)
        self.codigo = codigo


def hosts_permitidos_de_entorno(entorno: Mapping[str, str] | None = None) -> frozenset[str]:
    """`QTPILLO_WEBHOOK_HOSTS_PERMITIDOS` (coma) en minúsculas; vacía = sin lista (solo la validación de red)."""
    texto = (os.environ if entorno is None else entorno).get(VARIABLE_HOSTS) or ""
    return frozenset(h.strip().lower().rstrip(".") for h in texto.split(",") if h.strip())


def entrega_no_intentada(error: str | None) -> bool:
    """True si la entrega no llegó a intentarse (cupo lleno): no debe consumir un intento automático."""
    return error in ERRORES_NO_INTENTADOS


def _ipv4_embebidas(ip: ipaddress.IPv6Address) -> list[ipaddress.IPv4Address]:
    """IPv4 que transporta una IPv6: compatible (`::/96`), NAT64 (`64:ff9b::/96`), 6to4 y Teredo (servidor y cliente)."""
    embebidas: list[ipaddress.IPv4Address] = []
    entero = int(ip)
    if entero >> 32 == 0 and entero > 1:
        embebidas.append(ipaddress.IPv4Address(entero & 0xFFFFFFFF))
    if ip in NAT64:
        embebidas.append(ipaddress.IPv4Address(entero & 0xFFFFFFFF))
    if ip.sixtofour is not None:
        embebidas.append(ip.sixtofour)
    if ip.teredo is not None:
        embebidas.extend(ip.teredo)
    return embebidas


def ip_publica(valor: str) -> str:
    """La IP normalizada si es pública (global, no privada, loopback, link-local, site-local, multicast, reservada ni
    no especificada; una IPv4 mapeada se juzga como IPv4 y una IPv6 que transporta una IPv4 se juzga también por ella);
    si no, `DestinoRechazado('destino_prohibido')`."""
    try:
        ip = ipaddress.ip_address(valor.split("%", 1)[0])
    except ValueError as exc:
        raise DestinoRechazado("destino_prohibido") from exc
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.is_site_local:
            raise DestinoRechazado("destino_prohibido")
        for embebida in _ipv4_embebidas(ip):
            ip_publica(str(embebida))
    if (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
        or not ip.is_global
    ):
        raise DestinoRechazado("destino_prohibido")
    return str(ip)


def direcciones_publicas(host: str, puerto: int, resolver: Resolver) -> tuple[str, ...]:
    """Resuelve A/AAAA y exige que TODAS sean públicas; una IP literal se valida sin resolver."""
    try:
        return (ip_publica(host),)
    except DestinoRechazado:
        try:
            ipaddress.ip_address(host.split("%", 1)[0])
        except ValueError:
            pass
        else:
            raise
    try:
        infos = resolver(host, puerto, type=socket.SOCK_STREAM)
    except (socket.gaierror, OSError) as exc:
        raise DestinoRechazado("dns_invalido") from exc
    direcciones: list[str] = []
    for info in infos:
        ip = ip_publica(str(info[4][0]))
        if ip not in direcciones:
            direcciones.append(ip)
    if not direcciones:
        raise DestinoRechazado("dns_invalido")
    return tuple(direcciones)


def _b64(firma: bytes) -> str:
    return base64.b64encode(firma).decode("ascii")


class FirmadorAvisoEd25519:
    """Firma el aviso con la misma clave vigente de custodia; `kid` es el nombre de la clave registrada."""

    def __init__(self, firmador: FirmadorEd25519, kid: str) -> None:
        self._firmador = firmador
        self._kid = kid
        self.huella: str = firmador.huella

    def kid(self) -> str:
        return self._kid

    def firmar(self, mensaje: bytes) -> bytes:
        return self._firmador.firmar(mensaje)


class PublicadorHttp:
    """Entrega real por HTTP con la defensa de red del módulo; los reintentos los gobiernan el worker y la base.

    `transporte` sustituye la red (pruebas con `httpx.MockTransport`). `cliente` se admite por compatibilidad: si su
    transporte no es el de red (`httpx.HTTPTransport`) se usa como `transporte`; si lo es, cada entrega abre su propio
    cliente (las opciones del inyectado no relajan la defensa). `hosts_permitidos=None` lee `QTPILLO_WEBHOOK_HOSTS_PERMITIDOS`.
    """

    def __init__(
        self,
        *,
        cliente: httpx.Client | None = None,
        transporte: httpx.BaseTransport | None = None,
        timeout_ms: int = TIMEOUT_MS,
        hosts_permitidos: Iterable[str] | None = None,
        resolver: Resolver | None = None,
        permitir_loopback: bool = False,
        max_bytes: int = MAX_RESPUESTA_BYTES,
        max_en_curso: int = MAX_ENTREGAS_EN_CURSO,
    ) -> None:
        if transporte is None and cliente is not None:
            inyectado = getattr(cliente, "_transport", None)
            if inyectado is not None and not isinstance(inyectado, httpx.HTTPTransport):
                transporte = inyectado
        self._transporte = transporte
        self._timeout_ms = timeout_ms
        self._hosts = (
            hosts_permitidos_de_entorno()
            if hosts_permitidos is None
            else frozenset(h.strip().lower().rstrip(".") for h in hosts_permitidos if h.strip())
        )
        self._resolver: Resolver = resolver or socket.getaddrinfo
        self._permitir_loopback = permitir_loopback
        self._max_bytes = max_bytes
        self._en_curso = threading.BoundedSemaphore(max_en_curso)

    # ---------------------------------------------------------------- defensa de red

    def _forma(self, url: str) -> tuple[str, str, int | None, bool]:
        """Validación sin red: `(url, host, puerto, directo)`; `directo` = loopback permitido (sin resolver)."""
        try:
            partes = urlsplit(url)
            puerto = partes.port
        except ValueError as exc:
            raise DestinoRechazado("url_insegura") from exc
        host = (partes.hostname or "").lower().rstrip(".")
        if not host or partes.username or partes.password or partes.fragment:
            raise DestinoRechazado("url_insegura")
        loopback = host in HOSTS_LOOPBACK
        if loopback and self._permitir_loopback:
            if partes.scheme not in ("http", "https"):
                raise DestinoRechazado("url_insegura")
            return url, host, puerto, True
        if partes.scheme != "https":
            raise DestinoRechazado("url_insegura")
        if loopback or host.endswith(".localhost"):
            raise DestinoRechazado("destino_prohibido")
        if self._hosts and host not in self._hosts:
            raise DestinoRechazado("destino_no_permitido")
        return url, host, puerto, False

    def _fijar(self, url: str, host: str, puerto: int | None, directo: bool) -> str:
        """Resuelve y valida (con red, dentro del plazo) y devuelve la URL que apunta a la IP validada."""
        if directo:
            return url
        partes = urlsplit(url)
        ip = direcciones_publicas(host, puerto or 443, self._resolver)[0]
        autoridad = (f"[{ip}]" if ":" in ip else ip) + (f":{puerto}" if puerto else "")
        return urlunsplit(("https", autoridad, partes.path or "/", partes.query, ""))

    def _cliente(self) -> httpx.Client:
        segundos = self._timeout_ms / 1000
        if self._transporte is not None:
            return httpx.Client(transport=self._transporte, timeout=segundos, follow_redirects=False)
        return httpx.Client(timeout=segundos, follow_redirects=False, trust_env=False)

    def _enviar(self, cliente: httpx.Client, url: str, host: str, cuerpo: bytes,
                cabeceras: Mapping[str, str], limite: float) -> Entrega:
        extensiones = {} if host in HOSTS_LOOPBACK and self._permitir_loopback else {"sni_hostname": host}
        peticion = cliente.build_request(
            "POST", url, content=cuerpo, headers={**cabeceras, "Host": host}, extensions=extensiones
        )
        respuesta = cliente.send(peticion, stream=True, follow_redirects=False)
        try:
            leidos = 0
            for trozo in respuesta.iter_bytes():  # ya descomprimido: el tope cubre también una bomba gzip
                leidos += len(trozo)
                if leidos > self._max_bytes:
                    return (False, respuesta.status_code, "respuesta_excede_limite")
                if time.monotonic() > limite:
                    return (False, None, "timeout")
        finally:
            respuesta.close()
        if 200 <= respuesta.status_code < 300:
            return (True, respuesta.status_code, None)
        return (False, respuesta.status_code, "destino_no_disponible")

    def publicar(
        self,
        url: str,
        cuerpo: bytes,
        *,
        aviso_id: str,
        firma_b64: str,
        kid: str,
        huella: str,
        hash_cuerpo: str,
    ) -> tuple[bool, int | None, str | None]:
        try:
            original, host, puerto, directo = self._forma(url)
        except DestinoRechazado as exc:
            return (False, None, exc.codigo)
        cabeceras = {
            "Content-Type": "application/json",
            CABECERA_AVISO_ID: str(aviso_id),
            CABECERA_HASH: hash_cuerpo,
            CABECERA_FIRMA: cabecera_firma(kid, huella, firma_b64),
        }
        plazo = self._timeout_ms / 1000
        limite = time.monotonic() + plazo
        if not self._en_curso.acquire(timeout=plazo):
            return (False, None, "destino_ocupado")
        cliente = self._cliente()
        resultado: list[Entrega] = []

        def entregar() -> None:
            try:
                fijada = self._fijar(original, host, puerto, directo)
                if time.monotonic() >= limite:
                    # El hilo principal ya dio la entrega por vencida (`timeout`): no se envía nada después.
                    resultado.append((False, None, "timeout"))
                    return
                resultado.append(self._enviar(cliente, fijada, host, cuerpo, cabeceras, limite))
            except DestinoRechazado as exc:
                resultado.append((False, None, exc.codigo))
            except httpx.TimeoutException:
                resultado.append((False, None, "timeout"))
            except (httpx.HTTPError, OSError, RuntimeError):
                resultado.append((False, None, "error_red"))
            finally:
                cliente.close()
                self._en_curso.release()

        hilo = threading.Thread(target=entregar, name="qtpillo-aviso-entrega", daemon=True)
        hilo.start()
        hilo.join(max(0.0, limite - time.monotonic()))
        if hilo.is_alive() or not resultado:
            cliente.close()  # mejor esfuerzo: corta el socket del destino que retiene la entrega
            return (False, None, "timeout")
        return resultado[0]


class PublicadorMock:
    """Destino simulado: valida el contrato y las cabeceras y responde al azar. Sin redirección al real."""

    def __init__(self, *, rng: random.Random | None = None) -> None:
        self._rng = rng if rng is not None else random.Random()

    def publicar(
        self,
        url: str,
        cuerpo: bytes,
        *,
        aviso_id: str,
        firma_b64: str,
        kid: str,
        huella: str,
        hash_cuerpo: str,
    ) -> tuple[bool, int | None, str | None]:
        try:
            AvisoDecisionV1.model_validate_json(cuerpo)
        except (ValidationError, ValueError):
            return (False, 422, "contrato_invalido")
        if not aviso_id or not firma_b64 or not hash_cuerpo:
            return (False, 422, "cabeceras_incompletas")
        if self._rng.random() < 0.5:
            return (True, 200, None)
        return (False, 500, "destino_no_disponible")


class PublicadorEnrutado:
    """Elige el publicador según el destino explícito (`mock` o `real`); nunca cambia de destino al fallar."""

    def __init__(self, *, real: PublicadorHttp, mock: PublicadorMock) -> None:
        self._real = real
        self._mock = mock

    def publicar(self, destino: str, url: str | None, cuerpo: bytes, *, aviso_id: str, firma_b64: str,
                 kid: str, huella: str, hash_cuerpo: str) -> tuple[bool, int | None, str | None]:
        publicador: PublicadorHttp | PublicadorMock = self._mock if destino == "mock" else self._real
        objetivo = url or ""
        return publicador.publicar(
            objetivo,
            cuerpo,
            aviso_id=aviso_id,
            firma_b64=firma_b64,
            kid=kid,
            huella=huella,
            hash_cuerpo=hash_cuerpo,
        )


def firma_b64(firma: bytes | None) -> str | None:
    """Base64 de la firma detached (64 bytes Ed25519); `None` si no se pudo firmar."""
    return None if firma is None else _b64(firma)


__all__ = [
    "CABECERAS_EXIGIDAS",
    "MAX_ENTREGAS_EN_CURSO",
    "MAX_RESPUESTA_BYTES",
    "TIMEOUT_MS",
    "VARIABLE_HOSTS",
    "ERRORES_NO_INTENTADOS",
    "DestinoRechazado",
    "FirmadorAvisoEd25519",
    "PublicadorEnrutado",
    "PublicadorHttp",
    "PublicadorMock",
    "direcciones_publicas",
    "entrega_no_intentada",
    "firma_b64",
    "hosts_permitidos_de_entorno",
    "ip_publica",
]