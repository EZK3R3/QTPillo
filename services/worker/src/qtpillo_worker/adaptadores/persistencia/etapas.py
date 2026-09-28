"""Proyección de etapas al registro persistible con el motivo de la pieza.

Sin columnas nuevas: el motivo de un cierre fallido viaja en las columnas
existentes `error` y `metricas` (jsonb libre). `detalle` ∈ {`detallado`,
`minimo`} controla cuánto se conserva; producción usa `minimo`.
"""

from __future__ import annotations

from typing import Any

#: Claves reservadas dentro de `metricas` para el post-mortem del cierre.
CLAVES_RESERVADAS_ETAPA = (
    "categoria_fallo",
    "productor_fallido",
    "senales_fallidas",
    "senales_fallidas_n",
    "intento_fallo",
)


def proyectar_etapa(etapa: dict[str, Any], detalle: str = "detallado") -> dict[str, Any]:
    """Proyecta una etapa al registro persistible con el motivo del fallo.

    Conserva `senales_omitidas` intacto. Solo en `estado == "fallido"`:
      - `error` = `<categoria_fallo>: <mensaje>` (detallado) o `<categoria_fallo>`
        (minimo);
      - `metricas` gana claves reservadas tomadas de la trazabilidad del primer
        productor fallido. Nunca agrega columnas ni migraciones.
    """
    fila = dict(etapa)
    # `modelo_id` no viaja en el contrato cerrado de la etapa: se deriva del
    # único `modelo_id` no-nulo de la trazabilidad (single-producer) y queda
    # `None` con multi-productor o ausencia. `escribir_etapas` lo hereda.
    if not fila.get("modelo_id"):
        modelos = {
            t.get("modelo_id")
            for t in (etapa.get("trazabilidad") or [])
            if isinstance(t, dict) and t.get("modelo_id") is not None
        }
        if len(modelos) == 1:
            fila["modelo_id"] = next(iter(modelos))
    if fila.get("estado") != "fallido":
        return fila
    metricas = dict(etapa.get("metricas") or {})
    traz = etapa.get("trazabilidad") or []
    primer_fallo = next(
        (t for t in traz if isinstance(t, dict) and t.get("categoria_fallo")),
        None,
    )
    categoria = (primer_fallo.get("categoria_fallo") if primer_fallo else None) \
        or "fallo_productor"
    metricas["categoria_fallo"] = categoria
    if primer_fallo and primer_fallo.get("productor_id"):
        metricas["productor_fallido"] = str(primer_fallo["productor_id"])
    senales = list(etapa.get("senales_fallidas") or [])
    if detalle == "detallado":
        metricas["senales_fallidas"] = senales
        if primer_fallo and primer_fallo.get("intento") is not None:
            metricas["intento_fallo"] = int(primer_fallo["intento"])
        mensaje = etapa.get("error")
        fila["error"] = f"{categoria}: {mensaje}" if mensaje else categoria
    else:
        metricas["senales_fallidas_n"] = len(senales)
        fila["error"] = categoria
    fila["metricas"] = metricas
    return fila


def proyectar_etapas(
    etapas: list[dict[str, Any]] | None, detalle: str = "detallado",
) -> list[dict[str, Any]]:
    """Proyecta una lista de etapas; ignora entradas que no sean objetos."""
    return [
        proyectar_etapa(etapa, detalle)
        for etapa in (etapas or [])
        if isinstance(etapa, dict)
    ]


__all__ = ["CLAVES_RESERVADAS_ETAPA", "proyectar_etapa", "proyectar_etapas"]
