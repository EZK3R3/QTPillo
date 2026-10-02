"""Ejecución productiva del benchmark de splicing/copy-move (CA9).

Une el corpus autorizado (``preparar_benchmark_splicing``) con el productor
local CAT-Net: arma el universo medible (auténticas + ``editada`` anotadas),
descarga cada binario, infiere con la frontera aislada, calcula la localización
(IoU contra la zona anotada) y devuelve los resultados por muestra más los
conteos de causa. No persiste nada: el CLI compone el payload gobernado.

Reglas duras:

- El ejecutor **no convierte formatos**: CAT-Net es JPEG-only por contrato y una
  muestra PNG queda ``no_evaluable`` con causa estable
  ``formato_no_soportado_catnet`` (visible, no bloquea la oficialidad).
- Si la frontera no se puede atestar (``frontera.verificar()`` falla), ninguna
  muestra se infiere: todas quedan ``no_evaluable`` con la causa y sin valor.
- Una ``editada`` sin anotación completa no entra al universo: cuenta como
  ``anotacion_pendiente`` (no es fallo del productor ni corpus ausente).
- Nunca se fabrica un indicador neutral ante un fallo.

El detalle operativo de las muestras no medidas (causa estable + tamaño
intentado + memoria disponible del ejecutor) se devuelve como 4º elemento de
``evaluar_universo`` y lo publica el CLI en stdout; no se persiste: el payload
gobernado (``evaluacion_corrida.v1``/``splicing_shadow``) no cambia.
"""

from __future__ import annotations

import io
import os
import time
from typing import Any, Callable, Mapping, Optional

from PIL import Image

from neuralmask.imagen_segura import FORMATOS_ADMITIDOS

from .adaptadores.inferencia.catnet import CATNetError
from .benchmark_splicing import ResultadoMuestra, iou

FIRMA_JPEG = b"\xff\xd8\xff"
FIRMA_PNG = b"\x89PNG\r\n\x1a\n"
CATEGORIAS_MEDIBLES = ("autentica", "splicing", "copy_move", "edicion_sitio")
# Tipos de `editada` que entran al universo con su categoría anotada.
CATEGORIAS_ANOTADAS = ("splicing", "copy_move", "edicion_sitio")
CAUSA_ANOTACION_AUSENTE = "anotacion_pendiente"
CAUSA_ORIGINAL_AUSENTE = "original_ausente"
REVISION_PESOS_VACIA = "0" * 64
# Espejo documentado del default del envoltorio Docker (``MEMORIA_DEFAULT``):
# el detalle operativo reporta la memoria efectiva del ejecutor sin acoplarse a él.
MEMORIA_EJECUTOR_DEFAULT = "8g"


def memoria_disponible_ejecutor(env: Mapping[str, str] | None = None) -> str:
    """Memoria efectiva del ejecutor aislado (entorno o default del envoltorio)."""
    valor = ((env or os.environ).get("CATNET_DOCKER_MEMORY") or "").strip()
    return valor or MEMORIA_EJECUTOR_DEFAULT


def dimensiones_de_binario(contenido: bytes) -> tuple[Optional[int], Optional[int]]:
    """Dimensiones ``(ancho, alto)`` del binario; ``(None, None)`` si es ilegible."""
    try:
        with Image.open(io.BytesIO(contenido), formats=list(FORMATOS_ADMITIDOS)) as imagen:
            ancho, alto = imagen.size
        return (int(ancho), int(alto))
    except Exception:  # noqa: BLE001 — un binario ilegible no es un tamaño
        return (None, None)


def _detalle_no_medible(causa: str, contenido: bytes | None = None) -> dict[str, Any]:
    """Causa estable + tamaño intentado + memoria disponible. Sin ids ni rutas."""
    ancho, alto = dimensiones_de_binario(contenido) if contenido is not None else (None, None)
    return {
        "causa": causa,
        "ancho_px": ancho,
        "alto_px": alto,
        "memoria_disponible": memoria_disponible_ejecutor(),
    }


def mime_de_binario(contenido: bytes) -> str:
    """MIME por firma; ``""`` si no se reconoce (nunca se adivina)."""
    if contenido.startswith(FIRMA_JPEG):
        return "image/jpeg"
    if contenido.startswith(FIRMA_PNG):
        return "image/png"
    return ""


