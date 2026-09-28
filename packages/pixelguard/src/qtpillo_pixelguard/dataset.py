"""Contratos Pydantic del dataset privado y benchmark reproducible de PixelGuard.

Módulo PURO: sin DB, sin Storage, sin red, sin secretos. Define las formas con las
que el resto del sistema habla del corpus y del benchmark:

- `DeclaracionMuestra`: la línea de un manifiesto (CSV o JSON) que describe UN
  archivo que el corpus espera incorporar.
- `EstadoCorpus`: el estado observable de una versión, lo que retorna
  `dataset_estado_corpus` en SQL y lo que los tests consumen como verdad
  contractual.
- `MetricasCandidato`: métricas agregadas de UN candidato en UNA corrida sobre
  una versión.
- `ReporteBenchmark`: el reporte canónico de la corrida (alineado a
  `benchmark_reporte.v1.json`).
- `AutorizacionProveedor`: autorización de un proveedor remoto (alineado a
  `proveedor_remoto_autorizacion.v1.json`).
- `RetiroRecord`: registro no reversible de un retiro coordinado.

Los modelos son contrato público de frontera: cualquier default oculto o byte
adicional rompe el invariante "el reporte describe el AGREGADO, no la evidencia".
"""

from __future__ import annotations

import re
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, StrictStr, field_validator, model_validator

from .contratos import (
    ErrorContractual,
    sanear_texto,
    validar_detalle_seguro,
)

# Categorías obligatorias del dataset privado (alineadas con public.categoria_muestra).
CATEGORIAS_MUESTRA: tuple[str, ...] = (
    "autentica",
    "recaptura",
    "editada",
    "ia_generada",
    "duplicada",
    "adversarial",
)

# Particiones operativas (el reporte también admite "completo" como agregado;
# cf. contrato benchmark_reporte.v1.json).
PARTICIONES_VALIDAS: tuple[str, ...] = ("train", "valid", "test")

ESTADOS_VERSION: tuple[str, ...] = ("borrador", "validado", "activo", "retirado")
ORIGENES_CAPTURA: tuple[str, ...] = ("live", "galeria", "desconocido")

# Variantes de captura/edición admitidas para segmentar el benchmark IA. El
# conjunto es cerrado: una variante desconocida no se inventa ni se agrega como
# segmento silencioso.
VARIANTES_IA: tuple[str, ...] = (
    "recompresion",
    "redimensionado",
    "edicion_convencional",
    "recaptura",
)

# Variantes cerradas de la generación controlada de splicing/copy-move (CA9).
VARIANTES_SPLICING: tuple[str, ...] = (
    "sin_variante",
    "recompresion_jpeg_q85",
    "redimensionado_075",
    "recorte_centrado_090",
)

# Categorías de manipulación local medidas. `edicion_sitio` (placa repintada
# sobre la misma zona) se reporta como categoría propia y honesta: nunca se
# re-etiqueta ni se mezcla con pegado/clonado.
TIPOS_SPLICING: tuple[str, ...] = ("splicing", "copy_move", "edicion_sitio")
METODO_GENERACION_SPLICING = "splicing-controlado.v1"
# La edición en el sitio es manual y real: no la produce un generador, así que
# declara su propio literal de procedencia (semilla 0 = sin generador).
METODO_EDICION_SITIO_MANUAL = "edicion-sitio-manual.v1"
SERVICIO_SPLICING_CATNET = "splicing-catnet"

CANDIDATOS_IA_GENERADA: tuple[str, ...] = (
    "innti-dev",
    "deepseek-v4-flash-vision-exp",
)

SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


# ---------------------------------------------------------------------------
# Errores del dataset (jerarquía bajo ErrorContractual para que el motor los
# registre por igual que los demás).
# ---------------------------------------------------------------------------


class DatasetError(ErrorContractual):
    """Base de errores contractuales del dataset privado."""


class VersionIncompleta(DatasetError):
    """La versión consultada no cumple los requisitos (esperando corpus)."""


class MuestraInvalida(DatasetError):
    """Una muestra no cumple sha256 / categoría / split / licencia / fuente."""


class TransferenciaNoAutorizada(DatasetError):
    """Se intentó una transferencia sin proveedor autorizado o fuera de límites."""


