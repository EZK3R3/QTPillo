"""Validación y fase pura de embeddings CA5.

El módulo deliberadamente no importa librerías de imagen, torch, red ni
persistencia. El productor recibe bytes ya cargados y devuelve únicamente
huellas; el Worker es responsable de fijarlas durablemente.
"""

from __future__ import annotations

import math
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from typing import Any, Callable

from .contratos import EmbeddingResultado, ResultadoInvalido, validar_uuid

DIMENSION_EMBEDDING = 768
TOLERANCIA_NORMA = 1e-5
MAX_EVIDENCIAS = 3


class EmbeddingError(ResultadoInvalido):
    """Salida de embedding inválida o incompatible con el perfil."""

    _DETERMINISTIC_CODES = frozenset({
        "embedding_cardinalidad_invalida",
        "evidencias_cardinalidad_invalida",
        "embedding_dimension_invalida",
        "embedding_salida_invalida",
        "embedding_norma_invalida",
        "embedding_modelo_invalido",
        "embedding_revision_invalida",
        "embeddings_evidencias_incoherentes",
        "embedding_timeout_invalido",
        "embedding_inmutable",
    })

    def __init__(
        self,
        message: str,
        *,
        codigo: str | None = None,
        fase: str = "generacion",
        reintentable: bool | None = None,
    ):
        parsed_codigo = codigo or message.split(":", 1)[0]
        self.codigo = parsed_codigo if parsed_codigo.isidentifier() else "embedding_error"
        self.fase = fase if fase in {"generacion", "persistencia", "busqueda", "evaluacion"} else "generacion"
        self.reintentable = (
            self.codigo not in self._DETERMINISTIC_CODES
            if reintentable is None else bool(reintentable)
        )
        # Keep the exception and every downstream log free of producer details.
        self.mensaje = self.codigo
        self.deterministico = not self.reintentable
        super().__init__(self.mensaje)


class EmbeddingTimeout(EmbeddingError):
    """El productor no respondió dentro del presupuesto de la fase."""

    def __init__(self, message: str):
        super().__init__(message, codigo="embedding_timeout", reintentable=True)
        self.codigo = "embedding_timeout"
        self.deterministico = False


def _error_de_productor(exc: Exception) -> EmbeddingError:
    """Normaliza solo el envelope, conservando código/fase/reintentabilidad."""
    codigo = getattr(exc, "codigo", None)
    fase = getattr(exc, "fase", "generacion")
    reintentable = getattr(exc, "reintentable", None)
    if reintentable is None and hasattr(exc, "deterministico"):
        reintentable = not bool(getattr(exc, "deterministico"))
    return EmbeddingError(
        str(codigo or "embedding_productor_fallido"),
        codigo=str(codigo or "embedding_productor_fallido"),
        fase=str(fase),
        reintentable=True if reintentable is None else bool(reintentable),
    )


def validar_vector_embedding(vector: Any) -> list[float]:
    """Valida dimensión, finitud y normalización L2 sin tocar recursos externos."""
    if not isinstance(vector, (list, tuple)) or len(vector) != DIMENSION_EMBEDDING:
        raise EmbeddingError("embedding_dimension_invalida: se esperan 768 valores")
    if any(isinstance(value, bool) or not isinstance(value, (int, float)) for value in vector):
        raise EmbeddingError("embedding_salida_invalida: valores no numéricos")
    valores = [float(value) for value in vector]
    if any(not math.isfinite(value) for value in valores):
        raise EmbeddingError("embedding_salida_invalida: valores no finitos")
    norma = math.sqrt(sum(value * value for value in valores))
    if not math.isfinite(norma) or abs(norma - 1.0) > TOLERANCIA_NORMA:
        raise EmbeddingError("embedding_norma_invalida: se espera norma L2 1")
    return valores


