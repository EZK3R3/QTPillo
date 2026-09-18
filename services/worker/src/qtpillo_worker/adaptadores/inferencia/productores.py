"""Fábrica productiva de productores PixelGuard con degradación fail-closed."""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from qtpillo_pixelguard.contratos import ProductorEjecutor


class ProductorNoDisponible(RuntimeError):
    """La implementación registrada para un productor no está disponible."""


ProductorCallable = Callable[[dict[str, dict[str, Any]]], dict[str, Any]]


def _productor_no_disponible(productor_id: str) -> ProductorCallable:
    def _fallar(_contextos: dict[str, dict[str, Any]]) -> dict[str, Any]:
        raise ProductorNoDisponible(
            f"productor {productor_id!r} no tiene adaptador de inferencia registrado"
        )

    return _fallar


def construir_productores_por_etapa(
    perfil: Any,
    registro: Mapping[str, ProductorCallable] | None = None,
    *,
    dinov2_modelo_dir: str | None = None,
) -> dict[str, list[ProductorEjecutor]]:
    """Materializa todas las declaraciones del perfil como ejecutores reales.

    El registro se indexa por ``productor_id`` o ``modelo_id``. Una entrada
    ausente no se reemplaza por un productor vacío: se instala un ejecutor que
    falla y deja que el pipeline materialice las señales contractuales como
    ``fallida``. Así el resultado nunca parece válido por omisión de wiring.
    """

    implementaciones = dict(registro or {})
    if dinov2_modelo_dir and "dinov2_embeddings" not in implementaciones:
        from .dinov2 import DinoV2Inferencia
        adaptador = DinoV2Inferencia(dinov2_modelo_dir)

        def _embeddings(ctxs: dict[str, dict[str, Any]]) -> dict[str, Any]:
            resultado = adaptador(ctxs)
            modelo_id = next(
                (prod.modelo_id for prod in perfil.productores_por_etapa.get("embeddings", ())
                 if prod.productor_id == "dinov2_embeddings"),
                None,
            )
            for item in resultado.get("embeddings", []):
                if item.get("modelo_id") is None:
                    item["modelo_id"] = modelo_id
            return resultado

        implementaciones["dinov2_embeddings"] = _embeddings
        implementaciones.setdefault("dinov2_near_duplicates", _productor_near_duplicates)
    # CA4 is a local deterministic producer, not a remote inference adapter.
    # Register it by both stable producer id and model key so historical and
    # enriched profile rows resolve to the same implementation.
    if "duplicados_hashes" not in implementaciones and "hash-phash-imagehash" not in implementaciones:
        from ...pixelguard import productor_duplicados_hashes
        implementaciones["duplicados_hashes"] = productor_duplicados_hashes
        implementaciones["hash-phash-imagehash"] = productor_duplicados_hashes
    if "contexto_geotemporal_reporte" not in implementaciones and "contexto-geotemporal-reporte" not in implementaciones:
        from qtpillo_pixelguard.senales import productor_contexto_geotemporal_reporte
        implementaciones["contexto_geotemporal_reporte"] = productor_contexto_geotemporal_reporte
        implementaciones["contexto-geotemporal-reporte"] = productor_contexto_geotemporal_reporte
    salida: dict[str, list[ProductorEjecutor]] = {}
    for etapa, declaraciones in perfil.productores_por_etapa.items():
        ejecutores: list[ProductorEjecutor] = []
        for declaracion in declaraciones:
            implementacion = (
                implementaciones.get(declaracion.productor_id)
                or implementaciones.get(declaracion.modelo_id)
                or _productor_no_disponible(declaracion.productor_id)
            )
            ejecutores.append(
                ProductorEjecutor(
                    declaracion=declaracion,
                    callable=implementacion,
                )
            )
        if ejecutores:
            salida[etapa] = ejecutores
    return salida


def _productor_near_duplicates(
    contextos: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    from qtpillo_pixelguard.senales import evaluar_near_duplicates
    mediciones = {
        evidencia_id: [evaluar_near_duplicates(ctx, None, evidencia_id)]
        for evidencia_id, ctx in contextos.items()
    }
    return {"mediciones_por_evidencia": mediciones,
            "metricas": {"candidatos_consultados": sum(
                len((ctx.get("near_duplicates") or {}).get("candidatos", []))
                for ctx in contextos.values())}}
