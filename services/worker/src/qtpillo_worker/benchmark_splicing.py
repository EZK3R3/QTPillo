"""Benchmark gobernado de splicing/copy-move (CA9).

Motor puro: agrega resultados por candidato con el corte técnico fijo ``0.5``
(nunca umbral productivo), calcula cobertura y localización (IoU contra la zona
cuando existe), y decide oficialidad. No elige ganador, no calibra y no
persiste resultados por muestra.

Oficialidad por productor (CA-pixelguard-splicing-benchmark-oficial): la
exclusión de un candidato por **gobernanza** (``terminos_no_verificados``,
``autorizacion_ausente``, ``aceptacion_pendiente``, ``licencia_no_aprobada``)
queda visible en ``candidatos_excluidos`` y **no** bloquea la oficialidad del
productor principal. La exclusión **operativa** (``adaptador_no_disponible``)
sí la bloquea con causa ``candidato_excluido``: puede enmascarar un fallo. Un
``no_evaluable``/``fallo`` por muestra tampoco vuelve incompleta la corrida
(criterio #12): se reporta en los conteos y baja la cobertura, nunca se
convierte en un valor neutral fabricado.

Decisión de implementación: este módulo reimplementa localmente los helpers de
agregación (percentil, conteos, matrices y segmentación por variante) en vez de
extender ``benchmark.py``/``dataset.py``. Ambos son el motor contractual de
CA7/CA8 y sus contratos/publicaciones (``MetricasCandidato``, oficialidad,
payload persistible) están congelados por pgTAP y por el reporte gobernado; CA9
necesita una matriz y una localización (IoU) que ningún contrato previo modela.
Duplicar los agregados mantiene intactos esos contratos y hace el benchmark de
CA9 auditable de forma aislada; la convergencia se difiere a CA10, junto con la
calibración, para no reabrir los contratos de CA7/CA8.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from qtpillo_pixelguard.dataset import SERVICIO_SPLICING_CATNET

CORTE_EVALUACION_SPLICING = 0.5
# Categorías de medición del forense local. `edicion_sitio` (placa repintada)
# es una categoría propia y honesta: nunca se mezcla con pegado/clonado. El
# motor emite SIEMPRE las cuatro filas de `por_categoria`; una fila en ceros
# declara un caso no medido y el CLI lo imprime explícito.
CATEGORIAS_MEDICION = ("autentica", "splicing", "copy_move", "edicion_sitio")
# Alias histórico del nombre previo; el contrato del bloque no cambia.
CATEGORIAS_SPLICING = CATEGORIAS_MEDICION
MANIPULACIONES_LOCALES = ("splicing", "copy_move", "edicion_sitio")
VARIANTES_SPLICING_BENCH = (
    "sin_variante", "recompresion_jpeg_q85", "redimensionado_075", "recorte_centrado_090",
)
EXCLUIDOS_TURBOLENS = (
    "terminos_no_verificados", "autorizacion_ausente",
    "aceptacion_pendiente", "adaptador_no_disponible",
)
EXCLUIDOS_TRUFOR = ("licencia_no_aprobada", "adaptador_no_disponible")
# Separación explícita "gobernanza ≠ fallo operativo": la exclusión de
# gobernanza es visible pero no bloquea al principal; la operativa sí bloquea.
CAUSAS_EXCLUSION_GOBERNANZA = frozenset({
    "terminos_no_verificados", "autorizacion_ausente",
    "aceptacion_pendiente", "licencia_no_aprobada",
})
CAUSAS_EXCLUSION_OPERATIVA = frozenset({"adaptador_no_disponible"})
CAUSAS_NO_OFICIALIDAD = (
    "dataset_no_listo", "dataset_no_activo", "hash_no_coincide", "particion_no_test",
    "origen_no_real", "catalogo_no_completo", "candidato_excluido",
    "transferencia_no_cerrada", "resultado_obligatorio_ausente",
)


@dataclass(frozen=True)
class ResultadoMuestra:
    """Resultado de una muestra para un candidato, sin identificadores."""

    categoria: str
    indicador: Optional[float] = None
    estado: str = "evaluada"  # evaluada|abstencion|no_evaluable|fallo
    variante: Optional[str] = None
    tiene_mapa: bool = False
    tiene_zona: bool = False
    iou: Optional[float] = None
    latencia_ms: float = 0.0


def _categoria_valida(categoria: str) -> bool:
    return categoria in CATEGORIAS_MEDICION


def _positiva(categoria: str) -> bool:
    return categoria in MANIPULACIONES_LOCALES


def _predice_positivo(resultado: ResultadoMuestra) -> Optional[bool]:
    if resultado.estado != "evaluada" or resultado.indicador is None:
        return None
    return float(resultado.indicador) >= CORTE_EVALUACION_SPLICING


def _percentil(valores: list[float], p: float) -> Optional[float]:
    if not valores:
        return None
    ordenados = sorted(valores)
    indice = min(len(ordenados) - 1, int(round((len(ordenados) - 1) * p)))
    return round(ordenados[indice], 6)


def _latencias_por_tipo(
    latencias_por_categoria: dict[str, list[float]],
) -> dict[str, float]:
    """Latencia representativa (p50) y máxima por tipo, dentro del dict abierto.

    `latencias_ms` admite claves numéricas libres, así que el desglose por tipo
    vive ahí (`p50_<tipo>`/`max_<tipo>`) sin agregar campos al bloque cerrado.
    """
    salida: dict[str, float] = {}
    for categoria in CATEGORIAS_MEDICION:
        valores = latencias_por_categoria.get(categoria, [])
        salida[f"p50_{categoria}"] = _percentil(valores, 0.50) or 0.0
        salida[f"max_{categoria}"] = round(max(valores), 6) if valores else 0.0
    return salida


def evaluar_candidato(
    muestras: list[ResultadoMuestra], *,
    candidato: str, tipo: str = "local",
) -> dict[str, Any]:
    """Agrega un candidato en el corte técnico fijo. Coherente y sin IDs.

    Clasifica por la categoría ya declarada de cada muestra (nunca por heurística
    de píxeles) y emite las cuatro filas de `por_categoria`; una fila en ceros es
    un caso no medido declarado.
    """
    tp = tn = fp = fn = abstenciones = no_evaluables = fallos = 0
    por_categoria: dict[str, dict[str, int]] = {
        categoria: {
            "categoria": categoria, "muestras": 0, "evaluadas": 0,
            "tp": 0, "tn": 0, "fp": 0, "fn": 0,
            "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
        }
        for categoria in CATEGORIAS_MEDICION
    }
    por_variante: dict[str, dict[str, int]] = {}
    latencias: list[float] = []
    latencias_por_categoria: dict[str, list[float]] = {
        categoria: [] for categoria in CATEGORIAS_MEDICION
    }
    con_mapa = 0
    con_zona = 0
    ious: list[float] = []
    for muestra in muestras:
        if not _categoria_valida(muestra.categoria):
            raise ValueError(f"categoria invalida: {muestra.categoria!r}")
        bloque = por_categoria[muestra.categoria]
        bloque["muestras"] += 1
        variante = muestra.variante or "sin_variante"
        seg = por_variante.setdefault(variante, {
            "eje": "variante", "valor": variante,
            "muestras": 0, "evaluadas": 0, "cobertura": 0.0,
        })
        seg["muestras"] += 1
        latencias.append(float(muestra.latencia_ms))
        latencias_por_categoria[muestra.categoria].append(float(muestra.latencia_ms))
        if muestra.tiene_mapa:
            con_mapa += 1
        if muestra.tiene_zona:
            con_zona += 1
        if muestra.iou is not None:
            ious.append(float(muestra.iou))
        pred = _predice_positivo(muestra)
        if muestra.estado == "abstencion":
            abstenciones += 1
            bloque["abstenciones"] += 1
            continue
        if muestra.estado == "no_evaluable":
            no_evaluables += 1
            bloque["no_evaluables"] += 1
            continue
        if muestra.estado == "fallo":
            fallos += 1
            bloque["fallos"] += 1
            continue
        if pred is None:
            no_evaluables += 1
            bloque["no_evaluables"] += 1
            continue
        bloque["evaluadas"] += 1
        seg["evaluadas"] += 1
        positivo = _positiva(muestra.categoria)
        if positivo and pred:
            tp += 1
            bloque["tp"] += 1
        elif positivo and not pred:
            fn += 1
            bloque["fn"] += 1
        elif not positivo and pred:
            fp += 1
            bloque["fp"] += 1
        else:
            tn += 1
            bloque["tn"] += 1
    total = len(muestras)
    evaluadas = tp + tn + fp + fn
    for seg in por_variante.values():
        seg["cobertura"] = round(seg["evaluadas"] / seg["muestras"], 6) if seg["muestras"] else 0.0
    latencias_ordenadas = sorted(latencias)
    return {
        "candidato": candidato,
        "tipo": tipo,
        "corte_evaluacion": CORTE_EVALUACION_SPLICING,
        "tp": tp, "tn": tn, "fp": fp, "fn": fn,
        "abstenciones": abstenciones,
        "no_evaluables": no_evaluables,
        "fallos": fallos,
        "cobertura": round(evaluadas / total, 6) if total else 0.0,
        "latencias_ms": {
            "p50": _percentil(latencias_ordenadas, 0.50) or 0.0,
            "p95": _percentil(latencias_ordenadas, 0.95) or 0.0,
            "max": round(max(latencias_ordenadas), 6) if latencias_ordenadas else 0.0,
            **_latencias_por_tipo(latencias_por_categoria),
        },
        "costo_usd": 0.0,
        "volumen_bytes": 0,
        "por_categoria": [por_categoria[c] for c in CATEGORIAS_MEDICION],
        "por_variante": sorted(por_variante.values(), key=lambda s: s["valor"]),
        "localizacion": {
            "muestras_con_mapa": con_mapa,
            "muestras_con_zona": con_zona,
            "cobertura_mapa": round(con_mapa / total, 6) if total else 0.0,
            "iou_media": round(sum(ious) / len(ious), 6) if ious else None,
            "iou_p50": _percentil(ious, 0.50),
        },
    }


def iou(box_a: dict[str, float], box_b: dict[str, float]) -> float:
    """IoU de dos rectángulos normalizados {x,y,ancho,alto}."""
    ax1, ay1 = box_a["x"], box_a["y"]
    ax2, ay2 = ax1 + box_a["ancho"], ay1 + box_a["alto"]
    bx1, by1 = box_b["x"], box_b["y"]
    bx2, by2 = bx1 + box_b["ancho"], by1 + box_b["alto"]
    inter_x = max(0.0, min(ax2, bx2) - max(ax1, bx1))
    inter_y = max(0.0, max(0.0, min(ay2, by2) - max(ay1, by1)))
    interseccion = inter_x * inter_y
    union = box_a["ancho"] * box_a["alto"] + box_b["ancho"] * box_b["alto"] - interseccion
    if union <= 0:
        return 0.0
    return round(max(0.0, min(1.0, interseccion / union)), 6)


def construir_reporte(
    *,
    revision: str,
    revision_pesos_sha256: str,
    origen_dato: str,
    resultados: list[dict[str, Any]],
    variantes: list[dict[str, Any]],
    localizacion: dict[str, Any],
    candidatos_excluidos: list[dict[str, str]],
    catalogo_completo: bool,
    dataset_listo: bool,
    dataset_activo: bool,
    hash_coincide: bool,
    particion: str,
    transferencias_cerradas: bool,
) -> dict[str, Any]:
    """Construye el bloque `splicing_shadow` con oficialidad por productor.

    Las exclusiones de gobernanza quedan visibles en `candidatos_excluidos` y no
    agregan causa; solo la exclusión operativa bloquea. `resultado_obligatorio_
    ausente` significa "sin ninguna medición del principal" (tp+tn+fp+fn == 0);
    un `no_evaluable`/`fallo` por muestra no vuelve incompleta la corrida.

    Las filas de `por_categoria` las emite `evaluar_candidato`: siempre las cuatro
    categorías de `CATEGORIAS_MEDICION`, con las que quedan en ceros declarando un
    caso no medido. `edicion_sitio` no se mezcla con pegado/clonado.
    """
    causas: list[str] = []
    if not dataset_listo:
        causas.append("dataset_no_listo")
    if not dataset_activo:
        causas.append("dataset_no_activo")
    if not hash_coincide:
        causas.append("hash_no_coincide")
    if particion != "test":
        causas.append("particion_no_test")
    if origen_dato != "real":
        causas.append("origen_no_real")
    if not catalogo_completo:
        causas.append("catalogo_no_completo")
    if any(c.get("causa") in CAUSAS_EXCLUSION_OPERATIVA for c in candidatos_excluidos):
        causas.append("candidato_excluido")
    if not transferencias_cerradas:
        causas.append("transferencia_no_cerrada")
    if sum(
        int(r.get("tp", 0)) + int(r.get("tn", 0)) + int(r.get("fp", 0)) + int(r.get("fn", 0))
        for r in resultados
    ) == 0:
        causas.append("resultado_obligatorio_ausente")
    return {
        "servicio": SERVICIO_SPLICING_CATNET,
        "revision": revision,
        "revision_pesos_sha256": revision_pesos_sha256,
        "modo": "shadow",
        "origen_dato": origen_dato,
        "corte_evaluacion": CORTE_EVALUACION_SPLICING,
        "resultados": resultados,
        "variantes": variantes,
        "localizacion": localizacion,
        "oficialidad": "oficial" if not causas else "no_oficial",
        "causas_no_oficialidad": causas,
        "candidatos_excluidos": candidatos_excluidos,
    }


def exclusiones(
    *, turbolens_causa: Optional[str] = None, trufor_causa: Optional[str] = None,
) -> list[dict[str, str]]:
    """Set cerrado de candidatos excluidos con causa estable."""
    salida: list[dict[str, str]] = []
    if turbolens_causa is not None:
        if turbolens_causa not in EXCLUIDOS_TURBOLENS:
            raise ValueError(f"causa Turbolens invalida: {turbolens_causa!r}")
        salida.append({"candidato": "turbolens", "causa": turbolens_causa})
    if trufor_causa is not None:
        if trufor_causa not in EXCLUIDOS_TRUFOR:
            raise ValueError(f"causa TruFor invalida: {trufor_causa!r}")
        salida.append({"candidato": "splicing-trufor", "causa": trufor_causa})
    return salida


def es_oficial(
    *, dataset_listo: bool, dataset_activo: bool, hash_coincide: bool,
    particion: str, origen_dato: str, catalogo_completo: bool,
    transferencias_cerradas: bool,
) -> bool:
    return all((
        dataset_listo, dataset_activo, hash_coincide, particion == "test",
        origen_dato == "real", catalogo_completo, transferencias_cerradas,
    ))


__all__ = [
    "CAUSAS_EXCLUSION_GOBERNANZA",
    "CAUSAS_EXCLUSION_OPERATIVA",
    "CAUSAS_NO_OFICIALIDAD",
    "CATEGORIAS_MEDICION",
    "CATEGORIAS_SPLICING",
    "MANIPULACIONES_LOCALES",
    "CORTE_EVALUACION_SPLICING",
    "EXCLUIDOS_TRUFOR",
    "EXCLUIDOS_TURBOLENS",
    "ResultadoMuestra",
    "VARIANTES_SPLICING_BENCH",
    "construir_reporte",
    "es_oficial",
    "evaluar_candidato",
    "exclusiones",
    "iou",
]
