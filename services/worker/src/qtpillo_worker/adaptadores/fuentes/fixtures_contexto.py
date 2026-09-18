"""Fixtures de contexto geotemporal explícitas, nunca fallback de producción."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def cargar_fixture(path: str | Path) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def fixture_open_meteo(data: dict[str, Any] | None) -> dict[str, Any] | None:
    return {clave: data.get(clave) for clave in ("weather_code", "cloud_cover", "precipitation", "rain", "snowfall")} if isinstance(data, dict) else None


def fixture_overpass(data: dict[str, Any] | None) -> dict[str, Any] | None:
    return data if isinstance(data, dict) else None


def cargar_fixtures_desarrollo() -> dict[str, Any]:
    """Carga únicamente fixtures runtime-owned para ``QTPILLO_ENTORNO=desarrollo``."""
    raiz = Path(__file__).with_name("fixtures")
    return {
        "open_meteo": fixture_open_meteo(
            cargar_fixture(raiz / "open_meteo_valido.json")
        ),
        "osm_overpass": fixture_overpass(
            cargar_fixture(raiz / "overpass_valido.json")
        ),
    }
