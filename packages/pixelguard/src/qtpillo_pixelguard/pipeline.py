"""Composición del cálculo puro y sus etapas; sin red, Storage ni persistencia."""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any, Callable, Optional

from .contratos import (
    ESTADOS_ETAPA,
    ETAPAS_VALIDAS,
    MOTIVOS_OMISION_ETAPA,
    ErrorContractual,
    ResultadoInvalido,
    sanear_texto,
    CorridaIncompleta,
    ErrorCorrida,
    OutcomeCorrida,
    validar_forma_resultado,
)
from .agregacion import agregar
from .score import banda_score, calcular_evidencia


def _ahora_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def evaluar_compuerta(condicion: Any, valores: dict[str, float]) -> bool:
    """Evalúa una compuerta senal_condicion.v1 contra valores ya medidos.

    Sin condición (None/{}) → True (etapa incondicional).
    `cualquiera`: OR de cláusulas; `todas`: AND. Operadores gte/lte/gt/lt/eq.
    Clave ausente en valores → la cláusula es False (no hay dato, no se abre).
    """
    if not condicion:
        return True
    if not isinstance(condicion, dict):
        raise ErrorContractual("compuerta: debe ser objeto")
    grupos = []
    for modo in ("cualquiera", "todas"):
        clausulas = condicion.get(modo)
        if clausulas is None:
            continue
        if not isinstance(clausulas, list) or not clausulas:
            raise ErrorContractual(f"compuerta.{modo}: lista no vacía")
        resultados = []
        for claus in clausulas:
            clave = claus.get("clave")
            operador = claus.get("operador")
            umbral = claus.get("valor")
            if operador not in ("gte", "lte", "gt", "lt", "eq"):
                raise ErrorContractual(f"compuerta: operador {operador!r} inválido")
            if clave not in valores:
                resultados.append(False)
                continue
            v = float(valores[clave])
            u = float(umbral)
            resultados.append(
                (v >= u)
                if operador == "gte"
                else (v <= u)
                if operador == "lte"
                else (v > u)
                if operador == "gt"
                else (v < u)
                if operador == "lt"
                else v == u
            )
        grupos.append(any(resultados) if modo == "cualquiera" else all(resultados))
    if not grupos:
        raise ErrorContractual("compuerta: sin cualquiera/todas")
    return all(grupos)


def construir_registro_etapa(
    etapa: str,
    orden: int,
    estado: str,
    iniciado_en: Optional[str] = None,
    finalizado_en: Optional[str] = None,
    motivo_omision: Optional[str] = None,
    error: Optional[str] = None,
    metricas: Optional[dict[str, Any]] = None,
    senales_omitidas: Optional[list[str]] = None,
) -> dict[str, Any]:
    if etapa not in ETAPAS_VALIDAS:
        raise ResultadoInvalido(f"etapa desconocida: {etapa!r}")
    if estado not in ESTADOS_ETAPA:
        raise ResultadoInvalido(f"etapa {etapa}: estado {estado!r} inválido")
    if not 1 <= orden <= 16:
        raise ResultadoInvalido("etapa.orden: 1..16")
    if estado == "omitida":
        if motivo_omision not in MOTIVOS_OMISION_ETAPA:
            raise ResultadoInvalido(
                f"etapa {etapa}: omitida exige motivo {MOTIVOS_OMISION_ETAPA}"
            )
    elif motivo_omision is not None:
        raise ResultadoInvalido(f"etapa {etapa}: motivo solo si omitida")
    metricas = dict(metricas or {})
    if len(metricas) > 32:
        raise ResultadoInvalido(f"etapa {etapa}: metricas ≤ 32 claves")
    for clave, valor in metricas.items():
        if not clave or not clave[0].islower():
            raise ResultadoInvalido(f"etapa {etapa}: métrica {clave!r} inválida")
        if not isinstance(valor, (int, float, bool, str)) and valor is not None:
            raise ResultadoInvalido(f"etapa {etapa}: métrica {clave!r} debe ser escalar")
        if isinstance(valor, str) and len(valor) > 200:
            raise ResultadoInvalido(f"etapa {etapa}: métrica {clave!r} ≤ 200 chars")
    return {
        "etapa": etapa,
        "orden": orden,
        "estado": estado,
        "iniciado_en": iniciado_en,
        "finalizado_en": finalizado_en,
        "motivo_omision": motivo_omision,
        "error": sanear_texto(error, 2000) if error else None,
        "metricas": metricas,
        "senales_omitidas": list(senales_omitidas or []),
    }