def _etiquetas_completas(etiquetas: Any) -> Optional[Mapping[str, Any]]:
    """Devuelve la anotación si describe tipo y zona; si no, ``None``."""
    if not isinstance(etiquetas, Mapping):
        return None
    if etiquetas.get("tipo") not in CATEGORIAS_ANOTADAS:
        return None
    if not isinstance(etiquetas.get("zona"), Mapping):
        return None
    return etiquetas


def construir_universo(
    filas: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], int]:
    """Universo medible y conteo de ``editada`` sin anotación completa.

    ``autentica`` entra como negativa; ``editada`` con anotación completa entra
    con la categoría del ``tipo`` anotado; ``editada`` sin anotación cuenta como
    pendiente y no entra; el resto de categorías se ignora.
    """
    universo: list[dict[str, Any]] = []
    anotacion_pendiente = 0
    for fila in filas:
        categoria = str(fila.get("categoria") or "")
        if categoria == "autentica":
            universo.append({
                "categoria": "autentica",
                "variante": None,
                "zona": None,
                "origen_dato": None,
                "ruta_storage": fila.get("ruta_storage"),
                "muestra_id": fila.get("muestra_id"),
            })
        elif categoria == "editada":
            etiquetas = _etiquetas_completas(fila.get("etiquetas_splicing"))
            if etiquetas is None:
                anotacion_pendiente += 1
                continue
            universo.append({
                "categoria": str(etiquetas["tipo"]),
                "variante": etiquetas.get("variante") or "sin_variante",
                "zona": dict(etiquetas["zona"]),
                "origen_dato": etiquetas.get("origen_dato"),
                "ruta_storage": fila.get("ruta_storage"),
                "muestra_id": fila.get("muestra_id"),
            })
    return universo, anotacion_pendiente


def bbox_desde_mapa(mapa_png: bytes) -> Optional[dict[str, float]]:
    """Bounding box normalizado del conjunto supra-umbral del mapa PNG.

    El umbral es ``pixel >= 128`` (≈ ``>= 0.5`` del mapa del child, con error
    ≤ 1/255). ``None`` si no hay píxeles supra-umbral o el PNG no se puede leer.
    """
    try:
        with Image.open(io.BytesIO(mapa_png), formats=["PNG"]) as imagen:
            gris = imagen.convert("L")
            ancho, alto = gris.size
            mascara = gris.point(lambda pixel: 255 if pixel >= 128 else 0)
            caja = mascara.getbbox()
    except Exception:  # noqa: BLE001 — un mapa ilegible no es una localización
        return None
    if caja is None or ancho <= 0 or alto <= 0:
        return None
    izquierda, arriba, derecha, abajo = caja
    return {
        "x": round(izquierda / ancho, 6),
        "y": round(arriba / alto, 6),
        "ancho": round((derecha - izquierda) / ancho, 6),
        "alto": round((abajo - arriba) / alto, 6),
    }


