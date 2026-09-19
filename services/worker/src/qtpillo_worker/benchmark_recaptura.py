"""Benchmark gobernado para el detector de recaptura en modo shadow.

Este módulo no decide activación ni umbrales productivos. Solo calcula una
curva comparable de cortes fijos, cobertura, estados degradados y segmentos
para etiquetas que realmente estén presentes en el dataset.
"""

from __future__ import annotations

import statistics
import time
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from typing import Any

from qtpillo_pixelguard.dataset import (
    CATEGORIAS_MUESTRA,
    ReporteBenchmark,
    ReporteRecapturaShadow,
    sanear_reporte_benchmark,
)

from .adaptadores.inferencia.recaptura import (
    MODELO_RECAPTURA,
    REVISION_RECAPTURA,
)


CORTES_REPORTE: tuple[float, ...] = tuple(round(i / 10, 2) for i in range(1, 10))
_EJES_ETIQUETAS = (
    "dispositivo_captura",
    "tipo_pantalla",
    "resolucion",
    "iluminacion",
    "artefactos",
    "variante",
)


def _resultado_detector(detector: Any, binario: bytes, muestra: Mapping[str, Any]) -> dict[str, Any]:
    """Normaliza adaptadores ``evaluar`` y callables de fixtures."""
    if hasattr(detector, "evaluar"):
        salida = detector.evaluar(binario, origen_dato=str(muestra.get("origen_dato", "real")))
    elif callable(detector):
        salida = detector(binario, muestra)
    else:
        return {"estado_detector": "no_evaluable", "causa": "dependencia_ausente"}
    return salida if isinstance(salida, dict) else {"estado_detector": "fallida", "causa": "salida_invalida"}


def _etiquetas(muestra: Mapping[str, Any]) -> Mapping[str, Any]:
    etiquetas = muestra.get("etiquetas_recaptura")
    if hasattr(etiquetas, "model_dump"):
        etiquetas = etiquetas.model_dump(exclude_none=True)
    return etiquetas if isinstance(etiquetas, Mapping) else {}


def _valores_eje(muestra: Mapping[str, Any], eje: str) -> list[str]:
    """Devuelve los valores presentes de un eje sin inventar segmentos."""
    valor = _etiquetas(muestra).get(eje)
    if eje == "artefactos":
        if not isinstance(valor, (list, tuple, set)):
            return []
        return sorted({str(item) for item in valor if str(item)})
    return [str(valor)] if valor is not None else []


def _latencias(valores: list[float]) -> dict[str, float]:
    if not valores:
        return {"p50": 0.0, "p95": 0.0, "max": 0.0}
    ordenados = sorted(max(0.0, float(v)) for v in valores)
    indice = max(0, min(len(ordenados) - 1, int(round(0.95 * (len(ordenados) - 1)))))
    return {
        "p50": round(float(statistics.median(ordenados)), 3),
        "p95": round(ordenados[indice], 3),
        "max": round(max(ordenados), 3),
    }


def _oficialidad(
    *,
    muestras: list[Mapping[str, Any]],
    resultados: list[dict[str, Any]],
    dataset_estado: Any,
    dataset_hash: str | None,
    hash_esperado: str | None,
    particion: str,
    origen_dato: str,
    revision: str,
    licencia_aprobada: bool,
    revision_autorizada: str,
) -> tuple[str, list[str]]:
    causas: list[str] = []
    estado = dataset_estado
    if hasattr(estado, "model_dump"):
        estado = estado.model_dump()
    if not isinstance(estado, Mapping) or estado.get("estado") != "listo":
        causas.append("dataset_no_listo")
    if not isinstance(estado, Mapping) or estado.get("activo") is not True:
        causas.append("dataset_no_activo")
    if dataset_hash is None or hash_esperado is None or dataset_hash != hash_esperado:
        causas.append("hash_no_coincide")
    if particion != "test":
        causas.append("particion_no_test")
    if origen_dato != "real":
        causas.append("origen_no_real")
    if not licencia_aprobada:
        causas.append("licencia_no_aprobada")
    if revision != revision_autorizada:
        causas.append("revision_no_autorizada")
    if len(resultados) != len(muestras):
        causas.append("muestras_no_procesadas")
    for resultado in resultados:
        if resultado.get("estado_detector") != "evaluada" or not isinstance(resultado.get("indicador"), (float, int)):
            causas.append("resultado_obligatorio_ausente")
            break
    return ("oficial" if not causas else "no_oficial", list(dict.fromkeys(causas)))


