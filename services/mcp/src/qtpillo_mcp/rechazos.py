"""Rechazos de credenciales del MCP con `qtpillo_adaptadores.rechazos.RegistroRechazos`: freno por dirección y
auditoría agregada, para que un 401 anónimo no sea una escritura sin límite sobre `auditoria_log` (append-only).

Orden en `/mcp`, `/mcp/opencode` y `POST /oauth/token`, antes de que la credencial llegue a la base:

1. `BloqueoRechazos` (capa de la raíz): si la dirección ya agotó sus rechazos en la ventana, 429 `limite_llamadas`
   con `Retry-After`, sin abrir conexión ni escribir fila (el intento bloqueado se cuenta y se vuelca después).
2. Al rechazar (`SinApiKey`, `SinOAuth`, `/oauth/token` con un código o un refresh que no sirven),
   `ProteccionRechazos.rechazar` cuenta el rechazo y escribe la fila solo cuando el registro lo decide: la primera de
   cada (dirección, `code`) por ventana, con `detalle.rechazos_agregados = n` si antes se contaron n sin fila.
`LimiteAnonimo` acota además, por dirección y minuto, las escrituras anónimas de OAuth (`POST /oauth/register` y
`GET /oauth/authorize`, que crean filas sin credencial): pasado el tope, 429 sin tocar la base.

3. `ProteccionRechazos.volcar` escribe, una fila por clave, lo que ninguna fila nueva recogió (`drenar`): el hilo de
   `iniciar_volcado` cada minuto y el `lifespan` al apagar (`todo=True`).

La dirección es la de `red_de_scope` (el par TCP, o el cliente si uvicorn confía en el proxy por
`FORWARDED_ALLOW_IPS`; la misma regla que la API: la última entrada de `X-Forwarded-For` que agrega Traefik),
normalizada para la clave del freno como en la API: una IPv6 cuenta por su /64 y una IPv4 mapeada como la IPv4.
"""

from __future__ import annotations

import ipaddress
import json
import logging
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace

from qtpillo_adaptadores.rechazos import RegistroRechazos
from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import Auditor
from starlette.types import ASGIApp, Receive, Scope, Send

from qtpillo_mcp.middleware.auditoria import SIN_RED, AuditorConRed, ContextoRed, red_de_scope

CODE_BLOQUEO = "limite_llamadas"
CLAVE_AGREGADOS = "rechazos_agregados"
ACCION_AUTENTICACION = "mcp.autenticacion"
ACCION_TOKEN = "mcp.oauth_token"
PREFIJO_IPV6 = 64
LONGITUD_IP = 64
PERIODO_VOLCADO_SEGUNDOS = 60.0
SIN_DIRECCION = "desconocida"
_log = logging.getLogger("qtpillo_mcp.rechazos")


def normalizar_ip(valor: str | None) -> str:
    """Clave de red del freno: IPv4 tal cual, IPv6 como su /64 (IPv4 mapeada → IPv4); otra cosa, recortada."""
    if not valor:
        return SIN_DIRECCION
    texto = valor.strip().split("%", 1)[0].strip("[]")
    try:
        ip = ipaddress.ip_address(texto)
    except ValueError:
        return valor.strip()[:LONGITUD_IP]
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.IPv6Network((ip, PREFIJO_IPV6), strict=False))
    return str(ip)


def _ip_para_base(ip: str | None) -> str | None:
    """La dirección normalizada si cabe en `inet` (IPv4, IPv6 o red /64); si no, None."""
    if ip is None:
        return None
    try:
        ipaddress.ip_network(ip, strict=False)
    except ValueError:
        return None
    return ip


@dataclass(frozen=True)
class LimitesRechazos:
    """Topes del freno: `por_ventana` rechazos por dirección en `ventana_segundos` antes del 429, y como mucho
    `auditados_por_minuto` filas de rechazo por minuto en el proceso."""

    por_ventana: int = 20
    ventana_segundos: int = 60
    auditados_por_minuto: int = 600


class ProteccionRechazos:
    """Freno por dirección y auditoría agregada de los rechazos de credenciales del MCP."""

    def __init__(self, auditor: Auditor, limites: LimitesRechazos | None = None, *, registro: RegistroRechazos | None = None):
        limites = limites or LimitesRechazos()
        self.registro = registro or RegistroRechazos(
            maximo_por_ventana=limites.por_ventana,
            ventana_segundos=float(limites.ventana_segundos),
            auditadas_por_minuto=limites.auditados_por_minuto,
            codigo_bloqueo=CODE_BLOQUEO,
        )
        self._auditor = auditor

    def bloqueo(self, scope: Scope, *, accion: str) -> int | None:
        """Segundos de `Retry-After` si la dirección agotó sus rechazos; None si puede intentar. Nunca toca la base."""
        return self.registro.bloqueo(normalizar_ip(red_de_scope(scope).ip), accion=accion)

    def rechazar(self, scope: Scope, registro: RegistroAuditoria) -> bool:
        """Cuenta el rechazo de `registro.resultado` y escribe la fila solo si toca (con los agregados); True si la
        escribió. La fila lleva la dirección exacta y el user agent; la clave del freno, la normalizada."""
        red = red_de_scope(scope)
        decision = self.registro.registrar(normalizar_ip(red.ip), registro.resultado, accion=registro.accion)
        if not decision.auditar:
            return False
        if decision.agregados:
            registro = replace(registro, detalle={**registro.detalle, CLAVE_AGREGADOS: decision.agregados})
        auditar_sin_fallar(AuditorConRed(self._auditor, red), registro)
        return True

    def volcar(self, *, todo: bool = False) -> int:
        """Audita lo drenado (una fila por clave) y devuelve cuántas filas intentó escribir."""
        pendientes = self.registro.drenar(todo=todo)
        for pendiente in pendientes:
            registro = RegistroAuditoria(
                accion=pendiente.accion or ACCION_AUTENTICACION,
                actor_tipo="integracion",
                resultado=pendiente.codigo,
                detalle={CLAVE_AGREGADOS: pendiente.cantidad},
            )
            ip = _ip_para_base(pendiente.ip)
            red = ContextoRed(ip=ip) if ip is not None else SIN_RED
            auditar_sin_fallar(AuditorConRed(self._auditor, red), registro)
        if pendientes:
            _log.info("rechazos_volcados filas=%d rechazos=%d", len(pendientes), sum(p.cantidad for p in pendientes))
        return len(pendientes)

    def podar(self) -> None:
        self.registro.podar()
        self.volcar()


