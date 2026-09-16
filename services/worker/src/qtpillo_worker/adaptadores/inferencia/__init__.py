"""Clientes de modelos y fábrica fail-closed de productores PixelGuard."""

from .productores import (
    ProductorNoDisponible,
    construir_productores_por_etapa,
)

__all__ = ["ProductorNoDisponible", "construir_productores_por_etapa"]