def ejecutar_pipeline(
    perfil: Any,
    ejecutores: dict[str, Callable[[], dict[str, Any]]],
    valores_para_compuertas: Optional[dict[str, float]] = None,
) -> list[dict[str, Any]]:
    """Orden real por perfil.pipeline.etapas; compuertas del perfil; latencias.

    ejecutores: etapa → callable que retorna {"metricas": ..., "senales_omitidas": ...}.
    Si la etapa no tiene ejecutor o su compuerta cierra → `omitida` con motivo
    `sin_sospecha_previa` y sin latencia de modelo. Los fallos del ejecutor →
    `fallido` con error saneado (nunca se convierten en válido).
    """
    valores = dict(valores_para_compuertas or {})
    registros: list[dict[str, Any]] = []
    for orden, etapa in enumerate(perfil.pipeline_etapas, start=1):
        if etapa not in ETAPAS_VALIDAS:
            raise ResultadoInvalido(f"pipeline: etapa desconocida {etapa!r}")
        compuerta = (perfil.compuertas or {}).get(etapa)
        if compuerta is not None and not evaluar_compuerta(compuerta, valores):
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "omitida",
                    iniciado_en=_ahora_iso(), finalizado_en=_ahora_iso(),
                    motivo_omision="sin_sospecha_previa",
                )
            )
            continue
        ejecutor = ejecutores.get(etapa)
        if ejecutor is None:
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "omitida",
                    iniciado_en=_ahora_iso(), finalizado_en=_ahora_iso(),
                    motivo_omision="desactivada_por_configuracion",
                )
            )
            continue
        inicio = _ahora_iso()
        t0 = time.perf_counter()
        try:
            producido = ejecutor() or {}
        except Exception as exc:  # noqa: BLE001 — el fallo se traza, no se propaga
            fin = _ahora_iso()
            latencia = round((time.perf_counter() - t0) * 1000.0, 2)
            registros.append(
                construir_registro_etapa(
                    etapa, orden, "fallido",
                    iniciado_en=inicio, finalizado_en=fin,
                    error=str(exc),
                    metricas={"latencia_modelo_ms": latencia},
                    senales_omitidas=[],
                )
            )
            continue
        fin = _ahora_iso()
        latencia = round((time.perf_counter() - t0) * 1000.0, 2)
        metricas = dict(producido.get("metricas", {}) or {})
        metricas.setdefault("latencia_modelo_ms", latencia)
        registros.append(
            construir_registro_etapa(
                etapa, orden, "ok",
                iniciado_en=inicio, finalizado_en=fin,
                metricas=metricas,
                senales_omitidas=list(producido.get("senales_omitidas", []) or []),
            )
        )
    return registros


def construir_resultado(
    perfil: Any,
    evidencias_calc: list[dict[str, Any]],
    etapas: list[dict[str, Any]],
    *,
    origen_dato: str = "simulado",
) -> dict[str, Any]:
    """Construye y valida el resultado canónico desde datos ya preparados."""
    if origen_dato not in ("real", "simulado"):
        raise ResultadoInvalido("origen_dato: real|simulado")
    ag = agregar(evidencias_calc, perfil)
    resultado = {
        "version": 1,
        "perfil_id": perfil.perfil_id,
        "origen_dato": origen_dato,
        "evidencias": evidencias_calc,
        "agregacion": {
            "metodo": ag["metodo"],
            "promedio": ag["promedio"],
            "divergencia": ag["divergencia"],
            "revision_sugerida": ag["revision_sugerida"],
            "evidencia_determinante_id": ag["evidencia_determinante_id"],
        },
        "score": ag["score"],
        "score_bruto": ag["score_bruto"],
        "decision_umbral": banda_score(ag["score"], perfil.umbral_bajo, perfil.umbral_alto),
        "revision_sugerida": ag["revision_sugerida"],
        "evidencia_determinante_id": ag["evidencia_determinante_id"],
        "probabilidad_plagio": ag["probabilidad_plagio"],
        "probabilidad_fraude": None if not perfil.calibrado else None,
        "etapas": etapas,
        "embeddings": [],
        "artefactos": [],
    }
    validar_forma_resultado(resultado)
    return resultado


def componer_corrida(
    perfil: Any,
    mediciones_por_evidencia: dict[str, list[dict[str, Any]]],
    ejecutores: dict[str, Callable[[], dict[str, Any]]],
    valores_para_compuertas: Optional[dict[str, float]] = None,
    *,
    origen_dato: str = "simulado",
) -> dict[str, Any] | OutcomeCorrida:
    """API pública productiva para componer una corrida preparada.

    En éxito devuelve el resultado canónico. Ante un fallo bloqueante devuelve
    un outcome estructurado sin score ni agregación parcial.
    """
    from .perfil import cargar_perfil

    perfil = cargar_perfil(perfil) if isinstance(perfil, dict) else perfil
    if perfil is None:
        raise ResultadoInvalido("perfil ausente")
    try:
        etapas = ejecutar_pipeline(perfil, ejecutores, valores_para_compuertas)
        calculadas = [
            calcular_evidencia(evidencia_id, mediciones, perfil)
            for evidencia_id, mediciones in mediciones_por_evidencia.items()
        ]
        return construir_resultado(
            perfil, calculadas, etapas, origen_dato=origen_dato
        )
    except CorridaIncompleta as exc:
        return OutcomeCorrida.incompleta(ErrorCorrida(**exc.to_dict()))