def agregar_benchmark_recaptura(
    resultados: Iterable[Mapping[str, Any]],
    muestras: Iterable[Mapping[str, Any]],
    *,
    revision: str = REVISION_RECAPTURA,
    modelo_id: str = MODELO_RECAPTURA,
    origen_dato: str = "real",
    dataset_estado: Any = None,
    dataset_hash: str | None = None,
    hash_esperado: str | None = None,
    particion: str = "test",
    licencia_aprobada: bool = True,
    revision_autorizada: str = REVISION_RECAPTURA,
    cortes: tuple[float, ...] = CORTES_REPORTE,
) -> ReporteRecapturaShadow:
    """Agrega resultados de recaptura sin exponer IDs ni binarios.

    Las únicas clases binarias son ``recaptura`` y ``autentica``. Las demás
    categorías quedan fuera de TP/FP/FN/TN, tal como exige el CA.
    """
    muestras_lista = [m for m in muestras if isinstance(m, Mapping)]
    resultados_lista = [dict(r) for r in resultados if isinstance(r, Mapping)]
    validos = [
        r for r in resultados_lista
        if r.get("estado_detector") == "evaluada" and isinstance(r.get("indicador"), (float, int))
    ]
    cortes_limpios = tuple(sorted({round(float(c), 2) for c in cortes}))
    if any(c < 0 or c > 1 for c in cortes_limpios) or not cortes_limpios:
        raise ValueError("cortes fuera de rango")
    esperado_binario = [
        muestra for muestra in muestras_lista
        if muestra.get("categoria") in ("recaptura", "autentica")
    ]
    cortes_payload: list[dict[str, Any]] = []
    for corte in cortes_limpios:
        tp = fp = fn = tn = 0
        abstenciones = no_evaluables = fallos = 0
        for indice, muestra in enumerate(muestras_lista):
            if muestra.get("categoria") not in ("recaptura", "autentica"):
                continue
            resultado = resultados_lista[indice] if indice < len(resultados_lista) else {}
            estado = resultado.get("estado_detector")
            indicador = resultado.get("indicador")
            if estado != "evaluada" or not isinstance(indicador, (float, int)):
                if estado == "abstencion":
                    abstenciones += 1
                elif estado == "no_evaluable":
                    no_evaluables += 1
                else:
                    fallos += 1
                continue
            predice_recaptura = float(indicador) >= corte
            es_recaptura = muestra.get("categoria") == "recaptura"
            if es_recaptura and predice_recaptura:
                tp += 1
            elif es_recaptura:
                fn += 1
            elif predice_recaptura:
                fp += 1
            else:
                tn += 1
        evaluadas = tp + fp + fn + tn
        cortes_payload.append({
            "corte": corte,
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "tn": tn,
            "abstenciones": abstenciones,
            "no_evaluables": no_evaluables,
            "fallos": fallos,
            "cobertura": round(evaluadas / max(1, len(esperado_binario)), 6),
        })

    estados = [r.get("estado_detector") for r in resultados_lista]
    latencias = [float(r.get("duracion_ms", 0.0) or 0.0) for r in resultados_lista]
    segmentos: list[dict[str, Any]] = []
    for eje in _EJES_ETIQUETAS:
        valores = sorted({
            valor
            for muestra in muestras_lista
            for valor in _valores_eje(muestra, eje)
        })
        for valor in valores:
            indices = [
                i for i, muestra in enumerate(muestras_lista
                ) if valor in _valores_eje(muestra, eje)
            ]
            evaluadas_segmento = sum(
                i < len(resultados_lista) and resultados_lista[i].get("estado_detector") == "evaluada"
                for i in indices
            )
            segmentos.append({
                "eje": eje,
                "valor": valor,
                "muestras": len(indices),
                "evaluadas": evaluadas_segmento,
                "cobertura": round(evaluadas_segmento / max(1, len(indices)), 6),
            })

    oficialidad, causas = _oficialidad(
        muestras=muestras_lista,
        resultados=resultados_lista,
        dataset_estado=dataset_estado,
        dataset_hash=dataset_hash,
        hash_esperado=hash_esperado,
        particion=particion,
        origen_dato=origen_dato,
        revision=revision,
        licencia_aprobada=licencia_aprobada,
        revision_autorizada=revision_autorizada,
    )
    corte_reporte = 0.50 if 0.50 in cortes_limpios else cortes_limpios[0]
    reporte = ReporteRecapturaShadow(
        modelo_id=modelo_id,
        revision=revision,
        modo="shadow",
        origen_dato=origen_dato if origen_dato in ("real", "simulado") else "simulado",
        cortes=cortes_payload,
        corte_reporte=corte_reporte,
        cobertura=round(
            sum(
                i < len(resultados_lista)
                and resultados_lista[i].get("estado_detector") == "evaluada"
                and isinstance(resultados_lista[i].get("indicador"), (float, int))
                for i, muestra in enumerate(muestras_lista)
                if muestra.get("categoria") in ("recaptura", "autentica")
            ) / max(1, len(esperado_binario)),
            6,
        ),
        latencias_ms=_latencias(latencias),
        segmentos=segmentos,
        muestras_esperadas=len(esperado_binario),
        muestras_evaluadas=sum(
            i < len(muestras_lista)
            and muestras_lista[i].get("categoria") in ("recaptura", "autentica")
            and r.get("estado_detector") == "evaluada"
            for i, r in enumerate(resultados_lista)
        ),
        oficialidad=oficialidad,
        causas_no_oficialidad=causas,
    )
    return reporte


