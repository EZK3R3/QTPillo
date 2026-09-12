"""Fuentes y adaptadores locales inyectables del worker."""

from .integridad import (
    AccesoTransitorio,
    OriginalInvalido,
    inspeccionar_evidencias,
    inspeccionar_original,
)

__all__ = ["AccesoTransitorio", "OriginalInvalido", "inspeccionar_evidencias", "inspeccionar_original"]
