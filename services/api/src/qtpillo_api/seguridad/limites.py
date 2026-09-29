"""Límites del asistente en memoria del proceso (AS-R15, DD-04, DD-09): por identidad, concurrencia y presupuestos.

| eje | defecto | al superarse |
|---|---|---|
| mensajes por identidad en una ventana deslizante | 20 en 10 min | 429 `limite_asistente` + `Retry-After` |
| mensajes de todo el proceso por minuto | 60 | 429 `limite_asistente` + `Retry-After` |
| transmisiones simultáneas | 6 | 503 `asistente_ocupado` + `Retry-After` |
| respuestas con IA por día (hora de Bogotá) | 1500 | la guía sin IA hasta la medianoche de Bogotá |

La identidad es `sub:<uuid>` para el personal con JWT verificado o `ip:<dirección>` para el resto. La dirección es la
última entrada de `X-Forwarded-For` (la que agrega Traefik, único proxy delante de la API) o, sin cabecera, el par TCP;
nunca la primera, que el cliente puede inventar. Una IPv6 cuenta por su /64 (un hogar o un teléfono suelen tener un /64
entero y rotar dentro de él); una IPv4 mapeada en IPv6 cuenta como la IPv4.

Cada cupo de transmisión es un arrendamiento que se libera al terminar (en el `finally` del stream) y vence solo a los
`arrendamiento_segundos` si una desconexión dejó el stream sin cerrar. El cupo diario protege el costo y la clave del
gateway, que comparte el worker: al agotarse, el asistente sigue respondiendo con la guía sin IA.

Poda: las identidades sin mensajes dentro de la ventana se olvidan en cada mensaje (como mucho una vez por minuto) y en
`podar()`, que `iniciar_poda` llama cada minuto en el proceso de la API; ninguna IP ni `sub` queda en memoria más de
la ventana y un minuto. El reloj es inyectable (monotónico) y un `Lock` protege el estado: las rutas síncronas corren en
el threadpool.
"""

from __future__ import annotations

import ipaddress
import math
import threading
import time
from collections import deque
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import date, datetime
from itertools import count
from typing import Protocol

from starlette.requests import Request

from qtpillo_dominio.asistente.instrucciones import BOGOTA

from qtpillo_api.rutas.errores import DETALLES_FIJOS, ProblemaHttp

ARRENDAMIENTO_SEGUNDOS = 60.0
VENTANA_GLOBAL_SEGUNDOS = 60.0
PERIODO_PODA_SEGUNDOS = 60.0
MAX_IDENTIDADES = 10_000
LONGITUD_IP = 64
PREFIJO_IPV6 = 64


def normalizar_ip(valor: str) -> str:
    """IPv4 tal cual; IPv6 como su red /64 (IPv4 mapeada → IPv4); sin corchetes, zona ni puerto; otra cosa, recortada."""
    texto = valor.strip()
    if texto.startswith("[") and "]" in texto:
        texto = texto[1 : texto.index("]")]
    elif texto.count(":") == 1:
        texto = texto.split(":", 1)[0]
    texto = texto.split("%", 1)[0]
    try:
        ip = ipaddress.ip_address(texto)
    except ValueError:
        return valor.strip()[:LONGITUD_IP]
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped is not None:
            return str(ip.ipv4_mapped)
        return str(ipaddress.IPv6Network((ip, PREFIJO_IPV6), strict=False))
    return str(ip)


def ip_de(request: Request) -> str:
    """Identidad de red: última entrada de `X-Forwarded-For` o el par TCP, normalizada con `normalizar_ip`."""
    reenviada = request.headers.get("x-forwarded-for")
    if reenviada:
        ultima = reenviada.split(",")[-1].strip()
        if ultima:
            return normalizar_ip(ultima)
    return normalizar_ip(request.client.host if request.client is not None else "desconocida")


@dataclass
class Cupo:
    """Arrendamiento de una transmisión; `liberar` es idempotente."""

    _limitador: LimitadorAsistente = field(repr=False)
    numero: int

    def liberar(self) -> None:
        self._limitador._liberar(self.numero)


