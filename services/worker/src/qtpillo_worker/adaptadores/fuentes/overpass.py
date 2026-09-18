"""Cliente Overpass minimizado: vía nombrada y áreas administrativas."""

from __future__ import annotations

import math
import time
from datetime import datetime
from typing import Any, Callable

import httpx

from .geotemporal import CacheLRUTTL, LimitadorProveedor, clave_consulta, es_reintentable, procedencia, respuesta_http_segura, validar_destino

PERMITIDO = "https://overpass-api.de/api/interpreter"
TAGS = ("name", "highway", "cycleway", "cycleway:left", "cycleway:right", "busway", "sidewalk", "surface", "lit", "lanes", "oneway", "maxspeed")


def construir_consulta(latitud: float, longitud: float) -> str:
    return f"[out:json][timeout:2];(way(around:75,{latitud},{longitud})[highway];area(around:75,{latitud},{longitud})[boundary=administrative];);out tags center;"


def normalizar_overpass(data: Any, latitud: float, longitud: float) -> dict[str, Any] | None:
    elements = data.get("elements") if isinstance(data, dict) else None
    if not isinstance(elements, list): return None
    vias, admins = [], []
    for element in elements:
        if not isinstance(element, dict) or not isinstance(element.get("tags"), dict): continue
        tags = element["tags"]
        if tags.get("highway") and tags.get("name"):
            centro = element.get("center") or {}
            distancia = math.hypot(float(centro.get("lat", latitud)) - latitud, float(centro.get("lon", longitud)) - longitud)
            vias.append((distancia, str(tags["name"]), {clave: tags[clave] for clave in TAGS if clave in tags}))
        nivel = str(tags.get("admin_level", ""))
        if nivel in {"7", "8", "9", "10"} and tags.get("name"): admins.append((int(nivel), str(tags["name"])))
    if not vias and not admins: return None
    vias.sort(key=lambda item: (item[0], item[1])); admins.sort(key=lambda item: (item[0], item[1]))
    via = vias[0][2] if vias else {}
    barrio = next((name for nivel, name in admins if nivel in {9, 10}), None)
    comuna = next((name for nivel, name in admins if nivel in {7, 8}), None)
    return {"direccion_aproximada": str(via.get("name", ""))[:120] or None, "barrio": barrio[:100] if barrio else None, "comuna": comuna[:100] if comuna else None, "osm_tags": via or None}


class OverpassClient:
    def __init__(self, url: str = PERMITIDO, *, entorno: str = "produccion", transport: httpx.BaseTransport | None = None, clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep, now: Callable[[], datetime] | None = None):
        self.entorno = entorno; self.url = (validar_destino(url, (PERMITIDO,), produccion=True)
                                            if entorno == "produccion" else url.rstrip("/"))
        self._transport, self._clock, self._sleep = transport, clock, sleep
        from .geotemporal import ahora_utc
        self._now = now or ahora_utc
        self.cache = CacheLRUTTL(512, 900, clock); self.limitador = LimitadorProveedor(1, 1.0, clock, sleep)

    def consultar(self, latitud: float, longitud: float, instante: datetime) -> tuple[dict[str, Any] | None, dict[str, Any]]:
        if self.entorno == "desarrollo": return None, procedencia("osm_overpass", "overpass", "no_disponible", "respuesta_vacia", objetivo=instante)
        key = clave_consulta("overpass", latitud, longitud); cached = self.cache.get(key)
        if cached is not None:
            valor, edad = cached; return valor, procedencia("osm_overpass", "overpass", "real", "cache", objetivo=instante, consultado=self._now(), intentos=0, cache_usada=True, cache_edad_s=edad)
        latencias: list[float] = []
        for intento in range(1, 3):
            inicio = self._clock()
            try:
                with self.limitador, httpx.Client(transport=self._transport, follow_redirects=False, timeout=3.0) as client:
                    with client.stream("POST", self.url, content=construir_consulta(latitud, longitud), headers={"User-Agent": "QTPillo-PixelGuard/0.0.0 (+https://github.com/EZK3R3/QTPillo)", "Content-Type": "text/plain"}) as response:
                        status = response.status_code
                        if status != 200:
                            reintenta = es_reintentable(status=status)
                            latencias.append((self._clock() - inicio) * 1000)
                            if reintenta and intento == 1:
                                self._sleep(.25)
                                continue
                            return None, procedencia("osm_overpass", "overpass", "no_disponible", "http_transitorio" if reintenta else "http_invalido", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
                        data = respuesta_http_segura(response, 1_048_576)
                latencias.append((self._clock() - inicio) * 1000)
                dato = normalizar_overpass(data, latitud, longitud)
                if dato is None: return None, procedencia("osm_overpass", "overpass", "no_disponible", "respuesta_vacia", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
                self.cache.set(key, dato); return dato, procedencia("osm_overpass", "overpass", "real", "ok", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
            except ValueError:
                latencias.append((self._clock() - inicio) * 1000)
                return None, procedencia("osm_overpass", "overpass", "no_disponible", "salida_invalida", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
            except Exception as exc:  # noqa: BLE001
                latencias.append((self._clock() - inicio) * 1000); reintenta = es_reintentable(exc)
                if reintenta and intento == 1: self._sleep(.25); continue
                return None, procedencia("osm_overpass", "overpass", "no_disponible", "timeout" if isinstance(exc, (httpx.TimeoutException, TimeoutError)) else "conectividad", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
        return None, procedencia("osm_overpass", "overpass", "no_disponible", "conectividad", objetivo=instante, intentos=2, latencias_ms=latencias)


__all__ = ["OverpassClient", "normalizar_overpass", "construir_consulta", "PERMITIDO"]