def validar_embedding(
    embedding: Any,
    *,
    modelo_id: str | None = None,
    revision_modelo: str | None = None,
) -> dict[str, Any]:
    """Valida y normaliza un registro de embedding interno."""
    if not isinstance(embedding, dict):
        raise EmbeddingError("embedding_salida_invalida: registro debe ser objeto")
    evidencia_id = embedding.get("evidencia_id")
    modelo = embedding.get("modelo_id", modelo_id)
    revision = embedding.get("revision_modelo", revision_modelo)
    validar_uuid(evidencia_id, "evidencia_id")
    if modelo_id is not None and modelo != modelo_id:
        raise EmbeddingError("embedding_modelo_invalido: modelo distinto al perfil")
    validar_uuid(modelo, "modelo_id")
    if not isinstance(revision, str) or not revision.strip():
        raise EmbeddingError("embedding_revision_invalida: revisión vacía")
    if revision_modelo is not None and revision != revision_modelo:
        raise EmbeddingError("embedding_revision_invalida: revisión distinta al perfil")
    return {
        "evidencia_id": evidencia_id,
        "modelo_id": modelo,
        "revision_modelo": revision,
        "embedding": validar_vector_embedding(embedding.get("embedding")),
    }


def validar_embeddings(
    embeddings: Any,
    evidencia_ids: list[str] | tuple[str, ...],
    *,
    modelo_id: str,
    revision_modelo: str,
) -> list[dict[str, Any]]:
    """Valida el conjunto completo y exige exactamente una huella por evidencia."""
    if not isinstance(embeddings, list) or not 1 <= len(embeddings) <= MAX_EVIDENCIAS:
        raise EmbeddingError("embeddings_cardinalidad_invalida: se esperan 1..3")
    esperadas = list(evidencia_ids)
    if not 1 <= len(esperadas) <= MAX_EVIDENCIAS:
        raise EmbeddingError("evidencias_cardinalidad_invalida: se esperan 1..3")
    if len(embeddings) != len(esperadas):
        raise EmbeddingError("embeddings_cardinalidad_invalida: falta una evidencia")
    salida = [
        validar_embedding(item, modelo_id=modelo_id, revision_modelo=revision_modelo)
        for item in embeddings
    ]
    ids = [item["evidencia_id"] for item in salida]
    if ids != esperadas or len(set(ids)) != len(ids):
        raise EmbeddingError("embeddings_evidencias_incoherentes")
    # Constructing the public model keeps this validator aligned with the DTO.
    for item in salida:
        EmbeddingResultado.model_validate(item)
    return salida


def ejecutar_fase_embeddings(
    contextos_por_evidencia: dict[str, dict[str, Any]],
    productor: Callable[[dict[str, dict[str, Any]]], Any],
    *,
    modelo_id: str,
    revision_modelo: str,
    timeout_ms: int,
) -> dict[str, Any]:
    """Genera embeddings una sola vez, sin persistencia ni consultas.

    Un resultado tardío se descarta. El productor debe ser side-effect-free: la
    función no expone ningún resultado tardío al llamador.
    """
    ids = list(contextos_por_evidencia)
    if not 1 <= len(ids) <= MAX_EVIDENCIAS:
        raise EmbeddingError("evidencias_cardinalidad_invalida: se esperan 1..3")
    if not isinstance(timeout_ms, int) or isinstance(timeout_ms, bool) or timeout_ms <= 0:
        raise EmbeddingError("embedding_timeout_invalido")
    inicio = time.monotonic()
    executor = ThreadPoolExecutor(max_workers=1)
    future = executor.submit(productor, contextos_por_evidencia)
    try:
        producido = future.result(timeout=timeout_ms / 1000.0)
    except TimeoutError as exc:
        future.cancel()
        raise EmbeddingTimeout("timeout de generación de embeddings") from exc
    except Exception as exc:  # noqa: BLE001
        if isinstance(exc, EmbeddingTimeout):
            raise
        if isinstance(exc, EmbeddingError):
            raise
        raise _error_de_productor(exc) from exc
    finally:
        # Never wait for a tardy model thread; it cannot publish or persist data.
        executor.shutdown(wait=False, cancel_futures=True)
    if isinstance(producido, dict):
        producido = producido.get("embeddings")
    salida = validar_embeddings(
        producido, ids, modelo_id=modelo_id, revision_modelo=revision_modelo,
    )
    return {
        "embeddings": salida,
        "metricas": {"embeddings_generados": len(salida),
                     "latencia_generacion_ms": round((time.monotonic() - inicio) * 1000, 2)},
        "etapa": "embeddings",
        "reutilizado": False,
    }


generar_embeddings = ejecutar_fase_embeddings

__all__ = [
    "DIMENSION_EMBEDDING", "EmbeddingError", "EmbeddingTimeout",
    "validar_vector_embedding", "validar_embedding", "validar_embeddings",
    "ejecutar_fase_embeddings", "generar_embeddings",
]