def ejecutar_benchmark_recaptura(
    version_id: str,
    detector: Any,
    *,
    muestras: list[dict[str, Any]],
    particion: str = "test",
    dataset_estado: Any = None,
    dataset_hash: str | None = None,
    hash_esperado: str | None = None,
    cargador_binarios: Callable[[dict[str, Any]], bytes] | None = None,
    origen_dato: str = "real",
    revision: str = REVISION_RECAPTURA,
    modelo_id: str = MODELO_RECAPTURA,
    licencia_aprobada: bool = True,
) -> ReporteBenchmark:
    """Ejecuta el detector sobre un subconjunto y añade el bloque agregado."""
    if not version_id:
        raise ValueError("version_id requerido")
    subset = [m for m in muestras if m.get("split") in (None, particion)]
    resultados: list[dict[str, Any]] = []
    for muestra in subset:
        inicio = time.monotonic()
        binario = cargador_binarios(muestra) if cargador_binarios else bytes(muestra.get("bytes_binario") or b"")
        try:
            resultado = _resultado_detector(detector, binario, muestra)
        except Exception:  # noqa: BLE001
            resultado = {"estado_detector": "fallida", "causa": "error_interno"}
        resultado.setdefault("duracion_ms", max(0.0, (time.monotonic() - inicio) * 1000.0))
        resultados.append(resultado)

    # Las duraciones individuales son también el lote 1. Para lotes 2 y 3 se
    # mide la ejecución agrupada, usando el productor por lote cuando existe y
    # manteniendo el fallback de adaptadores/fixtures individuales.
    latencias_individuales = [
        float(r.get("duracion_ms", 0.0) or 0.0) for r in resultados
    ]
    latencias_lotes: dict[int, list[float]] = {
        1: latencias_individuales,
        2: [],
        3: [],
    }
    for tamano_lote in (2, 3):
        for inicio_lote in range(0, len(subset) - tamano_lote + 1, tamano_lote):
            lote = subset[inicio_lote:inicio_lote + tamano_lote]
            inicio = time.monotonic()
            try:
                binarios = [
                    cargador_binarios(muestra)
                    if cargador_binarios
                    else bytes(muestra.get("bytes_binario") or b"")
                    for muestra in lote
                ]
                if hasattr(detector, "producir"):
                    contextos = {
                        str(indice): {
                            "original": binario,
                            "origen_dato": str(muestra.get("origen_dato", "real")),
                        }
                        for indice, (muestra, binario) in enumerate(zip(lote, binarios))
                    }
                    detector.producir(contextos)
                elif hasattr(detector, "evaluar"):
                    for muestra, binario in zip(lote, binarios):
                        detector.evaluar(
                            binario,
                            origen_dato=str(muestra.get("origen_dato", "real")),
                        )
                elif callable(detector):
                    for muestra, binario in zip(lote, binarios):
                        detector(binario, muestra)
                else:
                    raise TypeError("detector no ejecutable")
            except Exception:  # noqa: BLE001
                # La ejecución individual ya conserva el estado degradado; la
                # métrica de lote sigue siendo observable sin filtrar el error.
                pass
            latencias_lotes[tamano_lote].append(
                max(0.0, (time.monotonic() - inicio) * 1000.0)
            )

    latencias_payload = _latencias(latencias_lotes[1])
    for tamano_lote in (1, 2, 3):
        metricas_lote = _latencias(latencias_lotes[tamano_lote])
        for nombre, valor in metricas_lote.items():
            latencias_payload[f"lote_{tamano_lote}_{nombre}"] = valor
    reporte = agregar_benchmark_recaptura(
        resultados,
        subset,
        revision=revision,
        modelo_id=modelo_id,
        origen_dato=origen_dato,
        dataset_estado=dataset_estado,
        dataset_hash=dataset_hash,
        hash_esperado=hash_esperado,
        particion=particion,
        licencia_aprobada=licencia_aprobada,
    )
    reporte.latencias_ms = latencias_payload
    payload = {
        "version": 1,
        "dataset_version": version_id,
        "dataset_hash": dataset_hash or ("0" * 64),
        "particion": particion,
        "semilla": None,
        "fecha": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "estado": "completo" if reporte.oficialidad == "oficial" else "incompleto",
        "mvp": False,
        "candidatos": [],
        "recaptura_shadow": reporte.model_dump(),
    }
    return ReporteBenchmark.model_validate(sanear_reporte_benchmark(payload))


