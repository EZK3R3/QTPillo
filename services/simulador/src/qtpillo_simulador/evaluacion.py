"""Subcomando `evaluacion`: `generar` un `evaluacion_corrida.v1` simulado y `registrar`lo.

`generar` es puro salvo la resolución opcional del perfil desde la base; produce conteos
sintéticos deterministas por semilla y deriva cada métrica de sus conteos con las mismas
fórmulas que `registrar_evaluacion_corrida()` recomputa (P/R/F1 desde vp/fp/fn, tasas
desde aciertos/muestras, p50 ≤ p95). `registrar` valida con jsonschema y llama a la única
vía de escritura, `public.registrar_evaluacion_corrida(jsonb)`, como `qtpillo_simulador`.
"""

from __future__ import annotations

import hashlib
import json
import random
from datetime import datetime, timezone
from typing import Any

from . import NOMBRE_HERRAMIENTA, VERSION
from .base import Conexion
from .esquemas import validar

CATEGORIAS_FRAUDE = ("autentica", "recaptura", "editada", "ia_generada", "duplicada")
CODIGOS_CNT = ("C.02", "C.03", "C.14", "C.24")
ETAPAS = ("integridad", "exif_gps", "contexto", "duplicados", "recaptura", "ia_generada", "splicing",
          "redaccion", "deteccion", "ocr_placa", "runt", "motor_reglas", "clasificacion_vlm",
          "embeddings", "miniatura", "score")
PARTICIONES = ("train", "valid", "test", "completo")
NOTAS = "Corrida sintética del simulador para desarrollo y pruebas del tablero; no son resultados del reto."


class EvaluacionInvalida(ValueError):
    pass


def _tasa(parte: int, total: int) -> float | None:
    return None if total == 0 else round(parte / total, 6)


def _fecha_iso(fecha: str) -> datetime:
    try:
        instante = datetime.fromisoformat(fecha.replace("Z", "+00:00"))
    except ValueError as exc:
        raise EvaluacionInvalida(f"--fecha no es ISO 8601: {fecha!r}") from exc
    if instante.tzinfo is None:
        instante = instante.replace(tzinfo=timezone.utc)
    return instante.astimezone(timezone.utc)


def hash_dataset_sintetico(semilla: int, corridas: int) -> str:
    """SHA-256 de la lista ordenada de sha256 de muestras sintéticas (misma semántica que el contrato)."""
    muestras = sorted(
        hashlib.sha256(f"qtpillo-simulador:{semilla}:{i}".encode()).hexdigest() for i in range(corridas))
    return hashlib.sha256("\n".join(muestras).encode()).hexdigest()