class LimitadorAsistente:
    def __init__(
        self,
        *,
        mensajes_por_ventana: int = 20,
        ventana_segundos: float = 600.0,
        concurrencia: int = 6,
        global_por_minuto: int = 60,
        diario: int = 1500,
        arrendamiento_segundos: float = ARRENDAMIENTO_SEGUNDOS,
        reloj: Callable[[], float] = time.monotonic,
        reloj_pared: Callable[[], float] = time.time,
    ) -> None:
        self._maximo = mensajes_por_ventana
        self._ventana = ventana_segundos
        self._concurrencia = concurrencia
        self._global = global_por_minuto
        self._diario = diario
        self._arrendamiento = arrendamiento_segundos
        self._reloj = reloj
        self._reloj_pared = reloj_pared
        self._lock = threading.Lock()
        self._por_identidad: dict[str, deque[float]] = {}
        self._recientes: deque[float] = deque()
        self._cupos: dict[int, float] = {}
        self._numeros = count(1)
        self._ultima_poda = reloj()
        self._dia: date | None = None
        self._usados_hoy = 0

    @staticmethod
    def _limite(espera: float) -> ProblemaHttp:
        return ProblemaHttp(429, "limite_asistente", detail=DETALLES_FIJOS["limite_asistente"],
                            cabeceras={"Retry-After": str(max(1, math.ceil(espera)))})

    def admitir(self, identidad: str) -> None:
        """Cuenta un mensaje de `identidad` o lanza 429 con los segundos que faltan para que haya espacio."""
        with self._lock:
            ahora = self._reloj()
            if ahora - self._ultima_poda >= PERIODO_PODA_SEGUNDOS:
                self._podar(ahora)
            while self._recientes and self._recientes[0] <= ahora - VENTANA_GLOBAL_SEGUNDOS:
                self._recientes.popleft()
            marcas = self._por_identidad.get(identidad)
            if marcas is None:
                if len(self._por_identidad) >= MAX_IDENTIDADES:
                    self._podar(ahora)
                marcas = self._por_identidad.setdefault(identidad, deque())
            while marcas and marcas[0] <= ahora - self._ventana:
                marcas.popleft()
            if len(marcas) >= self._maximo:
                raise self._limite(marcas[0] + self._ventana - ahora)
            if len(self._recientes) >= self._global:
                raise self._limite(self._recientes[0] + VENTANA_GLOBAL_SEGUNDOS - ahora)
            marcas.append(ahora)
            self._recientes.append(ahora)

    def tomar_cupo(self) -> Cupo:
        """Arrendamiento de una transmisión o 503 `asistente_ocupado` si ya hay `concurrencia` vigentes."""
        with self._lock:
            ahora = self._reloj()
            for numero, vence in list(self._cupos.items()):
                if vence <= ahora:
                    del self._cupos[numero]
            if len(self._cupos) >= self._concurrencia:
                raise ProblemaHttp(503, "asistente_ocupado", detail=DETALLES_FIJOS["asistente_ocupado"],
                                   cabeceras={"Retry-After": "5"})
            numero = next(self._numeros)
            self._cupos[numero] = ahora + self._arrendamiento
            return Cupo(self, numero)

    def consumir_diario(self) -> bool:
        """Cuenta una respuesta con IA del día de Bogotá; `False` si el cupo diario ya se agotó (sin contarla)."""
        with self._lock:
            hoy = datetime.fromtimestamp(self._reloj_pared(), BOGOTA).date()
            if hoy != self._dia:
                self._dia, self._usados_hoy = hoy, 0
            if self._usados_hoy >= self._diario:
                return False
            self._usados_hoy += 1
            return True

    def _liberar(self, numero: int) -> None:
        with self._lock:
            self._cupos.pop(numero, None)

    def _podar(self, ahora: float) -> None:
        for identidad in [i for i, marcas in self._por_identidad.items() if not marcas or marcas[-1] <= ahora - self._ventana]:
            del self._por_identidad[identidad]
        self._ultima_poda = ahora

    def podar(self) -> None:
        """Olvida las identidades sin mensajes dentro de la ventana."""
        with self._lock:
            self._podar(self._reloj())

    @property
    def identidades(self) -> int:
        with self._lock:
            return len(self._por_identidad)

    @property
    def en_curso(self) -> int:
        with self._lock:
            ahora = self._reloj()
            return sum(1 for vence in self._cupos.values() if vence > ahora)


class Podable(Protocol):
    def podar(self) -> None: ...


def iniciar_poda(objetos: Iterable[Podable], *, periodo: float = PERIODO_PODA_SEGUNDOS) -> threading.Event:
    """Hilo que llama `podar()` de cada objeto cada `periodo` segundos; el `Event` devuelto lo detiene."""
    detener = threading.Event()
    lista = list(objetos)

    def podar_siempre() -> None:
        while not detener.wait(periodo):
            for objeto in lista:
                try:
                    objeto.podar()
                except Exception:  # noqa: BLE001 — la poda nunca tumba el proceso
                    continue

    threading.Thread(target=podar_siempre, name="asistente-poda", daemon=True).start()
    return detener


__all__ = [
    "ARRENDAMIENTO_SEGUNDOS",
    "PERIODO_PODA_SEGUNDOS",
    "PREFIJO_IPV6",
    "Cupo",
    "LimitadorAsistente",
    "Podable",
    "iniciar_poda",
    "ip_de",
    "normalizar_ip",
]
