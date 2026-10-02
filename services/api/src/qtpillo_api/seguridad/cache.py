"""Caché corta en memoria del proceso para respuestas públicas sin datos personales (la verificación por número).

`CacheCorta` guarda como mucho `maximo` entradas durante `ttl_segundos` (LRU: al llenarse sale la menos usada) y
olvida las vencidas en `podar()`, que el proceso de la API llama cada minuto. Solo se guardan resultados ya validados
contra su contrato público (`verificacion_expediente.v1`, sin placa, autor ni ubicación); nunca errores. El reloj es
inyectable (monotónico) y un `Lock` protege el estado: las rutas síncronas corren en el threadpool.
"""

from __future__ import annotations

import threading
import time
from collections import OrderedDict
from collections.abc import Callable
from typing import Generic, TypeVar

V = TypeVar("V")


class CacheCorta(Generic[V]):
    def __init__(self, *, ttl_segundos: float = 30.0, maximo: int = 1000, reloj: Callable[[], float] = time.monotonic) -> None:
        self._ttl = ttl_segundos
        self._maximo = maximo
        self._reloj = reloj
        self._lock = threading.Lock()
        self._entradas: OrderedDict[str, tuple[V, float]] = OrderedDict()

    def obtener(self, clave: str) -> V | None:
        with self._lock:
            entrada = self._entradas.get(clave)
            if entrada is None:
                return None
            if entrada[1] <= self._reloj():
                del self._entradas[clave]
                return None
            self._entradas.move_to_end(clave)
            return entrada[0]

    def guardar(self, clave: str, valor: V) -> None:
        if self._ttl <= 0 or self._maximo <= 0:
            return
        with self._lock:
            self._entradas[clave] = (valor, self._reloj() + self._ttl)
            self._entradas.move_to_end(clave)
            while len(self._entradas) > self._maximo:
                self._entradas.popitem(last=False)

    def podar(self) -> None:
        with self._lock:
            ahora = self._reloj()
            for clave in [c for c, (_, vence) in self._entradas.items() if vence <= ahora]:
                del self._entradas[clave]

    def __len__(self) -> int:
        with self._lock:
            return len(self._entradas)


__all__ = ["CacheCorta"]
