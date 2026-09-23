"""Benchmark gobernado del indicador continuo de imagen generada por IA (shadow).

No decide activación, umbral ni ganador: mide ambos candidatos cerrados
(``innti-dev`` y ``deepseek-v4-flash-vision-exp``) sobre la partición ``test``
usando la ``clasificacion`` devuelta por el candidato. La verdad positiva es
únicamente ``categoria=ia_generada``; el resto es negativa, con desglose por
categoría y por variantes presentes.
"""

from __future__ import annotations

import statistics
import time
from collections.abc import Callable, Iterable, Mapping
from typing import Any

from qtpillo_pixelguard.dataset import (
    CANDIDATOS_IA_GENERADA,
    CategoriaIAGenerada,
    ReporteBenchmark,
    ReporteIAGeneradaShadow,
    ResultadoCandidatoIAGenerada,
    SegmentoIAGenerada,
    VARIANTES_IA,
    sanear_reporte_benchmark,
)

from .adaptadores.inferencia.ia_generada import (
    MODELO_IA_GENERADA,
    PROMPT_VERSION_IA_GENERADA,
    REVISION_IA_GENERADA,
    SERVICIO_IA_GENERADA,
)

CAUSAS_NO_OFICIALIDAD = (
    "dataset_no_listo",
    "dataset_no_activo",
    "hash_no_coincide",
    "particion_no_test",
    "origen_no_real",
    "smoke_ausente",
    "autorizacion_ausente",
    "transferencia_no_cerrada",
    "resultado_obligatorio_ausente",
)


def _clasificacion(resultado: Mapping[str, Any]) -> tuple[str, str | None]:
    """Devuelve (estado, clasificacion) normalizado y seguro."""
    estado = str(resultado.get("estado_detector") or resultado.get("estado") or "")
    clasificacion = resultado.get("clasificacion")
    if clasificacion not in ("ia_generada", "no_ia"):
        clasificacion = None
    if estado == "evaluada" and clasificacion is None:
        estado = "salida_invalida"
    return estado, clasificacion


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


def _variantes(muestra: Mapping[str, Any]) -> list[str]:
    etiquetas = muestra.get("etiquetas_ia_generada")
    if hasattr(etiquetas, "model_dump"):
        etiquetas = etiquetas.model_dump(exclude_none=True)
    if not isinstance(etiquetas, Mapping):
        return []
    valores = etiquetas.get("variantes")
    if not isinstance(valores, (list, tuple, set)):
        return []
    return sorted({str(v) for v in valores if str(v) in VARIANTES_IA})


def _resultado_de_candidato(
    resultados: list[Mapping[str, Any]], muestras: list[Mapping[str, Any]], candidato: str,
) -> ResultadoCandidatoIAGenerada:
    tp = tn = fp = fn = abst = noeval = fallos = 0
    latencias: list[float] = []
    costo = volumen = 0
    por_categoria: dict[str, dict[str, int]] = {}
    for indice, muestra in enumerate(muestras):
        real = str(muestra.get("categoria") or "")
        resultado = resultados[indice] if indice < len(resultados) else {}
        estado, clasificacion = _clasificacion(resultado)
        latencias.append(float((resultado.get("detalle") or {}).get("duracion_ms", 0.0) or 0.0))
        costo += float(resultado.get("costo_usd", 0.0) or 0.0)
        volumen += int(resultado.get("volumen_bytes", 0) or 0)
        bloque = por_categoria.setdefault(real, {
            "muestras": 0, "evaluadas": 0, "tp": 0, "tn": 0, "fp": 0, "fn": 0,
            "abstenciones": 0, "no_evaluables": 0, "fallos": 0,
        })
        bloque["muestras"] += 1
        es_positiva = real == "ia_generada"
        if estado != "evaluada" or clasificacion is None:
            if estado == "abstencion":
                abst += 1
                bloque["abstenciones"] += 1
            elif estado in ("desactivada", "no_evaluable", "timeout", "servicio_no_disponible"):
                noeval += 1
                bloque["no_evaluables"] += 1
            else:
                fallos += 1
                bloque["fallos"] += 1
            continue
        bloque["evaluadas"] += 1
        predice = clasificacion == "ia_generada"
        if es_positiva and predice:
            tp += 1
            bloque["tp"] += 1
        elif not es_positiva and not predice:
            tn += 1
            bloque["tn"] += 1
        elif not es_positiva and predice:
            fp += 1
            bloque["fp"] += 1
        else:
            fn += 1
            bloque["fn"] += 1
    evaluadas = tp + tn + fp + fn
    total = len(muestras)
    return ResultadoCandidatoIAGenerada(
        candidato=candidato,
        tipo="remoto",
        tp=tp, tn=tn, fp=fp, fn=fn,
        abstenciones=abst, no_evaluables=noeval, fallos=fallos,
        cobertura=round(evaluadas / max(1, total), 6),
        latencias_ms=_latencias(latencias),
        costo_usd=round(costo, 6),
        volumen_bytes=volumen,
        por_categoria=[
            CategoriaIAGenerada(categoria=categoria, **valores)  # type: ignore[arg-type]
            for categoria, valores in sorted(por_categoria.items())
            if categoria in (
                "autentica", "recaptura", "editada", "ia_generada", "duplicada", "adversarial")
        ],
    )


