"""Callable productivo que conserva PixelGuard como frontera pura."""

from __future__ import annotations

from typing import Any, Callable

from qtpillo_pixelguard.pipeline import componer_corrida


def ejecutar_pixelguard(
    originales: list[bytes],
    vecinos: list[dict[str, Any]],
    perfil: Any,
    mediciones: dict[str, list[dict[str, Any]]] | None = None,
    origen_dato: str = "simulado",
    *,
    ejecutores: dict[str, Callable[[], dict[str, Any]]] | None = None,
) -> dict[str, Any]:
    """Ejecuta el pipeline con entradas ya inspeccionadas.

    El adaptador no decide umbrales, pesos ni etapas: todo proviene de `perfil`.
    `originales` y `vecinos` son parte del contrato de composición y se mantienen
    explícitos para que las fuentes no se oculten en estado global.
    """
    del originales, vecinos
    if not mediciones:
        raise ValueError("mediciones PixelGuard ausentes")
    return componer_corrida(
        perfil, mediciones, ejecutores or {}, origen_dato=origen_dato
    )


llamar_pixelguard = ejecutar_pixelguard
