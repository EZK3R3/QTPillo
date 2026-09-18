"""Primitivas compartidas para HTTP seguro, caché y procedencia geotemporal."""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable
from urllib.parse import urlsplit

import httpx

CAUSAS = frozenset({"ok", "precondicion_ubicacion", "precondicion_instante", "ciudad_no_disponible", "fuera_cobertura", "respuesta_vacia", "fecha_no_soportada", "ubicacion_no_soportada", "timeout", "conectividad", "http_transitorio", "http_invalido", "salida_invalida", "presupuesto_agotado", "cache"})


def ahora_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(valor: datetime | None) -> str | None:
    return valor.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") if valor else None


def validar_destino(url: str, permitidos: tuple[str, ...], *, produccion: bool) -> str:
    partes = urlsplit(url)
    if not partes.scheme or not partes.netloc or partes.username or partes.query or partes.fragment:
        raise ValueError("destino externo inválido")
    if produccion and partes.scheme != "https":
        raise ValueError("destino externo debe usar HTTPS")
    if url.rstrip("/") not in tuple(item.rstrip("/") for item in permitidos):
        raise ValueError("destino externo fuera de allowlist")
    return url.rstrip("/")


@dataclass(frozen=True)
class CacheEntry:
    valor: Any
    creado_en: float


class CacheLRUTTL:
    def __init__(self, max_entries: int = 512, ttl_s: float = 900, clock: Callable[[], float] = time.monotonic):
        self.max_entries, self.ttl_s, self._clock = max_entries, ttl_s, clock
        self._items: OrderedDict[str, CacheEntry] = OrderedDict()
        self._lock = threading.RLock()

    def get(self, key: str) -> tuple[Any, float] | None:
        with self._lock:
            entry = self._items.get(key)
            if entry is None:
                return None
            edad = self._clock() - entry.creado_en
            if edad < 0 or edad >= self.ttl_s:
                self._items.pop(key, None)
                return None
            self._items.move_to_end(key)
            return entry.valor, edad

    def set(self, key: str, valor: Any) -> None:
        with self._lock:
            self._items[key] = CacheEntry(valor, self._clock())
            self._items.move_to_end(key)
            while len(self._items) > self.max_entries:
                self._items.popitem(last=False)


class LimitadorProveedor:
    def __init__(self, concurrencia: int, intervalo_s: float, clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep):
        self._semaforo = threading.BoundedSemaphore(concurrencia)
        self._intervalo, self._clock, self._sleep = intervalo_s, clock, sleep
        self._lock, self._ultimo = threading.Lock(), float("-inf")

    def __enter__(self):
        self._semaforo.acquire()
        with self._lock:
            espera = self._intervalo - (self._clock() - self._ultimo)
            if espera > 0:
                self._sleep(espera)
            self._ultimo = self._clock()
        return self

    def __exit__(self, *_args):
        self._semaforo.release()


def clave_consulta(proveedor: str, *partes: Any) -> str:
    return hashlib.sha256("|".join([proveedor, *(str(p) for p in partes)]).encode()).hexdigest()


def respuesta_http_segura(response: httpx.Response, max_bytes: int) -> Any:
    """Consume a response progressively and parse only after the cap passes.

    ``response.content`` buffers the entire body before callers can enforce a
    limit.  The geotemporal boundary must stop at ``max_bytes + 1`` so an oversized
    provider response cannot become a memory allocation or a logged payload.
    """
    cuerpo = bytearray()
    try:
        for chunk in response.iter_bytes():
            if not chunk:
                continue
            restante = max_bytes + 1 - len(cuerpo)
            cuerpo.extend(chunk[:restante])
            if len(cuerpo) > max_bytes:
                raise ValueError("respuesta_excede_limite")
    finally:
        response.close()
    if not cuerpo:
        return None
    try:
        return json.loads(bytes(cuerpo))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError("respuesta_json_invalido") from exc


def es_reintentable(exc: BaseException | None = None, status: int | None = None) -> bool:
    if status is not None:
        return status in {408, 429} or status >= 500
    return isinstance(exc, (httpx.TimeoutException, httpx.NetworkError, httpx.TransportError, TimeoutError, ConnectionError))


def procedencia(nombre: str, proveedor: str, estado: str, causa: str, *, objetivo: datetime | None = None, consultado: datetime | None = None, dato: datetime | None = None, intentos: int = 0, latencias_ms: list[float] | None = None, cache_usada: bool = False, cache_edad_s: float | None = None) -> dict[str, Any]:
    if estado not in {"real", "simulada", "no_disponible", "no_aplicable"} or causa not in CAUSAS:
        raise ValueError("procedencia inválida")
    desfase = None if consultado is None or objetivo is None else round((consultado - objetivo).total_seconds(), 3)
    return {"nombre": nombre, "proveedor": proveedor, "estado": estado, "causa": causa, "instante_objetivo": iso(objetivo), "consultado_en": iso(consultado), "dato_fuente_en": iso(dato), "desfase_s": desfase, "intentos": intentos, "latencias_ms": [round(float(v), 2) for v in (latencias_ms or [])][:2], "cache_usada": cache_usada, "cache_edad_s": None if cache_edad_s is None else round(cache_edad_s, 3)}


__all__ = ["CacheLRUTTL", "LimitadorProveedor", "clave_consulta", "validar_destino", "respuesta_http_segura", "es_reintentable", "procedencia", "ahora_utc", "iso"]