def generar(*, particion: str, fecha: str, semilla: int, perfil_ejecucion_id: str,
            dataset_version: str | None = None, corridas: int = 45) -> dict[str, Any]:
    """`evaluacion_corrida.v1` coherente con `origen_dato = 'simulado'` fijo."""
    if particion not in PARTICIONES:
        raise EvaluacionInvalida(f"particion {particion!r} fuera de {PARTICIONES}")
    if corridas < 1:
        raise EvaluacionInvalida("corridas debe ser >= 1")
    instante = _fecha_iso(fecha)
    gen = random.Random(":".join((str(semilla), particion, str(corridas))))

    fraude = []
    for categoria in CATEGORIAS_FRAUDE:
        positivos = gen.randint(0, corridas // 3)
        vp = gen.randint(0, positivos)
        fn = positivos - vp
        fp = gen.randint(0, max(0, (corridas - positivos) // 6))
        vn = corridas - positivos - fp
        fraude.append({
            "categoria": categoria, "vp": vp, "fp": fp, "fn": fn, "vn": vn,
            "precision": _tasa(vp, vp + fp), "recall": _tasa(vp, vp + fn),
            "f1": _tasa(2 * vp, 2 * vp + fp + fn),
        })

    clasificacion = []
    for codigo in CODIGOS_CNT:
        muestras = gen.randint(1, max(1, corridas // len(CODIGOS_CNT)))
        aciertos = gen.randint(0, muestras)
        clasificacion.append({"codigo": codigo, "muestras": muestras,
                              "aciertos": aciertos, "accuracy": _tasa(aciertos, muestras)})

    ocr_muestras = gen.randint(1, corridas)
    ocr_aciertos = gen.randint(0, ocr_muestras)
    latencias = []
    total_p50 = 0.0
    total_p95 = 0.0
    for etapa in ETAPAS:
        p50 = round(gen.uniform(5, 900), 1)
        p95 = round(p50 + gen.uniform(0, 1500), 1)
        total_p50 += p50
        total_p95 += p95
        latencias.append({"etapa": etapa, "ejecuciones": corridas, "p50_ms": p50, "p95_ms": p95})
    latencias.append({"etapa": "total", "ejecuciones": corridas,
                      "p50_ms": round(total_p50, 1), "p95_ms": round(total_p95, 1)})

    guard_muestras = gen.randint(1, corridas)
    guard_detectadas = gen.randint(0, guard_muestras)
    guard_desviadas = guard_muestras - guard_detectadas

    payload = {
        "version": 1,
        "ejecutada_en": instante.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "perfil_ejecucion_id": perfil_ejecucion_id,
        "prompt_version": None,
        "dataset": {
            "version": dataset_version or f"ds-{instante:%Y-%m}-v1",
            "hash": hash_dataset_sintetico(semilla, corridas),
            "particion": particion,
            "semilla": semilla,
        },
        "origen_dato": "simulado",
        "herramienta": {"nombre": NOMBRE_HERRAMIENTA, "version": VERSION, "commit": None},
        "mvp": True,
        "estado": "completo",
        "resultados": {
            "fraude": fraude,
            "clasificacion": clasificacion,
            "ocr": {"muestras": ocr_muestras, "aciertos": ocr_aciertos, "exactitud": _tasa(ocr_aciertos, ocr_muestras)},
            "latencias": latencias,
            "integridad": {"reportes": corridas, "integros": corridas, "rupturas": 0, "tasa_integridad": 1},
            "guardrails": {"muestras": guard_muestras, "detectadas": guard_detectadas, "desviadas": guard_desviadas,
                           "tasa_deteccion": _tasa(guard_detectadas, guard_muestras),
                           "tasa_desviacion": _tasa(guard_desviadas, guard_muestras)},
            "cobertura": {"corridas_reales": 0, "corridas_simuladas": corridas, "tasa_real": 0},
        },
        "notas": NOTAS,
    }
    validar(payload, "evaluacion_corrida.v1")
    return payload


def perfil_ultima_corrida_simulada(base: Conexion) -> str | None:
    """[I] Perfil de la última corrida reservada para el simulador que la RLS deja leer."""
    fila = base.fila(
        "select perfil_ejecucion_id::text as perfil from public.analisis "
        "where consumidor = 'simulador' and perfil_ejecucion_id is not null order by creado_en desc limit 1"
    )
    base.rollback()
    return None if fila is None else fila["perfil"]


def registrar(base: Conexion, payload: dict[str, Any]) -> str:
    """Valida el contrato y llama a `registrar_evaluacion_corrida`; devuelve el id (idempotente por sha256)."""
    validar(payload, "evaluacion_corrida.v1")
    if payload.get("origen_dato") != "simulado":
        raise EvaluacionInvalida("el simulador solo registra evaluaciones con origen_dato = 'simulado'")
    try:
        fila = base.fila("select public.registrar_evaluacion_corrida(%s::jsonb) as id",
                         (json.dumps(payload, ensure_ascii=False),))
        base.commit()
    except Exception:
        base.rollback()
        raise
    if not fila or not fila.get("id"):
        raise EvaluacionInvalida("registrar_evaluacion_corrida no devolvió id")
    return str(fila["id"])


__all__ = [
    "CATEGORIAS_FRAUDE", "CODIGOS_CNT", "ETAPAS", "PARTICIONES", "EvaluacionInvalida",
    "hash_dataset_sintetico", "generar", "perfil_ultima_corrida_simulada", "registrar",
]
