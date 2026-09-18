"""Cálculo local Astral y calendario, sin red."""

from __future__ import annotations

from datetime import date, datetime, timezone
from zoneinfo import ZoneInfo

from astral import Observer
from astral.sun import azimuth, elevation


def calcular_posicion_solar(latitud: float, longitud: float, instante: datetime) -> dict[str, float | str]:
    if not -90 <= latitud <= 90 or not -180 <= longitud <= 180 or instante.tzinfo is None:
        raise ValueError("ubicación o instante inválido")
    observador = Observer(latitude=latitud, longitude=longitud)
    elevacion_deg = float(elevation(observador, instante.astimezone(timezone.utc)))
    azimut_deg = float(azimuth(observador, instante.astimezone(timezone.utc))) % 360
    posicion = "dia" if elevacion_deg >= 0 else "crepusculo" if elevacion_deg >= -6 else "noche"
    return {"elevacion_solar_deg": round(elevacion_deg, 2), "azimut_solar_deg": round(azimut_deg, 2), "posicion_sol": posicion}


def instantes_local(instante: datetime, timezone_name: str) -> datetime:
    if instante.tzinfo is None:
        raise ValueError("instante debe ser timezone-aware")
    return instante.astimezone(ZoneInfo(timezone_name))


def hora_local(instante: datetime, timezone_name: str | None) -> str | None:
    return instantes_local(instante, timezone_name).strftime("%H:%M:%S") if timezone_name else None


def evaluar_calendario(instante: datetime, timezone_name: str | None, festivos: set[date] | None, *, anios_confiables: set[int] = {2026}) -> tuple[bool | None, bool | None]:
    if not timezone_name:
        return None, None
    local = instantes_local(instante, timezone_name)
    if local.year not in anios_confiables:
        return None, None
    festivo = local.date() in (festivos or set())
    return local.weekday() < 5 and not festivo, festivo


__all__ = ["calcular_posicion_solar", "hora_local", "evaluar_calendario", "instantes_local"]