def evaluar_universo(
    muestras: list[dict[str, Any]], *,
    frontera: Any,
    cargador_binarios: Callable[[dict[str, Any]], bytes],
) -> tuple[list[ResultadoMuestra], dict[str, int], str, list[dict[str, Any]]]:
    """Evalúa el universo con la frontera CAT-Net.

    Devuelve resultados, causas, revisión y ``detalles_no_medibles`` (causa +
    tamaño intentado + memoria disponible) con una entrada por muestra no medida.
    La revisión de pesos sale del manifiesto atestado; si la atestación falla,
    ninguna muestra se infiere y se devuelve la revisión vacía (``"0"*64``).
    """
    causas_por_muestra: dict[str, int] = {}
    try:
        manifiesto = frontera.verificar()
        revision_pesos_sha256 = str(getattr(manifiesto, "pesos_sha256", "") or REVISION_PESOS_VACIA)
    except CATNetError as exc:
        for muestra in muestras:
            causas_por_muestra[exc.codigo] = causas_por_muestra.get(exc.codigo, 0) + 1
        return (
            [ResultadoMuestra(
                str(muestra["categoria"]), estado="no_evaluable",
                variante=muestra.get("variante"),
                tiene_zona=muestra.get("zona") is not None,
            ) for muestra in muestras],
            causas_por_muestra,
            REVISION_PESOS_VACIA,
            [_detalle_no_medible(exc.codigo) for _muestra in muestras],
        )

    resultados: list[ResultadoMuestra] = []
    detalles_no_medibles: list[dict[str, Any]] = []
    for muestra in muestras:
        categoria = str(muestra["categoria"])
        variante = muestra.get("variante")
        zona = muestra.get("zona")
        try:
            binario = cargador_binarios(muestra)
        except Exception:  # noqa: BLE001 — descarga fallida: causa estable, sin valor
            causas_por_muestra[CAUSA_ORIGINAL_AUSENTE] = (
                causas_por_muestra.get(CAUSA_ORIGINAL_AUSENTE, 0) + 1
            )
            resultados.append(ResultadoMuestra(
                categoria, estado="no_evaluable", variante=variante,
                tiene_zona=zona is not None,
            ))
            detalles_no_medibles.append(_detalle_no_medible(CAUSA_ORIGINAL_AUSENTE))
            continue
        mime = mime_de_binario(binario)
        try:
            salida = frontera.inferir(binario, mime=mime)
        except CATNetError as exc:
            estado = "no_evaluable" if exc.estado in ("no_evaluable", "desactivada") else "fallo"
            causas_por_muestra[exc.codigo] = causas_por_muestra.get(exc.codigo, 0) + 1
            resultados.append(ResultadoMuestra(
                categoria, estado=estado, variante=variante,
                tiene_zona=zona is not None,
            ))
            detalles_no_medibles.append(_detalle_no_medible(exc.codigo, binario))
            continue
        bbox = bbox_desde_mapa(salida["mapa_png"])
        resultados.append(ResultadoMuestra(
            categoria,
            indicador=salida["indicador"],
            estado="evaluada",
            variante=variante,
            tiene_mapa=True,
            tiene_zona=zona is not None,
            iou=iou(zona, bbox) if zona is not None and bbox is not None else None,
            latencia_ms=salida["duracion_ms"],
        ))
    return resultados, causas_por_muestra, revision_pesos_sha256, detalles_no_medibles


def reporte_a_evaluacion_corrida(
    reporte: dict[str, Any], *,
    version: str,
    dataset_hash: str,
    particion: str,
    perfil_ejecucion_id: str,
    herramienta_version: str = "1.0.0",
    commit: str | None = None,
    semilla: int | None = None,
) -> dict[str, Any]:
    """Adapta el bloque ``splicing_shadow`` al payload gobernado ``evaluacion_corrida.v1``.

    No copia identificadores, rutas ni bytes. Las familias genéricas quedan
    vacías/null: CA9 reporta la evidencia shadow de splicing y no inventa
    métricas de otros detectores.
    """
    resultado = (reporte.get("resultados") or [{}])[0]
    latencias = resultado.get("latencias_ms") or {}
    origen_dato = str(reporte.get("origen_dato") or "simulado")
    return {
        "version": 1,
        "ejecutada_en": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "perfil_ejecucion_id": perfil_ejecucion_id,
        "prompt_version": None,
        "dataset": {
            "version": version, "hash": dataset_hash,
            "particion": particion, "semilla": semilla,
        },
        "origen_dato": origen_dato,
        "herramienta": {
            "nombre": "pixelguard-benchmark", "version": herramienta_version,
            "commit": commit,
        },
        "mvp": False,
        "estado": "completo" if reporte.get("oficialidad") == "oficial" else "incompleto",
        "resultados": {
            "fraude": [], "clasificacion": [], "ocr": None,
            "latencias": [{
                "etapa": "splicing",
                "ejecuciones": int(resultado.get("tp", 0)) + int(resultado.get("tn", 0))
                + int(resultado.get("fp", 0)) + int(resultado.get("fn", 0)),
                "p50_ms": float(latencias.get("p50", 0.0) or 0.0),
                "p95_ms": float(latencias.get("p95", 0.0) or 0.0),
            }],
            "integridad": None,
            "guardrails": None,
            "cobertura": {
                "corridas_reales": 1 if origen_dato == "real" else 0,
                "corridas_simuladas": 0 if origen_dato == "real" else 1,
                "tasa_real": 1.0 if origen_dato == "real" else 0.0,
            },
            "splicing_shadow": reporte,
        },
    }


__all__ = [
    "MEMORIA_EJECUTOR_DEFAULT",
    "bbox_desde_mapa",
    "construir_universo",
    "dimensiones_de_binario",
    "evaluar_universo",
    "memoria_disponible_ejecutor",
    "mime_de_binario",
    "reporte_a_evaluacion_corrida",
]
