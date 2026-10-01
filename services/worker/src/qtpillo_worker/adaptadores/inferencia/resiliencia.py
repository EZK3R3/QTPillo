"""Resiliencia de los proveedores remotos: espera entre reintentos y circuito por host.

Constantes técnicas (no de scoring; no viven en el perfil):

- ``ESPERA_BASE_S`` / ``ESPERA_TOPE_S``: backoff exponencial con jitter completo
  (``uniforme(0, min(tope, base·2^(n-1)))``) entre reintentos de un mismo pedido.
- ``RETRY_AFTER_TOPE_S``: un ``Retry-After`` del proveedor se respeta hasta este
  tope; más allá, el pedido falla como transitorio y lo reintenta la cola.
- ``CIRCUITO_FALLOS`` / ``CIRCUITO_ENFRIAMIENTO_S``: tras N fallos transitorios
  consecutivos contra el mismo host, el circuito se abre y los pedidos fallan sin
  red; pasado el enfriamiento deja pasar uno de prueba (semiabierto) y se cierra
  si responde. Cualquier respuesta HTTP que no sea transitoria (incluido un 4xx o un
  cuerpo excedido) cuenta como éxito del transporte: el proveedor respondió.

Toda espera se acota al presupuesto restante de la corrida (``presupuesto``): un
reintento nunca empuja la corrida más allá de ``WORKER_MAX_RUN_SECONDS``.
"""

from __future__ import annotations

import email.utils
import random
import threading
import time
from typing import Any, Callable, Mapping
from urllib.parse import urlsplit

from ...presupuesto import acotar_s, restante_s

ESPERA_BASE_S = 0.5
ESPERA_TOPE_S = 8.0
RETRY_AFTER_TOPE_S = 30.0
CIRCUITO_FALLOS = 5
CIRCUITO_ENFRIAMIENTO_S = 60.0


def retry_after_s(cabeceras: Mapping[str, str] | None, *, ahora: Callable[[], float] = time.time) -> float | None:
    """Segundos de ``Retry-After`` (entero o fecha HTTP); ``None`` si no hay o no se entiende."""
    if not cabeceras:
        return None
    try:
        crudo = cabeceras.get("retry-after") or cabeceras.get("Retry-After")
    except Exception:  # noqa: BLE001 - cabeceras con forma inesperada
        return None
    if not isinstance(crudo, str) or not crudo.strip():
        return None
    valor = crudo.strip()
    if valor.isdigit():
        return float(valor)
    try:
        fecha = email.utils.parsedate_to_datetime(valor)
    except (TypeError, ValueError):
        return None
    if fecha is None:
        return None
    return max(0.0, fecha.timestamp() - ahora())


def espera_reintento(
    numero: int,
    *,
    retry_after: float | None = None,
    aleatorio: Callable[[], float] = random.random,
) -> float | None:
    """Segundos a esperar antes del reintento ``numero`` (1 = primer reintento).

    ``None`` si el proveedor pide esperar más que ``RETRY_AFTER_TOPE_S`` o si la
    espera no cabe en el presupuesto de la corrida: no se reintenta.
    """
    if retry_after is not None:
        if retry_after > RETRY_AFTER_TOPE_S:
            return None
        espera = float(retry_after)
    else:
        tope = min(ESPERA_TOPE_S, ESPERA_BASE_S * (2 ** max(0, numero - 1)))
        espera = aleatorio() * tope
    restante = restante_s()
    if restante is not None and espera >= restante:
        return None
    return espera


class Circuito:
    """Circuito simple: cerrado → abierto (N fallos) → semiabierto (enfriamiento)."""

    def __init__(self, *, fallos: int = CIRCUITO_FALLOS,
                 enfriamiento_s: float = CIRCUITO_ENFRIAMIENTO_S,
                 reloj: Callable[[], float] = time.monotonic) -> None:
        self._umbral = int(fallos)
        self._enfriamiento_s = float(enfriamiento_s)
        self._reloj = reloj
        self._lock = threading.Lock()
        self._fallos = 0
        self._abierto_en: float | None = None
        self._prueba_en_curso = False
        self._prueba_desde = 0.0

    @property
    def estado(self) -> str:
        with self._lock:
            if self._abierto_en is None:
                return "cerrado"
            if self._reloj() - self._abierto_en >= self._enfriamiento_s:
                return "semiabierto"
            return "abierto"

    def permitir(self) -> bool:
        with self._lock:
            if self._abierto_en is None:
                return True
            ahora = self._reloj()
            if ahora - self._abierto_en < self._enfriamiento_s:
                return False
            # Una prueba que nadie cerró (un camino que no llamó `exito`/`fallo`/
            # `liberar`) no bloquea para siempre: tras otro enfriamiento hay otra.
            if self._prueba_en_curso and ahora - self._prueba_desde < self._enfriamiento_s:
                return False
            self._prueba_en_curso = True
            self._prueba_desde = ahora
            return True

    def liberar(self) -> None:
        """Cierra la prueba sin juzgar al proveedor (el pedido no llegó a la red)."""
        with self._lock:
            self._prueba_en_curso = False

    def exito(self) -> None:
        with self._lock:
            self._fallos = 0
            self._abierto_en = None
            self._prueba_en_curso = False

    def fallo(self) -> None:
        with self._lock:
            self._fallos += 1
            if self._prueba_en_curso or self._fallos >= self._umbral:
                self._abierto_en = self._reloj()
            self._prueba_en_curso = False


_CIRCUITOS: dict[str, Circuito] = {}
_CIRCUITOS_LOCK = threading.Lock()


def circuito_para(url: str) -> Circuito:
    """Circuito compartido por proceso para el host de ``url``."""
    try:
        host = (urlsplit(str(url)).hostname or "").lower()
    except ValueError:
        host = ""
    with _CIRCUITOS_LOCK:
        circuito = _CIRCUITOS.get(host)
        if circuito is None:
            circuito = _CIRCUITOS[host] = Circuito()
        return circuito


def circuito_del_adaptador(url: str, transporte: Any) -> Circuito:
    """El circuito global representa la red real; un transporte inyectado
    (arneses, dobles) tiene el suyo propio y no contamina al de producción."""
    return circuito_para(url) if transporte is None else Circuito()


def timeout_acotado_s(timeout_s: float) -> float:
    """Timeout de una llamada acotado al presupuesto restante de la corrida."""
    return acotar_s(timeout_s)


__all__ = [
    "CIRCUITO_ENFRIAMIENTO_S",
    "CIRCUITO_FALLOS",
    "Circuito",
    "ESPERA_BASE_S",
    "ESPERA_TOPE_S",
    "RETRY_AFTER_TOPE_S",
    "circuito_del_adaptador",
    "circuito_para",
    "espera_reintento",
    "retry_after_s",
    "timeout_acotado_s",
]