def iniciar_volcado(proteccion: ProteccionRechazos, *, periodo: float = PERIODO_VOLCADO_SEGUNDOS) -> threading.Event:
    """Hilo que poda y vuelca cada `periodo` segundos; el `Event` devuelto lo detiene. Un fallo nunca tumba el proceso."""
    detener = threading.Event()

    def volcar_siempre() -> None:
        while not detener.wait(periodo):
            try:
                proteccion.podar()
            except Exception:  # noqa: BLE001 — el volcado nunca tumba el proceso
                _log.warning("volcado de rechazos fallido")

    threading.Thread(target=volcar_siempre, name="mcp-rechazos", daemon=True).start()
    return detener


async def responder_bloqueo(send: Send, espera: int) -> None:
    """429 `limite_llamadas` con `Retry-After`; sin fila ni conexión."""
    cuerpo = json.dumps({"error": "rate_limited", "code": CODE_BLOQUEO}).encode()
    await send(
        {
            "type": "http.response.start",
            "status": 429,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(cuerpo)).encode()),
                (b"retry-after", str(espera).encode()),
                (b"cache-control", b"no-store"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": cuerpo})


class BloqueoRechazos:
    """ASGI de la raíz: en las rutas con credencial, una dirección frenada recibe 429 antes de autenticar, con
    cualquier método salvo el preflight `OPTIONS` (un `GET /mcp` también llega a resolver la credencial)."""

    def __init__(self, app: ASGIApp, *, proteccion: ProteccionRechazos, rutas: Iterable[tuple[str, str]]) -> None:
        self.app = app
        self.proteccion = proteccion
        self.rutas = tuple((ruta.rstrip("/"), accion) for ruta, accion in rutas)

    def _accion(self, scope: Scope) -> str | None:
        ruta = scope.get("path", "").rstrip("/")
        for prefijo, accion in self.rutas:
            if ruta == prefijo:
                return accion
        return None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("method") != "OPTIONS":
            accion = self._accion(scope)
            if accion is not None:
                espera = self.proteccion.bloqueo(scope, accion=accion)
                if espera is not None:
                    await responder_bloqueo(send, espera)
                    return
        await self.app(scope, receive, send)


class LimitadorVentana:
    """Cupo fijo por clave y ventana (empieza con la primera petición), en memoria, LRU acotado y thread-safe."""

    def __init__(
        self, *, maximo: int, ventana_segundos: float = 60.0, max_claves: int = 10_000,
        reloj: Callable[[], float] = time.monotonic,
    ) -> None:
        if maximo < 1 or ventana_segundos <= 0 or max_claves < 1:
            raise ValueError("limites fuera de rango")
        self._maximo = maximo
        self._ventana = float(ventana_segundos)
        self._max_claves = max_claves
        self._reloj = reloj
        self._lock = threading.Lock()
        self._claves: OrderedDict[str, tuple[float, int]] = OrderedDict()

    def admitir(self, clave: str) -> int | None:
        """None si cabe (y lo cuenta); si no, los segundos (≥ 1) hasta que termine la ventana."""
        with self._lock:
            ahora = self._reloj()
            inicio, cuenta = self._claves.get(clave, (ahora, 0))
            if ahora - inicio >= self._ventana:
                inicio, cuenta = ahora, 0
            if cuenta >= self._maximo:
                self._claves.move_to_end(clave)
                return max(1, int(inicio + self._ventana - ahora + 0.999))
            self._claves[clave] = (inicio, cuenta + 1)
            self._claves.move_to_end(clave)
            while len(self._claves) > self._max_claves:
                self._claves.popitem(last=False)
            return None


class LimiteAnonimo:
    """ASGI de la raíz: tope por dirección para las escrituras anónimas de OAuth; 429 sin tocar la base."""

    def __init__(self, app: ASGIApp, *, limitador: LimitadorVentana, rutas: Iterable[tuple[str, str]]) -> None:
        self.app = app
        self.limitador = limitador
        self.rutas = tuple((ruta.rstrip("/"), metodo) for ruta, metodo in rutas)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            ruta, metodo = scope.get("path", "").rstrip("/"), scope.get("method")
            if any(ruta == r and metodo == m for r, m in self.rutas):
                espera = self.limitador.admitir(f"{ruta} {normalizar_ip(red_de_scope(scope).ip)}")  # cupo por ruta
                if espera is not None:
                    await responder_bloqueo(send, espera)
                    return
        await self.app(scope, receive, send)


__all__ = [
    "ACCION_AUTENTICACION",
    "ACCION_TOKEN",
    "CLAVE_AGREGADOS",
    "CODE_BLOQUEO",
    "BloqueoRechazos",
    "LimiteAnonimo",
    "LimitadorVentana",
    "LimitesRechazos",
    "ProteccionRechazos",
    "iniciar_volcado",
    "normalizar_ip",
    "responder_bloqueo",
]
