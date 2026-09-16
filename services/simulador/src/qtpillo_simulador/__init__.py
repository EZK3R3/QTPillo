"""Simulador de corridas de QTPillo (`services/simulador`).

Ejecuta corridas sintéticas sobre PixelGuard puro (`qtpillo_pixelguard`) como el rol
`qtpillo_simulador`, únicamente por las funciones `*_simulado` de la cola, y registra
evaluaciones `simulado`. Nunca importa `qtpillo_worker`, nunca toma corridas reales y
nunca usa `service_role` en SQL (DA-27, DA-28, DA-35).
"""

from __future__ import annotations

VERSION = "0.1.0"
NOMBRE_HERRAMIENTA = "qtpillo-simulador"
PIPELINE_VERSION = "simulador-v1"
ROL_ESPERADO = "qtpillo_simulador"

__all__ = ["VERSION", "NOMBRE_HERRAMIENTA", "PIPELINE_VERSION", "ROL_ESPERADO"]
