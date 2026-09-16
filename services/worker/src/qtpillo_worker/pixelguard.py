"""Callable productivo que conserva PixelGuard como frontera pura."""

from __future__ import annotations

from typing import Any, Callable, Optional

from qtpillo_pixelguard.pipeline import componer_corrida


def _construir_contextos_por_evidencia(
    evidencias_ids: list[str],
    originales: list[bytes],
    metadatos: Optional[list[dict[str, Any]]],
    vecinos_any: Any,
) -> dict[str, dict[str, Any]]:
    """Construye `contextos_por_evidencia` con insumos por evidencia.

    Cada evidencia recibe su propio dict con `original`, `metadatos`,
    `vecinos` (compartidos) y `resultados_previos` (vacío por defecto).
    Los `vecinos` se comparten: la lista recuperada por `buscar_vecinos` se
    entrega idéntica a cada evidencia (la materialización por evidencia es
    responsabilidad del productor si la necesita).
    """
    metadatos = metadatos or []
    contextos: dict[str, dict[str, Any]] = {}
    for i, eid in enumerate(evidencias_ids):
        originales_i = originales[i] if i < len(originales) else b""
        metadatos_i = metadatos[i] if i < len(metadatos) else None
        contextos[eid] = {
            "original": originales_i,
            "metadatos": metadatos_i,
            "vecinos": vecinos_any,
            "resultados_previos": {},
        }
    return contextos


def ejecutar_pixelguard(
    originales: list[bytes],
    vecinos: list[dict[str, Any]],
    perfil: Any,
    mediciones: dict[str, list[dict[str, Any]]] | None = None,
    origen_dato: str = "simulado",
    *,
    ejecutores: dict[str, Callable[[], dict[str, Any]]] | None = None,
    productores: dict[str, list[Any]] | None = None,
    contextos_por_evidencia: dict[str, dict[str, Any]] | None = None,
    intento: int = 1,
    valores_para_compuertas: Optional[dict[str, float]] = None,
    evidencias_ids: Optional[list[str]] = None,
    metadatos: Optional[list[dict[str, Any]]] = None,
    metricas_deterministicas: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Ejecuta el pipeline con entradas ya inspeccionadas.

    El adaptador no decide umbrales, pesos ni etapas: todo proviene de `perfil`.
    Los insumos (originales, metadatos, vecinos) se conservan hasta el
    pipeline: ya no se descartan. Múltiples productores por etapa se soportan
    vía `productores`; el modo legacy (un callable por etapa) se conserva
    vía `ejecutores`.
    """
    if perfiles_invalidos := (perfil is None):
        raise ValueError("perfil PixelGuard ausente")

    ids = list(evidencias_ids or [])
    if not ids:
        # Si no se pasan ids explícitos, se asume el orden de originales.
        ids = [str(i) for i in range(len(originales or []))]

    if contextos_por_evidencia is None:
        contextos_por_evidencia = _construir_contextos_por_evidencia(
            ids, list(originales or []), metadatos, vecinos,
        )

    if productores is None and ejecutores is None:
        # Modo completamente preparado: el caller ya conoce todos los
        # detalles. Se exige mediciones explícitas.
        if not mediciones:
            raise ValueError("mediciones PixelGuard ausentes")
        return componer_corrida(
            perfil, mediciones, None,
            contextos_por_evidencia=None,
            intento=intento, origen_dato=origen_dato,
            valores_para_compuertas=valores_para_compuertas,
            ejecutores={},
            metricas_deterministicas=metricas_deterministicas,
        )

    if productores is not None:
        return componer_corrida(
            perfil, mediciones_por_evidencia=mediciones,
            productores=productores,
            contextos_por_evidencia=contextos_por_evidencia,
            intento=intento, origen_dato=origen_dato,
            valores_para_compuertas=valores_para_compuertas,
            metricas_deterministicas=metricas_deterministicas,
        )

    # ejecutores legacy (path backward compat con tests heredados).
    return componer_corrida(
        perfil, mediciones, None,
        contextos_por_evidencia=None,
        intento=intento, origen_dato=origen_dato,
        valores_para_compuertas=valores_para_compuertas,
        ejecutores=ejecutores or {},
        metricas_deterministicas=metricas_deterministicas,
    )


llamar_pixelguard = ejecutar_pixelguard
