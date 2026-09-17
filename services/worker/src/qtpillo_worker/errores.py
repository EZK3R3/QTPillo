"""Política única y segura para clasificar errores del Worker.

La clasificación es deliberadamente independiente de psycopg: los adaptadores
la usan para traducir excepciones SQL y la orquestación la usa para decidir si
reintenta.  El orden es parte del contrato operativo y no debe duplicarse en
los callers.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any


FASES = frozenset({"generacion", "persistencia", "busqueda", "evaluacion"})

# Estos códigos son exactos: nunca se decide por un substring arbitrario.
CODIGOS_DETERMINISTICOS = frozenset({
    "embedding_inmutable",
    "embedding_dimension_invalida",
    "embedding_salida_invalida",
    "embedding_norma_invalida",
    "embedding_modelo_invalido",
    "embedding_revision_invalida",
    "embeddings_cardinalidad_invalida",
    "evidencias_cardinalidad_invalida",
    "embeddings_evidencias_incoherentes",
    "embedding_timeout_invalido",
    "embedding_modelo_perfil_invalido",
    "embedding_evidencia_preactivacion",
    "evidencia_original_inexistente",
    "embedding_activacion_invalida",
    "embedding_origen_inexistente",
    "embedding_busqueda_salida_invalida",
    "senal_bloqueante_no_calculable",
    "senales_insuficientes",
})

CODIGOS_TRANSITORIOS = frozenset({
    "embedding_timeout",
    "embedding_lectura_fallida",
    "embedding_fijacion_fallida",
    "embedding_busqueda_fallida",
    "embedding_inferencia_fallida",
    "postgres_io",
    "storage_io",
})

# SQLSTATEs que indican contención, cancelación de presupuesto o saturación.
SQLSTATES_TRANSITORIOS = frozenset({
    "40001",  # serialization_failure
    "40P01",  # deadlock_detected
    "55P03",  # lock_not_available
    "57014",  # query_canceled / statement_timeout
    "53300",  # too_many_connections
})
_TOKEN = re.compile(r"(?<![a-z0-9_])([a-z][a-z0-9_]{2,79})(?![a-z0-9_])")


@dataclass(frozen=True, slots=True)
class ErrorClasificado(RuntimeError):
    """Envelope sin mensaje crudo, apto para telemetría y decisión operativa."""

    codigo: str
    fase: str
    reintentable: bool
    mensaje: str | None = None

    def __post_init__(self) -> None:
        codigo = self.codigo if self.codigo.isidentifier() else "error_ejecucion"
        fase = self.fase if self.fase in FASES else "generacion"
        object.__setattr__(self, "codigo", codigo)
        object.__setattr__(self, "fase", fase)
        object.__setattr__(self, "reintentable", bool(self.reintentable))
        # Nunca se conserva texto de psycopg, rutas, vectores o credenciales.
        object.__setattr__(self, "mensaje", codigo)
        RuntimeError.__init__(self, codigo)

    @property
    def deterministico(self) -> bool:
        return not self.reintentable


# Alias semántico usado por la orquestación y por tests del envelope histórico.
EmbeddingStageError = ErrorClasificado


def _texto_sql(error: BaseException) -> str:
    diag: Any = getattr(error, "diag", None)
    partes = [
        getattr(diag, "message_primary", None),
        getattr(diag, "message_detail", None),
        getattr(error, "pgerror", None),
        str(error),
    ]
    return " ".join(str(parte) for parte in partes if parte)


def _codigos_exactos(texto: str) -> set[str]:
    return {match.group(1) for match in _TOKEN.finditer(texto)}


def _metadata(error: BaseException) -> tuple[str | None, bool | None]:
    codigo = getattr(error, "codigo", None) or getattr(error, "code", None)
    reintentable = getattr(error, "reintentable", None)
    if reintentable is None and hasattr(error, "deterministico"):
        reintentable = not bool(getattr(error, "deterministico"))
    return (str(codigo) if codigo else None, reintentable)


def clasificar_error(
    error: BaseException,
    *,
    fase: str = "generacion",
    codigo_por_defecto: str = "error_ejecucion",
) -> ErrorClasificado:
    """Aplica la precedencia única: determinístico > transitorio > metadata > I/O."""
    if isinstance(error, ErrorClasificado):
        if error.codigo == "embedding_inmutable":
            return ErrorClasificado(error.codigo, error.fase, False)
        return error

    fase_real = str(getattr(error, "fase", fase))
    texto = _texto_sql(error)
    exactos = _codigos_exactos(texto)
    sqlstate = str(
        getattr(error, "sqlstate", None)
        or getattr(error, "pgcode", None)
        or getattr(getattr(error, "diag", None), "sqlstate", "")
        or ""
    )
    metadata_codigo, metadata_reintentable = _metadata(error)

    # Primero se inspecciona el código SQL/domain exacto, incluso si el objeto
    # de psycopg trae metadata contradictoria (caso embedding_inmutable).
    deterministic = exactos & CODIGOS_DETERMINISTICOS
    if metadata_codigo in CODIGOS_DETERMINISTICOS:
        deterministic.add(metadata_codigo)
    if deterministic:
        codigo = "embedding_inmutable" if "embedding_inmutable" in deterministic else sorted(deterministic)[0]
        return ErrorClasificado(codigo, fase_real, False)

    transient = exactos & CODIGOS_TRANSITORIOS
    if metadata_codigo in CODIGOS_TRANSITORIOS:
        transient.add(metadata_codigo)
    if sqlstate in SQLSTATES_TRANSITORIOS:
        transient.add("postgres_io")
    if transient:
        codigo = sorted(transient)[0]
        return ErrorClasificado(codigo, fase_real, True)

    # Solo después de códigos SQL conocidos se acepta la metadata del adapter.
    if metadata_codigo and metadata_codigo.isidentifier():
        return ErrorClasificado(
            metadata_codigo,
            fase_real,
            True if metadata_reintentable is None else bool(metadata_reintentable),
        )

    return ErrorClasificado(codigo_por_defecto, fase_real, True)


def traducir_error_sql(
    error: BaseException,
    *,
    fase: str = "persistencia",
    codigo_por_defecto: str = "postgres_io",
) -> ErrorClasificado:
    """Traduce una excepción del adaptador sin filtrar diagnóstico SQL crudo."""
    return clasificar_error(error, fase=fase, codigo_por_defecto=codigo_por_defecto)


def decidir_accion(error: BaseException) -> str:
    """Devuelve la acción operativa a partir de la misma política."""
    clasificado = clasificar_error(error)
    return "reintentar_analisis" if clasificado.reintentable else "marcar_analisis_incompleto"


__all__ = [
    "CODIGOS_DETERMINISTICOS",
    "CODIGOS_TRANSITORIOS",
    "EmbeddingStageError",
    "ErrorClasificado",
    "clasificar_error",
    "decidir_accion",
    "traducir_error_sql",
]