def reporte_a_evaluacion_corrida(
    reporte: ReporteBenchmark,
    *,
    perfil_ejecucion_id: str,
    herramienta_version: str = "1.0.0",
    commit: str | None = None,
    semilla: int | None = None,
) -> dict[str, Any]:
    """Adapt the benchmark aggregate to the governed ``evaluacion_corrida.v1``.

    The recaptura block remains under ``resultados``; no image, path or sample
    identity is copied.  The generic families are intentionally empty/null: CA7
    reports shadow evidence and does not invent metrics for other detectors.
    """
    shadow = reporte.recaptura_shadow
    if shadow is None:
        raise ValueError("reporte_sin_recaptura_shadow")
    latencias = shadow.latencias_ms
    resultados = {
        "fraude": [],
        "clasificacion": [],
        "ocr": None,
        "latencias": [{
            "etapa": "recaptura",
            "ejecuciones": shadow.muestras_esperadas,
            "p50_ms": latencias.get("p50", 0.0),
            "p95_ms": latencias.get("p95", 0.0),
        }],
        "integridad": None,
        "guardrails": None,
        "cobertura": {
            "corridas_reales": 1 if shadow.origen_dato == "real" else 0,
            "corridas_simuladas": 0 if shadow.origen_dato == "real" else 1,
            "tasa_real": 1.0 if shadow.origen_dato == "real" else 0.0,
        },
        "recaptura_shadow": shadow.model_dump(mode="json"),
    }
    payload: dict[str, Any] = {
        "version": 1,
        "ejecutada_en": reporte.fecha,
        "perfil_ejecucion_id": perfil_ejecucion_id,
        "prompt_version": None,
        "dataset": {
            "version": reporte.dataset_version,
            "hash": reporte.dataset_hash,
            "particion": reporte.particion,
            "semilla": semilla,
        },
        "origen_dato": shadow.origen_dato,
        "herramienta": {
            "nombre": "pixelguard-benchmark",
            "version": herramienta_version,
            "commit": commit,
        },
        "mvp": reporte.mvp,
        "estado": reporte.estado,
        "resultados": resultados,
    }
    return payload


def generar_reporte_recaptura(*args: Any, **kwargs: Any) -> ReporteRecapturaShadow:
    """Alias explícito para consumidores que ya separan ejecución y agregado."""
    return agregar_benchmark_recaptura(*args, **kwargs)


__all__ = [
    "CORTES_REPORTE",
    "agregar_benchmark_recaptura",
    "ejecutar_benchmark_recaptura",
    "generar_reporte_recaptura",
    "reporte_a_evaluacion_corrida",
]
