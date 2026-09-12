"""Señales puras: reciben hechos serializables y no acceden a recursos externos."""

from .integridad import (
    FORMATOS_VALIDOS,
    MAX_BYTES,
    MAX_DIMENSION,
    evaluar_integridad,
    mediciones_compatibles_con_perfil,
    origen_de_mediciones,
)

__all__ = [
    "FORMATOS_VALIDOS", "MAX_BYTES", "MAX_DIMENSION", "evaluar_integridad",
    "mediciones_compatibles_con_perfil", "origen_de_mediciones",
]