def agregar_benchmark_ia_generada(
    resultados_por_candidato: Mapping[str, Iterable[Mapping[str, Any]]],
    muestras: Iterable[Mapping[str, Any]],
    *,
    servicio: str = SERVICIO_IA_GENERADA,
    revision: str = REVISION_IA_GENERADA,
    origen_dato: str = "real",
    dataset_estado: Any = None,
    dataset_hash: str | None = None,
    hash_esperado: str | None = None,
    particion: str = "test",
    smoke_vigente: bool = False,
    autorizaciones_vigentes: bool = False,
    transferencias_cerradas: bool = False,
) -> ReporteIAGeneradaShadow:
    muestras_lista = [m for m in muestras if isinstance(m, Mapping)]
    resultados: list[ResultadoCandidatoIAGenerada] = []
    for candidato, items in resultados_por_candidato.items():
        resultados.append(
            _resultado_de_candidato([dict(r) for r in items if isinstance(r, Mapping)],
                                    muestras_lista, candidato))
    if not resultados:
        raise ValueError("benchmark_ia_sin_candidatos")

    segmentos: list[SegmentoIAGenerada] = []
    valores_presentes = sorted({
        valor for muestra in muestras_lista for valor in _variantes(muestra)
    })
    for valor in valores_presentes:
        indices = [i for i, m in enumerate(muestras_lista) if valor in _variantes(m)]
        evaluadas = 0
        for candidato, items in resultados_por_candidato.items():
            lista = [dict(r) for r in items if isinstance(r, Mapping)]
            evaluadas = max(evaluadas, sum(
                1 for i in indices
                if i < len(lista) and _clasificacion(lista[i])[0] == "evaluada"
            ))
        segmentos.append(SegmentoIAGenerada(
            eje="variante", valor=valor, muestras=len(indices), evaluadas=evaluadas,
            cobertura=round(evaluadas / max(1, len(indices)), 6),
        ))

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
    if not smoke_vigente:
        causas.append("smoke_ausente")
    if not autorizaciones_vigentes:
        causas.append("autorizacion_ausente")
    if not transferencias_cerradas:
        causas.append("transferencia_no_cerrada")
    if any(candidato.fallos or candidato.no_evaluables for candidato in resultados):
        causas.append("resultado_obligatorio_ausente")
    return ReporteIAGeneradaShadow(
        servicio=servicio, revision=revision, modo="shadow",
        origen_dato=origen_dato if origen_dato in ("real", "simulado") else "simulado",
        resultados=resultados, variantes=segmentos,
        oficialidad="oficial" if not causas else "no_oficial",
        causas_no_oficialidad=list(dict.fromkeys(causas)),
    )


def _medir_candidato(
    candidato: Any, binario: bytes, muestra: Mapping[str, Any], reloj: Callable[[], float],
) -> dict[str, Any]:
    inicio = reloj()
    try:
        if hasattr(candidato, "evaluar"):
            salida = candidato.evaluar(binario, origen_dato=str(muestra.get("origen_dato", "real")))
        elif callable(candidato):
            salida = candidato(binario, muestra)
        else:
            return {"estado_detector": "no_evaluable", "clasificacion": None}
    except Exception:  # noqa: BLE001
        return {"estado_detector": "error_interno", "clasificacion": None}
    if not isinstance(salida, Mapping):
        return {"estado_detector": "salida_invalida", "clasificacion": None}
    salida = dict(salida)
    salida.setdefault("volumen_bytes", len(binario) if not salida.get("cache") else 0)
    salida.setdefault("duracion_ms", max(0.0, (reloj() - inicio) * 1000.0))
    return salida