class RetiroIncompleto(DatasetError):
    """Un derivado no se pudo eliminar: el retiro queda incompleto."""


class CorpusNoAccesible(DatasetError):
    """El bucket privado no está disponible: el benchmark no puede correr."""


# ---------------------------------------------------------------------------
# DeclaracionMuestra — la fila del manifiesto
# ---------------------------------------------------------------------------


class DeclaracionMuestra(BaseModel):
    """Una declaración de muestra: cómo se incorpora al corpus una imagen.

    model_config extra=forbid cierra el dominio: no se acepta 'evidencia_id',
    'placa' fuera del campo placa_esperada ni 'coordenadas' en `notas`. La
    declaración NO contiene bytes ni rutas: describe cómo se incorpora, no la
    muestra ya incorporada (la fila efectiva vive en `public.dataset_muestras`).
    """

    model_config = ConfigDict(extra="forbid")

    nombre_archivo: StrictStr = Field(min_length=1, max_length=200)
    categoria: Literal[
        "autentica", "recaptura", "editada", "ia_generada", "duplicada", "adversarial"
    ]
    etiqueta_fraude: StrictBool
    etiqueta_plagio: StrictBool = False
    generador: Optional[StrictStr] = Field(default=None, max_length=80)
    codigo_esperado: Optional[StrictStr] = Field(default=None, max_length=20)
    literal_esperado: Optional[StrictStr] = Field(default=None, max_length=120)
    placa_esperada: Optional[StrictStr] = Field(default=None, max_length=8)
    licencia: StrictStr = Field(min_length=1, max_length=40)
    fuente: Optional[StrictStr] = Field(default=None, max_length=120)
    origen_captura: Literal["live", "galeria", "desconocido"] = "desconocido"
    dataset_version: StrictStr = Field(
        min_length=1, max_length=40,
        pattern=r"^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$",
    )
    split: Literal["train", "valid", "test"]
    sha256: Optional[StrictStr] = Field(default=None, max_length=64)
    notas: Optional[StrictStr] = Field(default=None, max_length=500)
    etiquetas_recaptura: Optional["EtiquetasRecaptura"] = None
    etiquetas_splicing: Optional["EtiquetasSplicing"] = None
    variantes: list[StrictStr] = Field(default_factory=list, max_length=4)

    @field_validator("categoria")
    @classmethod
    def _validar_categoria(cls, value: str) -> str:
        if value not in CATEGORIAS_MUESTRA:
            raise ValueError(f"categoria debe estar en {CATEGORIAS_MUESTRA}")
        return value

    @field_validator("split")
    @classmethod
    def _validar_split(cls, value: str) -> str:
        if value not in PARTICIONES_VALIDAS:
            raise ValueError(f"split debe estar en {PARTICIONES_VALIDAS}")
        return value

    @field_validator("sha256")
    @classmethod
    def _validar_sha(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        if not SHA256_RE.match(value):
            raise ValueError("sha256 debe coincidir con ^[0-9a-f]{64}$")
        return value

    @field_validator("notas")
    @classmethod
    def _saneado_notas(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return sanear_texto(value, max_chars=500)

    @field_validator("variantes")
    @classmethod
    def _variantes_cerradas(cls, value: list[str]) -> list[str]:
        invalidas = [item for item in value if item not in VARIANTES_IA]
        if invalidas:
            raise ValueError(
                f"variantes debe estar en {VARIANTES_IA}: {invalidas}"
            )
        if len(set(value)) != len(value):
            raise ValueError("variantes no puede tener duplicados")
        return list(value)

    @model_validator(mode="after")
    def _splicing_coherente(self) -> "DeclaracionMuestra":
        """Una auténtica no declara zona; una editada con splicing la describe completa."""
        etiquetas = self.etiquetas_splicing
        if etiquetas is None:
            return self
        if self.categoria == "autentica":
            raise ValueError("autentica no puede llevar etiquetas_splicing (zona)")
        if self.categoria != "editada":
            raise ValueError("etiquetas_splicing solo aplica a categoria editada")
        return self


class EtiquetasRecaptura(BaseModel):
    """Etiquetas opcionales y cerradas para segmentar el benchmark CA7."""

    model_config = ConfigDict(extra="forbid")

    dispositivo_captura: Optional[StrictStr] = Field(default=None, max_length=80)
    tipo_pantalla: Optional[StrictStr] = Field(default=None, max_length=80)
    resolucion: Optional[StrictStr] = Field(default=None, max_length=40)
    iluminacion: Optional[StrictStr] = Field(default=None, max_length=80)
    artefactos: list[StrictStr] = Field(default_factory=list, max_length=12)
    variante: Optional[StrictStr] = Field(default=None, max_length=80)

    @field_validator(
        "dispositivo_captura", "tipo_pantalla", "resolucion",
        "iluminacion", "variante",
    )
    @classmethod
    def _sanear_etiqueta(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return sanear_texto(value, max_chars=80).strip() or None

    @field_validator("artefactos")
    @classmethod
    def _sanear_artefactos(cls, value: list[str]) -> list[str]:
        saneados = [sanear_texto(item, max_chars=80).strip() for item in value]
        saneados = [item for item in saneados if item]
        if len(set(saneados)) != len(saneados):
            raise ValueError("artefactos no puede tener duplicados")
        return saneados


# ---------------------------------------------------------------------------
# EstadoCorpus — salida de la función pública dataset_estado_corpus()
# ---------------------------------------------------------------------------


class EstadoCorpus(BaseModel):
    """Estado observable del corpus respecto a una versión."""

    model_config = ConfigDict(extra="forbid")

    estado: Literal["esperando_corpus", "listo", "incompleto"]
    cantidad_esperada: StrictInt = Field(ge=0)
    cantidad_encontrada: StrictInt = Field(ge=0)
    cantidad_valida: StrictInt = Field(ge=0)
    cantidad_excluida: StrictInt = Field(ge=0)
    categorias_incompletas: list[StrictStr] = Field(default_factory=list)
    particiones_incompletas: list[StrictStr] = Field(default_factory=list)
    declaraciones_faltantes: list[StrictStr] = Field(default_factory=list)
    referencia_validacion: Optional[StrictStr] = None

    @classmethod
    def esperando(cls, cantidad_objetivo: int = 45) -> "EstadoCorpus":
        """Construye el estado de partida: corpus aún no incorporado."""
        return cls(
            estado="esperando_corpus",
            cantidad_esperada=cantidad_objetivo,
            cantidad_encontrada=0,
            cantidad_valida=0,
            cantidad_excluida=0,
            categorias_incompletas=list(CATEGORIAS_MUESTRA),
            particiones_incompletas=list(PARTICIONES_VALIDAS),
            declaraciones_faltantes=list(CATEGORIAS_MUESTRA),
            referencia_validacion=None,
        )


# ---------------------------------------------------------------------------
# MetricasCandidato — métricas por candidato en una corrida
# ---------------------------------------------------------------------------


class MetricasCandidato(BaseModel):
    """Métricas agregadas de UN candidato evaluado sobre UNA versión/partición."""

    model_config = ConfigDict(extra="forbid")

    nombre: StrictStr = Field(min_length=1, max_length=120)
    tipo: Literal["local", "remoto"]
    por_categoria: list[dict[str, Any]] = Field(default_factory=list)
    muestras_procesadas: StrictInt = Field(ge=0)
    muestras_excluidas: StrictInt = Field(ge=0)
    muestras_sin_resultado: StrictInt = Field(ge=0)
    aciertos: StrictInt = Field(ge=0)
    falsos_positivos: StrictInt = Field(ge=0)
    falsos_negativos: StrictInt = Field(ge=0)
    precision: StrictFloat = Field(ge=0, le=1)
    recall: StrictFloat = Field(ge=0, le=1)
    f1: Optional[StrictFloat] = Field(default=None, ge=0, le=1)
    fp_autenticas: StrictInt = Field(ge=0)
    abstenciones: StrictInt = Field(ge=0)
    errores: StrictInt = Field(ge=0)
    cobertura_efectiva: StrictFloat = Field(ge=0, le=1)
    tiempos_p50_ms: StrictFloat = Field(ge=0)
    tiempos_p95_ms: StrictFloat = Field(ge=0)
    costo_usd: StrictFloat = Field(ge=0)


class CorteRecaptura(BaseModel):
    """Matriz binaria de un corte de reporte, sin identificadores de muestras."""

    model_config = ConfigDict(extra="forbid")

    corte: StrictFloat = Field(ge=0, le=1)
    tp: StrictInt = Field(ge=0)
    fp: StrictInt = Field(ge=0)
    fn: StrictInt = Field(ge=0)
    tn: StrictInt = Field(ge=0)
    abstenciones: StrictInt = Field(ge=0)
    no_evaluables: StrictInt = Field(ge=0)
    fallos: StrictInt = Field(ge=0)
    cobertura: StrictFloat = Field(ge=0, le=1)


class SegmentoRecaptura(BaseModel):
    """Métrica agregada de un eje de etiquetas presente en el corpus."""

    model_config = ConfigDict(extra="forbid")

    eje: StrictStr = Field(min_length=1, max_length=40)
    valor: StrictStr = Field(min_length=1, max_length=80)
    muestras: StrictInt = Field(ge=0)
    evaluadas: StrictInt = Field(ge=0)
    cobertura: StrictFloat = Field(ge=0, le=1)


class ReporteRecapturaShadow(BaseModel):
    """Bloque agregado del benchmark específico de recaptura."""

    model_config = ConfigDict(extra="forbid")

    modelo_id: StrictStr = Field(min_length=1, max_length=120)
    revision: StrictStr = Field(min_length=1, max_length=120)
    modo: Literal["shadow"] = "shadow"
    origen_dato: Literal["real", "simulado"]
    cortes: list[CorteRecaptura]
    corte_reporte: StrictFloat = Field(ge=0, le=1)
    cobertura: StrictFloat = Field(ge=0, le=1)
    latencias_ms: dict[str, StrictFloat] = Field(default_factory=dict)
    segmentos: list[SegmentoRecaptura] = Field(default_factory=list)
    muestras_esperadas: StrictInt = Field(ge=0)
    muestras_evaluadas: StrictInt = Field(ge=0)
    oficialidad: Literal["oficial", "no_oficial"]
    causas_no_oficialidad: list[StrictStr] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# ReporteBenchmark y ResultadoBenchmark (alias canónico)
# ---------------------------------------------------------------------------


class EtiquetasIAGenerada(BaseModel):
    """Etiquetas opcionales y cerradas para segmentar el benchmark IA generada.

    No admiten texto libre del modelo ni rutas: solo metadatos generales que el
    operador declara en el manifiesto.
    """

    model_config = ConfigDict(extra="forbid")

    generador: Optional[StrictStr] = Field(default=None, max_length=80)
    variante: Optional[StrictStr] = Field(default=None, max_length=80)
    procedencia: Optional[StrictStr] = Field(default=None, max_length=80)

    @field_validator("generador", "variante", "procedencia")
    @classmethod
    def _sanear_etiqueta(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return sanear_texto(value, max_chars=80).strip() or None


class CategoriaIAGenerada(BaseModel):
    """Desglose por categoría del dataset para UN candidato de IA generada."""

    model_config = ConfigDict(extra="forbid")

    categoria: Literal[
        "autentica", "recaptura", "editada", "ia_generada", "duplicada", "adversarial"
    ]
    muestras: StrictInt = Field(ge=0)
    evaluadas: StrictInt = Field(ge=0)
    tp: StrictInt = Field(ge=0)
    tn: StrictInt = Field(ge=0)
    fp: StrictInt = Field(ge=0)
    fn: StrictInt = Field(ge=0)
    abstenciones: StrictInt = Field(ge=0)
    no_evaluables: StrictInt = Field(ge=0)
    fallos: StrictInt = Field(ge=0)


class ResultadoCandidatoIAGenerada(BaseModel):
    """Métricas agregadas de UN candidato de IA generada, sin umbral local."""

    model_config = ConfigDict(extra="forbid")

    candidato: StrictStr = Field(min_length=1, max_length=120)
    tipo: Literal["local", "remoto"]
    tp: StrictInt = Field(ge=0)
    tn: StrictInt = Field(ge=0)
    fp: StrictInt = Field(ge=0)
    fn: StrictInt = Field(ge=0)
    abstenciones: StrictInt = Field(ge=0)
    no_evaluables: StrictInt = Field(ge=0)
    fallos: StrictInt = Field(ge=0)
    cobertura: StrictFloat = Field(ge=0, le=1)
    latencias_ms: dict[str, StrictFloat] = Field(default_factory=dict)
    costo_usd: StrictFloat = Field(ge=0)
    volumen_bytes: StrictInt = Field(ge=0)
    por_categoria: list[CategoriaIAGenerada] = Field(default_factory=list)


class SegmentoIAGenerada(BaseModel):
    """Métrica agregada de un eje de variantes presente en el corpus."""

    model_config = ConfigDict(extra="forbid")

    eje: StrictStr = Field(min_length=1, max_length=40)
    valor: StrictStr = Field(min_length=1, max_length=80)
    muestras: StrictInt = Field(ge=0)
    evaluadas: StrictInt = Field(ge=0)
    cobertura: StrictFloat = Field(ge=0, le=1)


class ReporteIAGeneradaShadow(BaseModel):
    """Bloque agregado del benchmark gobernado de IA generada en shadow."""

    model_config = ConfigDict(extra="forbid")

    servicio: StrictStr = Field(min_length=1, max_length=120)
    revision: StrictStr = Field(min_length=1, max_length=120)
    modo: Literal["shadow"] = "shadow"
    origen_dato: Literal["real", "simulado"]
    resultados: list[ResultadoCandidatoIAGenerada] = Field(min_length=1)
    variantes: list[SegmentoIAGenerada] = Field(default_factory=list)
    oficialidad: Literal["oficial", "no_oficial"]
    causas_no_oficialidad: list[StrictStr] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Splicing / copy-move — etiquetas controladas y benchmark gobernado (CA9)
# ---------------------------------------------------------------------------


class ZonaNormalizada(BaseModel):
    """Rectángulo normalizado [0,1] de la zona manipulada."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    x: StrictFloat = Field(ge=0, le=1)
    y: StrictFloat = Field(ge=0, le=1)
    ancho: StrictFloat = Field(gt=0, le=1)
    alto: StrictFloat = Field(gt=0, le=1)

    @model_validator(mode="after")
    def _dentro_del_marco(self) -> "ZonaNormalizada":
        if self.x + self.ancho > 1 + 1e-9 or self.y + self.alto > 1 + 1e-9:
            raise ValueError("zona debe quedar dentro de [0,1]x[0,1]")
        return self


class EtiquetasSplicing(BaseModel):
    """Verdad de referencia reproducible de una manipulación local generada.

    La semilla y el método fijan la reproducibilidad; la zona es un rectángulo
    normalizado (nunca coordenadas de píxeles ni rutas). Las manipulaciones
    generadas se marcan `simulado` y no producen métricas oficiales por sí solas.

    `edicion_sitio` describe una modificación real sobre la misma zona (placa
    repintada, sin material de otra imagen): su método es
    ``edicion-sitio-manual.v1``, es siempre ``real``, sin variante y sin
    generador (``semilla=0``). No se mezcla con pegado/clonado.
    """

    model_config = ConfigDict(extra="forbid")

    tipo: Literal["splicing", "copy_move", "edicion_sitio"]
    metodo: Literal["splicing-controlado.v1", "edicion-sitio-manual.v1"] = (
        METODO_GENERACION_SPLICING
    )
    semilla: StrictInt = Field(ge=0)
    zona: ZonaNormalizada
    variante: Literal[
        "sin_variante", "recompresion_jpeg_q85", "redimensionado_075", "recorte_centrado_090"
    ] = "sin_variante"
    origen_dato: Literal["real", "simulado"] = "simulado"
    sha256_objetivo: Optional[StrictStr] = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    sha256_fuente: Optional[StrictStr] = Field(default=None, pattern=r"^[0-9a-f]{64}$")

    @model_validator(mode="after")
    def _metodo_coherente(self) -> "EtiquetasSplicing":
        """El tipo fija el método y la procedencia; no se admite combinación mixta."""
        if self.tipo == "edicion_sitio":
            if self.metodo != METODO_EDICION_SITIO_MANUAL:
                raise ValueError(
                    "edicion_sitio exige metodo edicion-sitio-manual.v1"
                )
            if self.variante != "sin_variante":
                raise ValueError("edicion_sitio exige variante sin_variante")
            if self.origen_dato != "real":
                raise ValueError("edicion_sitio exige origen_dato real")
            if self.semilla != 0:
                raise ValueError("edicion_sitio exige semilla 0 (manual sin generador)")
        elif self.metodo != METODO_GENERACION_SPLICING:
            raise ValueError(
                "splicing/copy_move exigen metodo splicing-controlado.v1"
            )
        return self


class CandidatoExcluido(BaseModel):
    """Candidato de benchmark excluido por causa gobernada y estable."""

    model_config = ConfigDict(extra="forbid")

    candidato: Literal["turbolens", "splicing-trufor"]
    causa: Literal[
        "terminos_no_verificados",
        "autorizacion_ausente",
        "aceptacion_pendiente",
        "adaptador_no_disponible",
        "licencia_no_aprobada",
    ]


class LocalizacionSplicing(BaseModel):
    """Cobertura y acuerdo de localización del mapa forense contra la zona."""

    model_config = ConfigDict(extra="forbid")

    muestras_con_mapa: StrictInt = Field(ge=0)
    muestras_con_zona: StrictInt = Field(ge=0)
    cobertura_mapa: StrictFloat = Field(ge=0, le=1)
    iou_media: Optional[StrictFloat] = Field(default=None, ge=0, le=1)
    iou_p50: Optional[StrictFloat] = Field(default=None, ge=0, le=1)


class CategoriaSplicing(BaseModel):
    """Desglose por categoría forense (autentica/splicing/copy_move/edicion_sitio).

    Una fila con ``muestras==0`` y ``evaluadas==0`` declara un caso no medido;
    nunca se omite en silencio.
    """

    model_config = ConfigDict(extra="forbid")

    categoria: Literal["autentica", "splicing", "copy_move", "edicion_sitio"]
    muestras: StrictInt = Field(ge=0)
    evaluadas: StrictInt = Field(ge=0)
    tp: StrictInt = Field(ge=0)
    tn: StrictInt = Field(ge=0)
    fp: StrictInt = Field(ge=0)
    fn: StrictInt = Field(ge=0)
    abstenciones: StrictInt = Field(ge=0)
    no_evaluables: StrictInt = Field(ge=0)
    fallos: StrictInt = Field(ge=0)


class ResultadoCandidatoSplicing(BaseModel):
    """Métricas agregadas de UN candidato de splicing en un corte técnico fijo."""

    model_config = ConfigDict(extra="forbid")

    candidato: StrictStr = Field(min_length=1, max_length=120)
    tipo: Literal["local", "remoto"]
    corte_evaluacion: Literal[0.5] = 0.5
    tp: StrictInt = Field(ge=0)
    tn: StrictInt = Field(ge=0)
    fp: StrictInt = Field(ge=0)
    fn: StrictInt = Field(ge=0)
    abstenciones: StrictInt = Field(ge=0)
    no_evaluables: StrictInt = Field(ge=0)
    fallos: StrictInt = Field(ge=0)
    cobertura: StrictFloat = Field(ge=0, le=1)
    latencias_ms: dict[str, StrictFloat] = Field(default_factory=dict)
    costo_usd: StrictFloat = Field(ge=0)
    volumen_bytes: StrictInt = Field(ge=0)
    por_categoria: list[CategoriaSplicing] = Field(default_factory=list)
    por_variante: list[SegmentoIAGenerada] = Field(default_factory=list)
    localizacion: LocalizacionSplicing


class ReporteSplicingShadow(BaseModel):
    """Bloque agregado del benchmark gobernado de splicing/copy-move en shadow."""

    model_config = ConfigDict(extra="forbid")

    servicio: Literal["splicing-catnet"] = SERVICIO_SPLICING_CATNET
    revision: StrictStr = Field(min_length=1, max_length=120)
    revision_pesos_sha256: StrictStr = Field(pattern=r"^[0-9a-f]{64}$")
    modo: Literal["shadow"] = "shadow"
    origen_dato: Literal["real", "simulado"]
    corte_evaluacion: Literal[0.5] = 0.5
    resultados: list[ResultadoCandidatoSplicing] = Field(min_length=1)
    variantes: list[SegmentoIAGenerada] = Field(default_factory=list)
    localizacion: LocalizacionSplicing
    oficialidad: Literal["oficial", "no_oficial"]
    causas_no_oficialidad: list[StrictStr] = Field(default_factory=list)
    candidatos_excluidos: list[CandidatoExcluido] = Field(default_factory=list)


class _ReporteBenchmarkBase(BaseModel):
    """Base común: dataset_hash, semilla, candidatos, métricas, estado, MVP."""

    model_config = ConfigDict(extra="forbid")

    version: Literal[1] = 1
    dataset_version: StrictStr = Field(
        min_length=1, max_length=40,
        pattern=r"^ds-[0-9]{4}-[0-9]{2}-v[0-9]+$",
    )
    dataset_hash: StrictStr = Field(pattern=r"^[0-9a-f]{64}$")
    particion: Literal["train", "valid", "test", "completo"]
    semilla: Optional[StrictInt] = None
    fecha: StrictStr = Field(min_length=1, max_length=40)
    estado: Literal["completo", "incompleto"]
    mvp: StrictBool = False
    candidatos: list[MetricasCandidato] = Field(default_factory=list)
    recaptura_shadow: Optional[ReporteRecapturaShadow] = None
    ia_generada_shadow: Optional[ReporteIAGeneradaShadow] = None
    splicing_shadow: Optional[ReporteSplicingShadow] = None
    candidatos_excluidos: list[CandidatoExcluido] = Field(default_factory=list)


class ReporteBenchmark(_ReporteBenchmarkBase):
    """Reporte canónico de un benchmark reproducible de PixelGuard."""

    @field_validator("fecha")
    @classmethod
    def _saneado_fecha(cls, value: str) -> str:
        # La fecha puede llevar segundos, milisegundos y zona horaria; nada de
        # esto es PII, pero aun así saneamos por simetría con el resto del
        # contrato.
        return sanear_texto(value, max_chars=40)


# Mantener el alias `ResultadoBenchmark` que el plan menciona como forma
# intermedia del contrato: distintos lectores pueden esperar cualquiera de los
# dos nombres sin perder compatibilidad.
ResultadoBenchmark = ReporteBenchmark


# ---------------------------------------------------------------------------
# AutorizacionProveedor — autorización de un proveedor remoto
# ---------------------------------------------------------------------------


class AutorizacionProveedor(BaseModel):
    """Autorización para que un proveedor REMOTO reciba transferencias."""

    model_config = ConfigDict(extra="forbid")

    version: Literal[1] = 1
    nombre: StrictStr = Field(min_length=1, max_length=120)
    autorizado: StrictBool
    proposito: StrictStr = Field(min_length=1, max_length=500)
    datos_transferidos: list[StrictStr] = Field(default_factory=list)
    condiciones_retencion: Optional[StrictStr] = Field(default=None, max_length=500)
    limite_costo_usd: StrictFloat = Field(ge=0)
    limite_segundos: StrictInt = Field(ge=1)
    destino_base_url: Optional[StrictStr] = Field(default=None, max_length=300)
    retencion_modo: Optional[Literal["api", "zdr_contrato"]] = None
    retencion_dias: Optional[StrictInt] = Field(default=None, ge=0, le=365)
    retencion_vigencia: Optional[StrictStr] = Field(default=None, max_length=40)

    @field_validator("proposito")
    @classmethod
    def _saneado_proposito(cls, value: str) -> str:
        return sanear_texto(value, max_chars=500)

    @field_validator("condiciones_retencion")
    @classmethod
    def _saneado_condiciones(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        return sanear_texto(value, max_chars=500)

    @model_validator(mode="after")
    def _imagen_original_exige_gobierno(self) -> "AutorizacionProveedor":
        if "imagen_original" in self.datos_transferidos:
            if not self.destino_base_url or not self.destino_base_url.startswith("https://"):
                raise ValueError("autorizacion: imagen_original exige destino_base_url HTTPS")
            if self.retencion_modo is None or self.retencion_dias is None or self.retencion_vigencia is None:
                raise ValueError("autorizacion: imagen_original exige retención verificable")
        return self


# ---------------------------------------------------------------------------
# RetiroRecord — registro no reversible de un retiro
# ---------------------------------------------------------------------------


class RetiroRecord(BaseModel):
    """Registro no reversible de un retiro de muestra.

    El modelo Pydantic es la FORMA: la lógica de verdad (verificar que
    `constancia` no contiene binarios, coordenadas o placas) vive en
    `servicios/worker/src/qtpillo_worker/retiro.py`. El consumidor siempre
    debe aplicar `sanear_reporte_benchmark()` antes de emitir este objeto
    fuera del worker.
    """

    model_config = ConfigDict(extra="forbid")

    version_id: StrictStr = Field(min_length=36, max_length=36)
    muestra_id: StrictStr = Field(min_length=36, max_length=36)
    retirado_por: StrictStr = Field(min_length=36, max_length=36)
    retirado_en: StrictStr = Field(min_length=1, max_length=40)
    plazo_productivo_dias: StrictInt = Field(ge=0)
    derivados_eliminados: list[StrictStr] = Field(default_factory=list)
    eliminacion_verificada: StrictBool
    constancia: dict[str, Any] = Field(default_factory=dict)


# ---------------------------------------------------------------------------
# Saneamiento de reportes — eliminación de cualquier PII o dato sensible
# ---------------------------------------------------------------------------
# Aplica a UN reporte entero, no a evidencia individual. Recorre el árbol
# recursivamente y sanea todo string. Elimina claves que puedan contener
# imágenes, placas o coordenadas (el reporte es AGREGADO, no detalle).
# ---------------------------------------------------------------------------

CLAVES_PROHIBIDAS_REPORTE: tuple[str, ...] = (
    "imagen", "imagenes", "imagen_bytes", "ruta_storage", "bucket",
    "ruta", "coordenadas", "gps_lat", "gps_lon", "placa", "placas",
    "evidencia_id", "muestra_id", "evidencia_similar_id", "bytes",
)


def _eliminar_claves_prohibidas(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {
            clave: _eliminar_claves_prohibidas(valor)
            for clave, valor in obj.items()
            if clave not in CLAVES_PROHIBIDAS_REPORTE
        }
    if isinstance(obj, list):
        return [_eliminar_claves_prohibidas(item) for item in obj]
    if isinstance(obj, str):
        return sanear_texto(obj, max_chars=2000)
    return obj


def sanear_reporte_benchmark(reporte: dict[str, Any]) -> dict[str, Any]:
    """Elimina PII/rutas de un reporte y aplica sanear_texto a strings.

    Aplana al árbol conservando la forma JSON original, pero eliminando
    cualquier clave que pueda contener imágenes, coordenadas, placas o
    rutas internas. Esto cierra la puerta a fugas accidentales por logging
    o depuración en modo verbose.
    """
    if not isinstance(reporte, dict):
        raise DatasetError("reporte debe ser un objeto JSON")
    saneado = _eliminar_claves_prohibidas(reporte)
    validar_detalle_seguro({})
    return saneado


__all__ = [
    # Constantes
    "CATEGORIAS_MUESTRA",
    "VARIANTES_IA",
    "VARIANTES_SPLICING",
    "TIPOS_SPLICING",
    "METODO_GENERACION_SPLICING",
    "METODO_EDICION_SITIO_MANUAL",
    "SERVICIO_SPLICING_CATNET",
    "CANDIDATOS_IA_GENERADA",
    "PARTICIONES_VALIDAS",
    "ESTADOS_VERSION",
    "ORIGENES_CAPTURA",
    # Errores
    "DatasetError",
    "VersionIncompleta",
    "MuestraInvalida",
    "TransferenciaNoAutorizada",
    "RetiroIncompleto",
    "CorpusNoAccesible",
    # Modelos
    "DeclaracionMuestra",
    "EtiquetasRecaptura",
    "EstadoCorpus",
    "CorteRecaptura",
    "SegmentoRecaptura",
    "ReporteRecapturaShadow",
    "EtiquetasIAGenerada",
    "CategoriaIAGenerada",
    "ResultadoCandidatoIAGenerada",
    "SegmentoIAGenerada",
    "ReporteIAGeneradaShadow",
    "ZonaNormalizada",
    "EtiquetasSplicing",
    "CandidatoExcluido",
    "LocalizacionSplicing",
    "CategoriaSplicing",
    "ResultadoCandidatoSplicing",
    "ReporteSplicingShadow",
    "MetricasCandidato",
    "ReporteBenchmark",
    "ResultadoBenchmark",
    "AutorizacionProveedor",
    "RetiroRecord",
    # Saneamiento
    "sanear_reporte_benchmark",
]
