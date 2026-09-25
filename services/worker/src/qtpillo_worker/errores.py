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

# SQLSTATE de `raise exception` en PL/pgSQL: las guardas y triggers de la base
# (senal_valor_ausente, neurocnt_pipeline_no_fijado, score_*_incoherente…). Una
# guarda rechaza la misma fila en cada intento: reintentar solo agota intentos y
# termina `fallido` sin rastro del código. Por eso P0001 es determinístico…
SQLSTATE_GUARDA = "P0001"
# …salvo estas guardas, que describen un estado que otro proceso o el paso del
# tiempo resuelven y que un intento nuevo puede superar:
#  - contexto_calculado_fuera_de_presupuesto: el reintento recalcula el contexto
#    geotemporal con un calculado_en fresco (fuentes externas lentas);
#  - neurocnt_analisis_subtrabajo_pendiente / neurocnt_llamadas_pendientes: el
#    subtrabajo NeuroCNT sigue vivo; el análisis se cierra cuando termine;
#  - neurocnt_posesion_invalida: el lease pasó a otro worker (contención).
CODIGOS_GUARDA_TRANSITORIOS = frozenset({
    "contexto_calculado_fuera_de_presupuesto",
    "neurocnt_analisis_subtrabajo_pendiente",
    "neurocnt_llamadas_pendientes",
    "neurocnt_posesion_invalida",
})
CODIGO_GUARDA_POR_DEFECTO = "guarda_sql_rechazada"
_TOKEN = re.compile(r"(?<![a-z0-9_])([a-z][a-z0-9_]{2,79})(?![a-z0-9_])")
# Convención de las guardas: el mensaje empieza por el código («codigo: detalle»).
_CODIGO_GUARDA = re.compile(r"^\s*([a-z][a-z0-9]*(?:_[a-z0-9]+)+)\s*(?=$|:)")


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

    # Guarda de la base: el código viaja en el ErrorClasificado (y de ahí a
    # marcar_analisis_incompleto / reintentar_analisis) en vez de perderse como
    # un postgres_io genérico.
    if sqlstate == SQLSTATE_GUARDA:
        codigo = codigo_guarda(error)
        return ErrorClasificado(codigo, fase_real, codigo in CODIGOS_GUARDA_TRANSITORIOS)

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


def sqlstate_de(error: BaseException) -> str:
    """SQLSTATE de una excepción de driver, o cadena vacía."""
    return str(
        getattr(error, "sqlstate", None)
        or getattr(error, "pgcode", None)
        or getattr(getattr(error, "diag", None), "sqlstate", "")
        or ""
    )


#: Texto que nunca llega a un log: credenciales, URLs (las firmadas llevan token),
#: cadenas de conexión, correos, placas, documentos o teléfonos y rutas de usuario.
_PATRONES_LOG: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b[a-z][a-z0-9+.-]*://\S+", re.IGNORECASE), "[url]"),
    (re.compile(r"\bBearer\s+\S+", re.IGNORECASE), "Bearer [redactado]"),
    (re.compile(r"\beyJ[\w-]+\.[\w-]+\.[\w-]*"), "[jwt]"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{3,}"), "[redactado]"),
    (re.compile(r"\b(api[_-]?key|apikey|token|secret|password|contrase(?:ñ|n)a)(\s*[=:]\s*)\S+",
                re.IGNORECASE), r"\1\2[redactado]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[correo]"),
    (re.compile(r"\b[A-Z]{3}[- ]?\d{2}[0-9A-Z]\b"), "[placa]"),
    (re.compile(r"\b\d{6,}\b"), "[numero]"),
    (re.compile(r"(?:[A-Za-z]:)?[\\/](?:home|Users)[\\/][^\s\"']*", re.IGNORECASE), "[ruta]"),
)


def sanear_log(texto: object, max_chars: int = 200) -> str:
    """Texto apto para un log: una línea, acotada y sin datos personales ni secretos."""
    limpio = " ".join(str(texto).split())
    for patron, reemplazo in _PATRONES_LOG:
        limpio = patron.sub(reemplazo, limpio)
    return limpio[:max_chars]


def mensaje_diag(error: BaseException, max_chars: int = 200) -> str:
    """Mensaje primario del diagnóstico SQL, saneado y acotado; ``-`` si no hay.

    Solo lee ``diag.message_primary`` (nunca parámetros de la consulta); un mensaje
    de PostgreSQL puede citar el literal rechazado y ``sanear_log`` lo limpia.
    """
    crudo = getattr(getattr(error, "diag", None), "message_primary", None)
    if crudo is None:
        return "-"
    return sanear_log(crudo, max_chars) or "-"


def codigo_guarda(error: BaseException) -> str:
    """Código snake_case con el que empieza el mensaje de una guarda P0001.

    Nunca devuelve texto libre: si el mensaje no sigue la convención se usa
    ``CODIGO_GUARDA_POR_DEFECTO``.
    """
    crudo = getattr(getattr(error, "diag", None), "message_primary", None)
    if crudo is None:
        crudo = str(error).splitlines()[0] if str(error) else ""
    match = _CODIGO_GUARDA.match(str(crudo))
    if not match or len(match.group(1)) > 60:
        return CODIGO_GUARDA_POR_DEFECTO
    return match.group(1)


def describir_error(error: BaseException) -> str:
    """Descripción de un error para logs: clase, SQLSTATE y código, sin mensaje crudo."""
    codigo = getattr(error, "codigo", None)
    codigo_seguro = codigo if isinstance(codigo, str) and _TOKEN.fullmatch(codigo) else "-"
    return "clase={} sqlstate={} codigo={}".format(
        type(error).__name__, sqlstate_de(error) or "-", codigo_seguro)


__all__ = [
    "CODIGOS_DETERMINISTICOS",
    "CODIGOS_GUARDA_TRANSITORIOS",
    "CODIGOS_TRANSITORIOS",
    "CODIGO_GUARDA_POR_DEFECTO",
    "SQLSTATE_GUARDA",
    "EmbeddingStageError",
    "ErrorClasificado",
    "clasificar_error",
    "codigo_guarda",
    "decidir_accion",
    "describir_error",
    "mensaje_diag",
    "sanear_log",
    "sqlstate_de",
    "traducir_error_sql",
]