def ejecutar_benchmark_ia_generada(
    version_id: str,
    candidatos: Mapping[str, Any],
    *,
    muestras: list[dict[str, Any]],
    particion: str = "test",
    cargador_binarios: Callable[[dict[str, Any]], bytes] | None = None,
    dataset_estado: Any = None,
    dataset_hash: str | None = None,
    hash_esperado: str | None = None,
    origen_dato: str = "real",
    smoke_vigente: bool = False,
    autorizaciones_vigentes: bool = False,
    transferencias_cerradas: bool = False,
    reloj: Callable[[], float] = time.monotonic,
) -> ReporteBenchmark:
    """Ejecuta ambos candidatos gobernados y devuelve el reporte saneado."""
    if not version_id:
        raise ValueError("version_id requerido")
    subset = [m for m in muestras if m.get("split") in (None, particion)]
    resultados_por_candidato: dict[str, list[dict[str, Any]]] = {c: [] for c in candidatos}
    for muestra in subset:
        binario = cargador_binarios(muestra) if cargador_binarios else bytes(
            muestra.get("bytes_binario") or b"")
        for nombre, candidato in candidatos.items():
            resultados_por_candidato[nombre].append(
                _medir_candidato(candidato, binario, muestra, reloj))
    bloque = agregar_benchmark_ia_generada(
        resultados_por_candidato, subset,
        origen_dato=origen_dato, dataset_estado=dataset_estado,
        dataset_hash=dataset_hash, hash_esperado=hash_esperado,
        particion=particion, smoke_vigente=smoke_vigente,
        autorizaciones_vigentes=autorizaciones_vigentes,
        transferencias_cerradas=transferencias_cerradas,
    )
    payload = {
        "version": 1,
        "dataset_version": version_id,
        "dataset_hash": dataset_hash or ("0" * 64),
        "particion": particion,
        "semilla": None,
        "fecha": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "estado": "completo" if bloque.oficialidad == "oficial" else "incompleto",
        "mvp": False,
        "candidatos": [],
        "ia_generada_shadow": bloque.model_dump(),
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
    bloque = reporte.ia_generada_shadow
    if bloque is None:
        raise ValueError("reporte_sin_ia_generada_shadow")
    latencias = [c.latencias_ms for c in bloque.resultados]
    p50 = max((l.get("p50", 0.0) for l in latencias), default=0.0)
    p95 = max((l.get("p95", 0.0) for l in latencias), default=0.0)
    payload: dict[str, Any] = {
        "version": 1,
        "ejecutada_en": reporte.fecha,
        "perfil_ejecucion_id": perfil_ejecucion_id,
        "prompt_version": PROMPT_VERSION_IA_GENERADA,
        "dataset": {
            "version": reporte.dataset_version, "hash": reporte.dataset_hash,
            "particion": reporte.particion, "semilla": semilla,
        },
        "origen_dato": bloque.origen_dato,
        "herramienta": {
            "nombre": "pixelguard-benchmark", "version": herramienta_version,
            "commit": commit,
        },
        "mvp": reporte.mvp,
        "estado": reporte.estado,
        "resultados": {
            "fraude": [], "clasificacion": [], "ocr": None,
            "latencias": [{"etapa": "ia_generada", "ejecuciones": sum(
                c.tp + c.tn + c.fp + c.fn for c in bloque.resultados),
                "p50_ms": p50, "p95_ms": p95}],
            "integridad": None, "guardrails": None,
            "cobertura": {
                "corridas_reales": 1 if bloque.origen_dato == "real" else 0,
                "corridas_simuladas": 0 if bloque.origen_dato == "real" else 1,
                "tasa_real": 1.0 if bloque.origen_dato == "real" else 0.0,
            },
            "ia_generada_shadow": bloque.model_dump(mode="json"),
        },
    }
    return payload


__all__ = [
    "CAUSAS_NO_OFICIALIDAD",
    "agregar_benchmark_ia_generada",
    "ejecutar_benchmark_ia_generada",
    "reporte_a_evaluacion_corrida",
]
