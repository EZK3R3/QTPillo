"""Cliente histórico Open-Meteo con allowlist, retry y caché."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any, Callable

import httpx

from .geotemporal import CacheLRUTTL, LimitadorProveedor, clave_consulta, es_reintentable, procedencia, respuesta_http_segura, validar_destino

PERMITIDO = "https://archive-api.open-meteo.com/v1/archive"
CLIMA = ("weather_code", "cloud_cover", "precipitation", "rain", "snowfall")


class OpenMeteoClient:
    def __init__(self, base_url: str = PERMITIDO, *, entorno: str = "produccion", transport: httpx.BaseTransport | None = None, clock: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep, now: Callable[[], datetime] | None = None):
        self.entorno = entorno
        self.base_url = (validar_destino(base_url, (PERMITIDO,), produccion=True)
                         if entorno == "produccion" else base_url.rstrip("/"))
        self._transport, self._clock, self._sleep = transport, clock, sleep
        self._now = now or (lambda: datetime.now(timezone.utc))
        self.cache = CacheLRUTTL(512, 86400, clock)
        self.limitador = LimitadorProveedor(2, .5, clock, sleep)

    def consultar(self, latitud: float, longitud: float, instante: datetime) -> tuple[dict[str, Any] | None, dict[str, Any]]:
        if self.entorno == "desarrollo":
            return None, procedencia("open_meteo", "open-meteo", "no_disponible", "respuesta_vacia", objetivo=instante)
        key = clave_consulta("open_meteo", latitud, longitud, instante.astimezone(timezone.utc).strftime("%Y-%m-%dT%H"))
        cached = self.cache.get(key)
        if cached is not None:
            valor, edad = cached
            return valor, procedencia("open_meteo", "open-meteo", "real", "cache", objetivo=instante, consultado=self._now(), dato=instante, cache_usada=True, cache_edad_s=edad)
        params = {"latitude": latitud, "longitude": longitud, "start_date": instante.date().isoformat(), "end_date": instante.date().isoformat(), "hourly": ",".join(CLIMA), "timezone": "UTC"}
        latencias: list[float] = []
        for intento in range(1, 3):
            inicio = self._clock()
            try:
                with self.limitador, httpx.Client(transport=self._transport, follow_redirects=False, timeout=2.0) as client:
                    with client.stream("GET", self.base_url, params=params, headers={"User-Agent": "QTPillo-PixelGuard/0.0.0 (+https://github.com/EZK3R3/QTPillo)"}) as response:
                        status = response.status_code
                        if status != 200:
                            reintenta = es_reintentable(status=status)
                            latencias.append((self._clock() - inicio) * 1000)
                            if reintenta and intento == 1:
                                self._sleep(.25)
                                continue
                            return None, procedencia("open_meteo", "open-meteo", "no_disponible", "http_transitorio" if reintenta else "http_invalido", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
                        data = respuesta_http_segura(response, 1_048_576)
                latencias.append((self._clock() - inicio) * 1000)
                hourly = data.get("hourly") if isinstance(data, dict) else None
                if not isinstance(hourly, dict) or not isinstance(hourly.get("time"), list):
                    return None, procedencia("open_meteo", "open-meteo", "no_disponible", "respuesta_vacia", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
                objetivo = instante.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:%M")
                try: indice = hourly["time"].index(objetivo)
                except ValueError: return None, procedencia("open_meteo", "open-meteo", "no_disponible", "fecha_no_soportada", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
                clima = {}
                for clave in CLIMA:
                    valores = hourly.get(clave)
                    if not isinstance(valores, list) or indice >= len(valores):
                        return None, procedencia("open_meteo", "open-meteo", "no_disponible", "salida_invalida", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
                    clima[clave] = valores[indice]
                if all(valor is None for valor in clima.values()):
                    return None, procedencia("open_meteo", "open-meteo", "no_disponible", "respuesta_vacia", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
                self.cache.set(key, clima)
                return clima, procedencia("open_meteo", "open-meteo", "real", "ok", objetivo=instante, consultado=self._now(), dato=instante, intentos=intento, latencias_ms=latencias)
            except ValueError:
                latencias.append((self._clock() - inicio) * 1000)
                return None, procedencia("open_meteo", "open-meteo", "no_disponible", "salida_invalida", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
            except Exception as exc:  # noqa: BLE001
                latencias.append((self._clock() - inicio) * 1000)
                reintenta = es_reintentable(exc)
                if reintenta and intento == 1: self._sleep(.25); continue
                return None, procedencia("open_meteo", "open-meteo", "no_disponible", "timeout" if isinstance(exc, (httpx.TimeoutException, TimeoutError)) else "conectividad", objetivo=instante, consultado=self._now(), intentos=intento, latencias_ms=latencias)
        return None, procedencia("open_meteo", "open-meteo", "no_disponible", "conectividad", objetivo=instante, intentos=2, latencias_ms=latencias)


__all__ = ["OpenMeteoClient", "PERMITIDO"]
