"""Lectura vinculada del resultado de un clip (T5 del plan).

Devuelve el estado observable de `reportes_clips` y, solo cuando el clip quedo
`procesado`, los fotogramas anonimizados de `clips_fotogramas` ordenados por
`(tipo, indice)`. La consulta filtra SIEMPRE por `reporte_id`: jamas devuelve
fotogramas de otro reporte.

Garantias (criterios del plan):

- No expone bytes ni URL (firmada o publica) del clip original.
- Un clip `recibido` no presenta derivadas como listas: `fotogramas` vacio.
- Un clip `fallido` expone la etapa y el codigo operativo del ultimo fallo
  (auditoria `clip.fallo`), sin PII.
- No lee `public.evidencias` para fotogramas clave: esos originales de CA-2 no
  son el resultado del procesamiento.
- Un reporte sin clip devuelve `estado='no_encontrado'` sin detalles extra.
"""

from __future__ import annotations

from typing import Any

ESTADO_NO_ENCONTRADO = "no_encontrado"


def obtener_resultado_clip(reporte_id: str, *, repositorio: Any) -> dict[str, Any]:
    """Lee el resultado observable del procesamiento de un clip por `reporte_id`."""
    clip = repositorio.leer_clip(reporte_id)
    if not clip:
        return {"reporte_id": reporte_id, "estado": ESTADO_NO_ENCONTRADO, "fotogramas": []}

    estado = str(clip.get("estado") or "recibido")
    salida: dict[str, Any] = {"reporte_id": reporte_id, "estado": estado, "fotogramas": []}
    if estado != "procesado":
        if estado == "fallido":
            detalle = repositorio.ultimo_fallo(reporte_id) or {}
            etapa = detalle.get("etapa")
            codigo = detalle.get("codigo")
            if etapa:
                salida["etapa"] = etapa
            if codigo:
                salida["codigo"] = codigo
        return salida

    filas = repositorio.listar_fotogramas(reporte_id) or []
    filas = sorted(filas, key=lambda f: (str(f.get("tipo")), int(f.get("indice") or 0)))
    salida["fotogramas"] = [
        {
            "ruta_storage": fila.get("ruta_storage"),
            "sha256": fila.get("sha256"),
            "tipo": fila.get("tipo"),
            "indice": int(fila.get("indice") or 0),
            "ancho_px": int(fila.get("ancho_px") or 0),
            "alto_px": int(fila.get("alto_px") or 0),
        }
        for fila in filas
    ]
    return salida


__all__ = ["ESTADO_NO_ENCONTRADO", "obtener_resultado_clip"]
