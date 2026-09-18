"""Fuentes y adaptadores locales inyectables del worker."""

from .integridad import (
    AccesoTransitorio,
    OriginalInvalido,
    inspeccionar_evidencias,
    inspeccionar_original,
)

from .geotemporal import CacheLRUTTL, LimitadorProveedor, procedencia
from .open_meteo import OpenMeteoClient
from .overpass import OverpassClient
from .fixtures_contexto import cargar_fixtures_desarrollo

__all__ = ["AccesoTransitorio", "OriginalInvalido", "inspeccionar_evidencias", "inspeccionar_original", "CacheLRUTTL", "LimitadorProveedor", "procedencia", "OpenMeteoClient", "OverpassClient", "cargar_fixtures_desarrollo"]
