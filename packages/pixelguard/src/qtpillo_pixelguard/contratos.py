"""Tipos de frontera de PixelGuard, alineados a los JSON Schema canónicos.

Contrato de entrada: imágenes en memoria + metadatos + contexto + vecinos + perfil.
Contrato de salida: `resultado_antifraude.v1` (version=1, metodo=minimo_con_consenso).

Motor puro: sin base de datos, sin Storage, sin red. Toda configuración llega
en el perfil de la corrida (perfil.py). Este módulo solo fija formas, constantes
y errores contractuales; el cálculo vive en normalizacion/score/agregacion/pipeline.
"""

from __future__ import annotations

import json
import math
import os
import re
from dataclasses import dataclass
from typing import Any, Callable, Optional, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, StrictStr, conint, field_validator, model_validator

VERSION_RESULTADO = 1
METODO_AGREGACION = "minimo_con_consenso"

ETAPAS_VALIDAS = (
    "integridad",
    "exif_gps",
    "contexto",
    "duplicados",
    "recaptura",
    "ia_generada",
    "splicing",
    "redaccion",
    "deteccion",
    "ocr_placa",
    "runt",
    "comparador_vehiculo",
    "motor_reglas",
    "clasificacion_vlm",
    "embeddings",
    "miniatura",
    "score",
)

FAMILIAS_VALIDAS = (
    "metadatos",
    "gps_hora",
    "contexto",
    "duplicado",
    "recaptura",
    "ia_generada",
    "splicing",
    "procedencia",
    "hash_cliente",
    "calidad",
    "captura",
)

MOTIVOS_OMISION = (
    "sin_sospecha_previa",
    "fuente_externa_no_disponible",
    "dato_ausente",
    "no_aplica",
    "desactivada_por_configuracion",
    "senal_inactiva",
    "recurso_no_accesible",
    "error_modelo",
    "observacion_visual_ausente",
)

MOTIVOS_OMISION_ETAPA = (
    "sin_sospecha_previa",
    "fuente_externa_no_disponible",
    "dato_ausente",
    "no_aplica",
    "desactivada_por_configuracion",
    "senal_bloqueante_no_calculable",
    "recurso_no_accesible",
)

ESTADOS_SENAL = ("evaluada", "shadow", "omitida", "fallida")
ESTADOS_ETAPA = ("pendiente", "ok", "fallido", "omitida")

CATEGORIAS_FALLO = ("timeout", "salida_invalida", "fallo_productor", "recurso_inaccesible")

MOTIVO_FALLO_SENAL: dict[str, str] = {
    "timeout": "recurso_no_accesible",
    "salida_invalida": "error_modelo",
    "fallo_productor": "error_modelo",
    "recurso_inaccesible": "recurso_no_accesible",
}

INSUMOS_AUTORIZADOS = (
    "original", "metadatos", "vecinos", "resultados_previos", "near_duplicates",
    "contexto",
)
MAX_INTENTOS_GLOBAL = 3

CLAVE_SENAL_RE = re.compile(r"^[a-z][a-z0-9_]{2,39}$")
UUID_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)

MAX_ERROR_CHARS = 2000
MAX_EXPLICACION_CHARS = 300
MAX_DETALLE_BYTES = 4096

ORIGENES_DATO = ("real", "simulado")
ESTADOS_INSPECCION = ("valida", "ausente", "ilegible", "incompatible", "transitorio")
ESTADOS_FAMILIA = ("evaluada", "omitida", "fallida")

# Señales de bloqueo fijo: deben estar presentes y evaluadas como True
# para que la corrida pueda continuar (no delegables a política ni veto)
SENALES_BLOQUEO_FIJO = frozenset({
    "formato_valido", "tamano_valido", "dimensiones_validas", "hash_coincide"
})

_PII_PATTERNS = (
    re.compile(r"sk-[A-Za-z0-9\-_]{3,}"),
    re.compile(r"BEGIN [A-Z ]*PRIVATE KEY"),
    re.compile(r"/(?:home|Users)/[^\s\"']*"),
    re.compile(r"\b\d{6,12}\b"),  # documentos/IDs numéricos largos
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.]+"),  # emails
)


class ErrorContractual(Exception):
    """Base de errores de frontera: nunca se emite resultado válido junto a él."""


class PerfilAusente(ErrorContractual):
    """No se entregó perfil fijado para la corrida."""


class PerfilInvalido(ErrorContractual):
    """Perfil presente pero inválido o inconsistente."""


class SenalesInsuficientes(ErrorContractual):
    """Piso de señales incumplido: no hay score emitable."""


class ResultadoInvalido(ErrorContractual):
    """Resultado que viola el contrato de salida."""


class HechosInspeccion(BaseModel):
    """Hechos locales, estrictos y serializables sobre un original.

    Es un contrato interno: no contiene bytes, rutas ni contenido libre y no
    amplía el schema público de resultados.
    """

    model_config = ConfigDict(extra="forbid")

    estado: Literal["valida", "ausente", "ilegible", "incompatible", "transitorio"]
    formato: Optional[StrictStr] = None
    mime: Optional[StrictStr] = None
    tamano_bytes: Optional[StrictInt] = None
    ancho_px: Optional[StrictInt] = None
    alto_px: Optional[StrictInt] = None
    legible: StrictBool = False
    origen_dato: Literal["real", "simulado"]
    metadatos: dict[str, Any] = Field(default_factory=dict)
    motivo: Optional[StrictStr] = None

    @field_validator("tamano_bytes", "ancho_px", "alto_px")
    @classmethod
    def _positivos(cls, value: Optional[int]) -> Optional[int]:
        if value is not None and value < 1:
            raise ValueError("las magnitudes deben ser positivas")
        return value


class MedicionIntegridad(BaseModel):
    """Medición que puede entregarse a `calcular_evidencia`."""

    model_config = ConfigDict(extra="forbid")

    clave: StrictStr
    familia: StrictStr
    estado: Literal["evaluada", "omitida", "fallida"]
    motivo_omision: Optional[StrictStr] = None
    valor: Optional[StrictFloat] = None
    valor_bool: Optional[StrictBool] = None
    confianza: Optional[StrictFloat] = None
    explicacion: StrictStr
    detalle: dict[str, Any] = Field(default_factory=dict)

    @field_validator("confianza")
    @classmethod
    def _confianza(cls, value: Optional[float]) -> Optional[float]:
        if value is not None and not 0 <= value <= 1:
            raise ValueError("confianza debe estar entre 0 y 1")
        return value


class CorridaIncompleta(ResultadoInvalido):
    """Fallo bloqueante: la corrida no tiene score de negocio emitible."""

    def __init__(
        self,
        mensaje: str,
        *,
        evidencia_id: Optional[str] = None,
        senal: Optional[str] = None,
        etapa: Optional[str] = None,
    ) -> None:
        super().__init__(mensaje)
        self.codigo = "corrida_incompleta"
        self.evidencia_id = evidencia_id
        self.senal = senal
        self.etapa = etapa

    def to_dict(self) -> dict[str, Any]:
        return {
            "codigo": self.codigo,
            "mensaje": sanear_texto(str(self), MAX_ERROR_CHARS),
            "evidencia_id": self.evidencia_id,
            "senal": self.senal,
            "etapa": self.etapa,
        }


class AgregacionInvalida(ErrorContractual):
    """Método de agregación distinto del oficial."""


class ErrorCorrida(BaseModel):
    """Error serializable de un outcome incompleto, sin score inventado."""

    model_config = ConfigDict(extra="forbid")

    codigo: str
    mensaje: str
    evidencia_id: Optional[str] = None
    senal: Optional[str] = None
    etapa: Optional[str] = None


class OutcomeCorrida(BaseModel):
    """Outcome público: éxito canónico o incompletitud contractual."""

    model_config = ConfigDict(extra="forbid")

    estado: Literal["completa", "incompleta"]
    resultado: Optional[dict[str, Any]] = None
    error: Optional[ErrorCorrida] = None
    # Recorrido parcial por etapas construido hasta el fallo. Solo válido en
    # `incompleta`: permite el post-mortem sin arqueología ni columnas nuevas.
    etapas: Optional[list[dict[str, Any]]] = None

    @field_validator("resultado")
    @classmethod
    def _resultado_exclusivo(cls, v: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
        if v is not None and not isinstance(v, dict):
            raise ValueError("resultado debe ser objeto o null")
        return v

    @classmethod
    def completa(cls, resultado: dict[str, Any]) -> "OutcomeCorrida":
        return cls(estado="completa", resultado=resultado, error=None, etapas=None)

    @classmethod
    def incompleta(
        cls,
        error: ErrorCorrida | dict[str, Any],
        etapas: Optional[list[dict[str, Any]]] = None,
    ) -> "OutcomeCorrida":
        return cls(estado="incompleta", resultado=None, error=error, etapas=etapas)

    def model_post_init(self, __context: Any) -> None:
        if self.estado == "completa" and (self.resultado is None or self.error is not None):
            raise ValueError("outcome completa exige resultado y no error")
        if self.estado == "completa" and self.etapas is not None:
            raise ValueError("outcome completa no lleva etapas")
        if self.estado == "incompleta" and (self.resultado is not None or self.error is None):
            raise ValueError("outcome incompleta exige error y no resultado")



def validar_uuid(valor: str, campo: str = "id") -> str:
    if not isinstance(valor, str) or not UUID_RE.match(valor):
        raise ResultadoInvalido(f"{campo}: uuid inválido ({valor!r})")
    return valor


def validar_clave_senal(clave: str) -> str:
    if not isinstance(clave, str) or not CLAVE_SENAL_RE.match(clave):
        raise ResultadoInvalido(f"clave de señal inválida: {clave!r}")
    return clave


def sanear_texto(texto: str, max_chars: int = MAX_ERROR_CHARS) -> str:
    """Detalle seguro: quita secretos, rutas sensibles y PII; acota longitud."""
    if not isinstance(texto, str):
        texto = str(texto)
    limpio = texto
    for patron in _PII_PATTERNS:
        limpio = patron.sub("[redactado]", limpio)
    # Rutas absolutas genéricas restantes (c:\..., /tmp/..., /var/...)
    limpio = re.sub(r"[A-Za-z]:\\[^\s\"']*", "[redactado]", limpio)
    limpio = re.sub(r"/(?:tmp|var|etc|opt)/[^\s\"']*", "[redactado]", limpio)
    if len(limpio) > max_chars:
        limpio = limpio[:max_chars]
    return limpio


def sanear_explicacion(texto: str) -> str:
    saneado = sanear_texto(texto, MAX_EXPLICACION_CHARS).strip()
    if not saneado:
        return "medición registrada"
    return saneado


def validar_detalle_seguro(detalle: dict[str, Any]) -> dict[str, Any]:
    """Valida claves conocidas implícitas por tamaño y sanea strings (≤4KB).

    Un UUID es un identificador técnico contractual (referencia a otra evidencia
    o a un mapa derivado), no PII: se preserva tal cual para que el enlace
    registro↔derivada no se rompa. El resto de strings se sanea igual.
    """
    if not isinstance(detalle, dict):
        raise ResultadoInvalido("detalle: debe ser objeto")
    saneado: dict[str, Any] = {}
    for clave, valor in detalle.items():
        if isinstance(valor, str):
            valor = valor if UUID_RE.match(valor) else sanear_texto(valor, 200)
        saneado[clave] = valor
    crudo = json.dumps(saneado, ensure_ascii=False).encode("utf-8")
    if len(crudito := crudo) > MAX_DETALLE_BYTES:
        raise ResultadoInvalido(
            f"detalle: supera 4KB ({len(crudito)} bytes)"
        )
    return saneado


class MetadatosEvidencia(BaseModel):
    """Metadatos de captura por evidencia (Pydantic v2, extra forbid)."""

    model_config = ConfigDict(extra="forbid")

    origen_captura: str
    capturado_en: Optional[str] = None
    cliente_version: Optional[str] = None
    fingerprint_dispositivo: Optional[str] = None
    hash_cliente: Optional[str] = None
    gps_lat: Optional[float] = None
    gps_lon: Optional[float] = None
    precision_gps_m: Optional[float] = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "origen_captura": self.origen_captura,
            "capturado_en": self.capturado_en,
            "cliente_version": self.cliente_version,
            "fingerprint_dispositivo": (
                "[redactado]" if self.fingerprint_dispositivo else None
            ),
            "hash_cliente": self.hash_cliente,
            "gps_lat": self.gps_lat,
            "gps_lon": self.gps_lon,
            "precision_gps_m": self.precision_gps_m,
        }


# --- Modelos internos para señales determinísticas (no amplían el DTO público) ---

_SENIAL_BLOQUEO_FIJO_RE = re.compile(r"^[a-z][a-z0-9_]{2,39}$")


class HechosCaptura(BaseModel):
    """Hechos internos de captura (cliente, GPS, hash recibido, hora de servicio).

    Contrato interno: no contiene bytes, rutas ni contenido libre.
    No amplía el schema público de resultados.
    """

    model_config = ConfigDict(extra="forbid")

    origen_captura: Optional[Literal["live", "galeria", "desconocido"]] = None
    cliente_version: Optional[StrictStr] = None
    hash_cliente: Optional[StrictStr] = None
    hash_servidor: Optional[StrictStr] = None
    hash_recibido: Optional[StrictStr] = None
    gps_lat: Optional[StrictFloat] = None
    gps_lon: Optional[StrictFloat] = None
    precision_gps_m: Optional[StrictFloat] = None
    capturado_en: Optional[StrictStr] = None
    hora_recepcion_servicio: Optional[StrictStr] = None

    @field_validator("hash_cliente", "hash_servidor", "hash_recibido")
    @classmethod
    def _hash_hexadecimal(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str) or not re.match(r"^[0-9a-f]{64}$", v.lower()):
            raise ValueError("hash debe ser hexadecimal SHA-256 de 64 caracteres")
        return v.lower()

    @field_validator("gps_lat")
    @classmethod
    def _lat_rango(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not -90 <= v <= 90:
            raise ValueError("gps_lat debe estar entre -90 y 90")
        return v

    @field_validator("gps_lon")
    @classmethod
    def _lon_rango(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not -180 <= v <= 180:
            raise ValueError("gps_lon debe estar entre -180 y 180")
        return v

    @field_validator("precision_gps_m")
    @classmethod
    def _precision_positiva(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and v < 0:
            raise ValueError("precision_gps_m debe ser >= 0")
        return v


class HechosExif(BaseModel):
    """Hechos internos de EXIF saneado (8 campos de la whitelist).

    Contrato interno: solo los 8 campos autorizados en exif_saneado.v1.
    No compara contra GPS externo ni modifica el binario original.
    """

    model_config = ConfigDict(extra="forbid")

    estado_fuente: Literal["disponible", "ausente", "fallida"] = "disponible"
    motivo_fallo: Optional[StrictStr] = None
    make: Optional[StrictStr] = None
    model: Optional[StrictStr] = None
    datetime_original: Optional[StrictStr] = None
    gps_lat: Optional[StrictFloat] = None
    gps_lon: Optional[StrictFloat] = None
    gps_alt: Optional[StrictFloat] = None
    orientation: Optional[StrictInt] = None
    software: Optional[StrictStr] = None

    @field_validator("gps_lat")
    @classmethod
    def _lat_rango(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not -90 <= v <= 90:
            raise ValueError("gps_lat debe estar entre -90 y 90")
        return v

    @field_validator("gps_lon")
    @classmethod
    def _lon_rango(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not -180 <= v <= 180:
            raise ValueError("gps_lon debe estar entre -180 y 180")
        return v

    @field_validator("gps_alt")
    @classmethod
    def _alt_rango(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not -500 <= v <= 9000:
            raise ValueError("gps_alt debe estar entre -500 y 9000 metros")
        return v

    @field_validator("orientation")
    @classmethod
    def _orientation_rango(cls, v: Optional[int]) -> Optional[int]:
        if v is not None and not 1 <= v <= 8:
            raise ValueError("orientation debe estar entre 1 y 8")
        return v


class HechosC2PA(BaseModel):
    """Hechos internos de resumen C2PA (verificación local).

    Contrato interno: solo campos de resumen seguros.
    Nunca contiene el manifiesto completo, certificados privados o credenciales.
    """

    model_config = ConfigDict(extra="forbid")

    estado_verificacion: Literal["evaluada", "fallida"] = "evaluada"
    presente: StrictBool
    valida: Optional[StrictBool] = None
    emisor: Optional[StrictStr] = None
    claim_generator: Optional[StrictStr] = None
    fuente: Optional[StrictStr] = None
    nota: Optional[StrictStr] = None
    confianza: Optional[StrictFloat] = None
    origen_dato: Literal["real", "simulado"]

    @field_validator("confianza")
    @classmethod
    def _confianza_rango(cls, v: Optional[float]) -> Optional[float]:
        if v is not None and not 0 <= v <= 1:
            raise ValueError("confianza debe estar entre 0 y 1")
        return v

    @field_validator("nota")
    @classmethod
    def _nota_longitud(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and len(v) > 200:
            raise ValueError("nota no puede superar 200 caracteres")
        return v

    @model_validator(mode="after")
    def _estado_coherente(self) -> "HechosC2PA":
        if self.estado_verificacion == "fallida":
            if self.valida is not None:
                raise ValueError("verificación fallida no puede declarar valida")
            return self
        if self.presente and self.valida is None:
            raise ValueError("manifiesto presente exige valida true o false")
        if not self.presente and self.valida is not None:
            raise ValueError("manifiesto ausente exige valida null")
        return self


class EvidenciaEntrada(BaseModel):
    """Una evidencia cargada en memoria (Pydantic v2, extra forbid)."""

    model_config = ConfigDict(extra="forbid", arbitrary_types_allowed=True)

    evidencia_id: str
    imagen_bytes: bytes
    metadatos: MetadatosEvidencia
    contexto: dict[str, Any] = Field(default_factory=dict)
    vecinos: dict[str, Any] | list[dict[str, Any]] = Field(default_factory=dict)

    @field_validator("evidencia_id")
    @classmethod
    def _uuid_valido(cls, v: str) -> str:
        return validar_uuid(v, "evidencia_id")

    @field_validator("imagen_bytes")
    @classmethod
    def _bytes_en_memoria(cls, v: Any) -> Any:
        if not isinstance(v, (bytes, bytearray)):
            raise ValueError("imagen_bytes: debe cargarse en memoria")
        return bytes(v)


class CorridaEntrada(BaseModel):
    """Entrada de corrida: perfil fijado + 1..3 evidencias (extra forbid)."""

    model_config = ConfigDict(extra="forbid", arbitrary_types_allowed=True)

    perfil: Any
    evidencias: tuple[EvidenciaEntrada, ...]
    origen_dato: str = "simulado"

    @field_validator("perfil")
    @classmethod
    def _perfil_presente(cls, v: Any) -> Any:
        if v is None:
            raise PerfilAusente("corrida sin perfil fijado")
        return v

    @field_validator("evidencias")
    @classmethod
    def _rango_evidencias(
        cls, v: tuple[EvidenciaEntrada, ...]
    ) -> tuple[EvidenciaEntrada, ...]:
        if not 1 <= len(v) <= 3:
            raise ValueError("evidencias: 1..3 por corrida")
        return v

    @field_validator("origen_dato")
    @classmethod
    def _origen_valido(cls, v: str) -> str:
        if v not in ("real", "simulado"):
            raise ValueError("origen_dato: real|simulado")
        return v


# --- Modelos Pydantic del contrato de salida (extra forbid) ---


class SenalSalida(BaseModel):
    model_config = ConfigDict(extra="forbid")

    clave: str
    familia: str
    estado_evaluacion: str
    motivo_omision: Optional[str] = None
    valor: Optional[float] = None
    valor_bool: Optional[bool] = None
    puntaje: Optional[float] = None
    confianza: Optional[float] = None
    peso_nominal: float
    peso: float
    contribucion: float
    penalizacion: float
    umbral_aplicado: Optional[float] = None
    modelo_id: Optional[str] = None
    revision_modelo: Optional[str] = None
    explicacion: str
    evidencia_salida_id: Optional[str] = None
    detalle: dict[str, Any] = Field(default_factory=dict)


class VetoSalida(BaseModel):
    model_config = ConfigDict(extra="forbid")

    clave: str
    valor: float
    umbral_veto: float
    tope_score: int
    operador: str


class OmitidaSalida(BaseModel):
    model_config = ConfigDict(extra="forbid")

    clave: str
    motivo: str


class EvidenciaResultado(BaseModel):
    model_config = ConfigDict(extra="forbid")

    evidencia_id: str
    senales: list[SenalSalida]
    score_bruto: float
    score: float
    decision_umbral: str
    probabilidad_plagio: Optional[float] = None
    vetos_aplicados: list[VetoSalida] = Field(default_factory=list)
    senales_omitidas: list[OmitidaSalida] = Field(default_factory=list)
    senales_evaluadas: int
    confianza_media: Optional[float] = None


class AgregacionResultado(BaseModel):
    model_config = ConfigDict(extra="forbid")

    metodo: str
    promedio: float
    divergencia: float
    revision_sugerida: bool
    evidencia_determinante_id: Optional[str] = None


class ProductorDeclaracion(BaseModel):
    """Declaración estática de un productor por etapa (identidad, modelo, señales)."""

    model_config = ConfigDict(extra="forbid")

    productor_id: StrictStr = Field(min_length=1, max_length=100)
    modelo_id: StrictStr = Field(min_length=1)
    modelo_clave: Optional[StrictStr] = Field(default=None, min_length=1, max_length=200)
    senales_esperadas: tuple[str, ...]
    timeout_ms: Optional[StrictInt] = None
    insumos: tuple[str, ...] = ()
    revision_modelo: Optional[StrictStr] = None

    @field_validator("productor_id")
    @classmethod
    def _productor_id_no_vacio(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("productor_id: no puede ser vacío")
        return v

    @field_validator("insumos")
    @classmethod
    def _insumos_autorizados(
        cls, v: tuple[str, ...]
    ) -> tuple[str, ...]:
        invalidos = [k for k in v if k not in INSUMOS_AUTORIZADOS]
        if invalidos:
            raise ValueError(
                f"insumos: {invalidos} no autorizados "
                f"(permitidos: {list(INSUMOS_AUTORIZADOS)})"
            )
        return tuple(dict.fromkeys(v))


# --- Configuración de captura determinística ---

class BandaPrecisionGPS(BaseModel):
    """Banda de precisión GPS para clasificación.

    Define un rango de precisión con un nombre descriptivo.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    nombre: StrictStr = Field(min_length=1, max_length=40)
    max_m: StrictFloat = Field(ge=0)

    @field_validator("nombre")
    @classmethod
    def _nombre_valido(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("nombre no puede estar vacío")
        return v.strip()


class ConfiguracionCaptura(BaseModel):
    """Configuración para señales determinísticas de captura.

    Define clientes compatibles y bandas de precisión GPS.
    Requerido cuando el perfil declara señales de captura/hash/GPS.
    """

    model_config = ConfigDict(extra="forbid", frozen=True)

    clientes_compatibles: tuple[str, ...]
    bandas_precision_gps: tuple[BandaPrecisionGPS, ...]

    @field_validator("clientes_compatibles")
    @classmethod
    def _clientes_validos(cls, v: tuple[str, ...]) -> tuple[str, ...]:
        if not v:
            raise ValueError("clientes_compatibles no puede estar vacío")
        clientes = []
        for cliente in v:
            if not cliente or not cliente.strip():
                raise ValueError("cliente no puede estar vacío")
            cliente_limpio = cliente.strip()
            if len(cliente_limpio) > 40:
                raise ValueError(f"cliente {cliente_limpio!r} supera 40 caracteres")
            clientes.append(cliente_limpio)
        if len(set(clientes)) != len(clientes):
            raise ValueError("clientes_compatibles no puede tener duplicados")
        return tuple(clientes)

    @field_validator("bandas_precision_gps")
    @classmethod
    def _bandas_validas(cls, v: tuple[BandaPrecisionGPS, ...]) -> tuple[BandaPrecisionGPS, ...]:
        if not v:
            raise ValueError("bandas_precision_gps no puede estar vacío")
        nombres = [b.nombre for b in v]
        if len(set(nombres)) != len(nombres):
            raise ValueError("bandas_precision_gps no puede tener nombres duplicados")
        # Verificar que los límites son estrictamente crecientes
        limites = [b.max_m for b in v]
        for i in range(1, len(limites)):
            if limites[i] <= limites[i-1]:
                raise ValueError(
                    f"bandas_precision_gps debe tener límites estrictamente crecientes: "
                    f"banda {i} tiene max_m={limites[i]} <= banda {i-1} con max_m={limites[i-1]}"
                )
        return v


@dataclass(frozen=True)
class ProductorEjecutor:
    """Par (declaración + callable) ejecutado por el runtime sobre todas las evidencias.

    El callable recibe `contextos_por_evidencia: dict[str, dict[str, Any]]`
    donde cada valor es el contexto de la evidencia ya filtrado a los insumos
    autorizados por su declaración. Retorna un dict con la forma:
      {
        "mediciones_por_evidencia": dict[str, list[dict]],
        "embeddings": list[dict],
        "artefactos": list[dict],
        "metricas": dict[str, Any],
      }
    `mediciones_por_evidencia` debe mapear cada `evidence_id` ya conocido al
    menos con sus mediciones; claves ausentes se tratan como sin producción.
    """

    declaracion: ProductorDeclaracion
    callable: Callable[[dict[str, dict[str, Any]]], dict[str, Any]]


class TrazabilidadProductor(BaseModel):
    """Registro verificable de un productor ejecutado dentro de una etapa."""

    model_config = ConfigDict(extra="forbid")

    productor_id: StrictStr = Field(min_length=1, max_length=100)
    modelo_id: Optional[StrictStr] = None
    categoria_fallo: Optional[StrictStr] = None
    duracion_ms: float = Field(ge=0)
    intento: int = Field(ge=1, le=MAX_INTENTOS_GLOBAL)

    @field_validator("categoria_fallo")
    @classmethod
    def _categoria_fallo_valida(
        cls, v: Optional[str]
    ) -> Optional[str]:
        if v is not None and v not in CATEGORIAS_FALLO:
            raise ValueError(
                f"categoria_fallo: {v!r} no es uno de {list(CATEGORIAS_FALLO)}"
            )
        return v


def validar_propiedad_senales(
    productores_por_etapa: dict[str, Any],
) -> None:
    """Rechaza colisión de señales entre productores de la misma etapa.

    Una señal pertenece a un único productor. Si dos productores declaran la
    misma `senales_esperadas` sin regla de combinación, se rechaza con
    `PerfilInvalido`. No se crean ensembles ni reglas de combinación.

    Acepta productores ya sea como `ProductorDeclaracion` directa (con
    `.productor_id` y `.senales_esperadas`) o como envoltorios con
    `.declaracion` (p. ej. `ProductorEjecutor`).
    """
    for etapa, productores in productores_por_etapa.items():
        if isinstance(productores, dict):
            # Forma `dict[str, ProductorDeclaracion]` ya pasó por product_id único.
            continue
        seen: dict[str, str] = {}
        for prod in productores:
            decl = getattr(prod, "declaracion", prod)
            pid = decl.productor_id
            for senal in decl.senales_esperadas:
                if senal in seen and seen[senal] != pid:
                    raise PerfilInvalido(
                        f"etapa {etapa}: señal {senal!r} colisiona entre "
                        f"{seen[senal]!r} y {pid!r} "
                        "(sin regla de combinación)"
                    )
                seen[senal] = pid


class EtapaResultado(BaseModel):
    model_config = ConfigDict(extra="forbid")

    etapa: str
    orden: int
    estado: str
    iniciado_en: Optional[str] = None
    finalizado_en: Optional[str] = None
    motivo_omision: Optional[str] = None
    error: Optional[str] = None
    metricas: dict[str, Any] = Field(default_factory=dict)
    senales_omitidas: list[str] = Field(default_factory=list)
    senales_fallidas: list[str] = Field(default_factory=list)
    trazabilidad: list["TrazabilidadProductor"] = Field(default_factory=list)


class EmbeddingResultado(BaseModel):
    model_config = ConfigDict(extra="forbid")

    evidencia_id: str
    modelo_id: str
    revision_modelo: str
    embedding: list[float]

    @field_validator("evidencia_id", "modelo_id")
    @classmethod
    def _uuid(cls, value: str, info: Any) -> str:
        return validar_uuid(value, info.field_name)

    @field_validator("revision_modelo")
    @classmethod
    def _revision(cls, value: str) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("revision_modelo no puede estar vacía")
        return value.strip()

    @field_validator("embedding", mode="before")
    @classmethod
    def _vector_numerico(cls, value: Any) -> Any:
        if not isinstance(value, list) or len(value) != 768:
            raise ValueError("embedding debe tener exactamente 768 valores")
        if any(isinstance(item, bool) or not isinstance(item, (int, float)) for item in value):
            raise ValueError("embedding debe contener números")
        if any(not math.isfinite(float(item)) for item in value):
            raise ValueError("embedding debe contener valores finitos")
        return [float(item) for item in value]

    @field_validator("embedding")
    @classmethod
    def _norma_l2(cls, value: list[float]) -> list[float]:
        norma = math.sqrt(sum(item * item for item in value))
        if not math.isfinite(norma) or abs(norma - 1.0) > 1e-5:
            raise ValueError("embedding debe estar normalizado L2")
        return value


class RegionRedactadaContractual(BaseModel):
    """Región difuminada, en el formato canónico de `regiones_redactadas.v1`.

    `bbox` es la caja normalizada 0..1 del formato NeuralMask `[x, y, w, h]`.
    """

    model_config = ConfigDict(extra="forbid")

    tipo: Literal["rostro", "placa"]
    bbox: list[float]

    @field_validator("bbox", mode="before")
    @classmethod
    def _bbox_normalizada(cls, value: Any) -> Any:
        if not isinstance(value, list) or len(value) != 4:
            raise ValueError("bbox debe tener exactamente 4 valores")
        for item in value:
            if isinstance(item, bool) or not isinstance(item, (int, float)):
                raise ValueError("bbox debe contener números")
            if not math.isfinite(float(item)):
                raise ValueError("bbox debe contener valores finitos")
            if not 0.0 <= float(item) <= 1.0:
                raise ValueError("bbox debe estar normalizada 0..1")
        return [float(item) for item in value]


class ArtefactoContractual(BaseModel):
    """DTO contractual del artefacto: sin `derivada_de` (campo interno)."""

    model_config = ConfigDict(extra="forbid")

    evidencia_id: str
    tipo: str
    ruta_storage: str
    sha256: str
    mime: str
    tamano_bytes: int
    ancho_px: int
    alto_px: int
    modelo_id: Optional[str] = None
    regiones_redactadas: Optional[list[RegionRedactadaContractual]] = None

    @field_validator("regiones_redactadas")
    @classmethod
    def _max_regiones(
        cls, value: Optional[list[RegionRedactadaContractual]]
    ) -> Optional[list[RegionRedactadaContractual]]:
        if value is not None and len(value) > 64:
            raise ValueError("regiones_redactadas: máximo 64")
        return value


class ResultadoAntifraude(BaseModel):
    """Contrato único de salida `resultado_antifraude.v1` (extra forbid)."""

    model_config = ConfigDict(extra="forbid")

    version: int
    perfil_id: str
    origen_dato: str
    evidencias: list[EvidenciaResultado]
    agregacion: AgregacionResultado
    score: float
    score_bruto: float
    decision_umbral: str
    revision_sugerida: bool
    evidencia_determinante_id: Optional[str] = None
    probabilidad_plagio: Optional[float] = None
    probabilidad_fraude: Optional[float] = None
    etapas: list[EtapaResultado]
    embeddings: list[EmbeddingResultado] = Field(default_factory=list)
    artefactos: list[ArtefactoContractual] = Field(default_factory=list)

    @model_validator(mode="after")
    def _embeddings_unicos(self) -> "ResultadoAntifraude":
        if len(self.embeddings) > 3:
            raise ValueError("embeddings: máximo 3")
        claves = [(item.evidencia_id, item.modelo_id) for item in self.embeddings]
        if len(claves) != len(set(claves)):
            raise ValueError("embeddings: claves evidencia/modelo duplicadas")
        return self


def _ruta_esquemas() -> str:
    aqui = os.path.dirname(os.path.abspath(__file__))
    candidato = os.path.normpath(
        os.path.join(aqui, "..", "..", "..", "..", "packages", "contracts", "schemas")
    )
    if os.path.isdir(candidato):
        return candidato
    # Fallback: subir hasta hallar packages/contracts/schemas (root del repo).
    actual = aqui
    for _ in range(10):
        prueba = os.path.join(actual, "packages", "contracts", "schemas")
        if os.path.isdir(prueba):
            return prueba
        padre = os.path.dirname(actual)
        if padre == actual:
            break
        actual = padre
    return candidato


def validar_contra_esquema(resultado: dict[str, Any]) -> None:
    """Valida el objeto completo contra `resultado_antifraude.v1.json`.

    Resuelve el $ref local a `senal_detalle.v1.json` sin red. Lanza
    ResultadoInvalido ante cualquier violación (campos extra, artefactos
    inválidos, tipos fuera de rango).
    """
    import jsonschema

    base = _ruta_esquemas()
    with open(
        os.path.join(base, "resultado_antifraude.v1.json"), encoding="utf-8"
    ) as fh:
        esquema = json.load(fh)
    try:
        with open(
            os.path.join(base, "senal_detalle.v1.json"), encoding="utf-8"
        ) as fh:
            detalle = json.load(fh)
        ref = esquema["$defs"]["senal"]["properties"]["detalle"]
        if ref.get("$ref") == "senal_detalle.v1.json":
            esquema["$defs"]["senal"]["properties"]["detalle"] = detalle
    except (KeyError, FileNotFoundError):
        pass
    try:
        jsonschema.validate(resultado, esquema)
    except Exception as exc:
        raise ResultadoInvalido(f"esquema resultado_antifraude.v1: {exc}") from exc


def validar_forma_resultado(resultado: dict[str, Any]) -> None:
    """Chequeo estricto del contrato de salida (Pydantic + JSON Schema mandan)."""
    requeridas = (
        "version",
        "perfil_id",
        "origen_dato",
        "evidencias",
        "agregacion",
        "score",
        "score_bruto",
        "decision_umbral",
        "revision_sugerida",
        "evidencia_determinante_id",
        "probabilidad_plagio",
        "probabilidad_fraude",
        "etapas",
        "embeddings",
        "artefactos",
    )
    for clave in requeridas:
        if clave not in resultado:
            raise ResultadoInvalido(f"resultado: falta {clave}")
    if resultado["version"] != VERSION_RESULTADO:
        raise ResultadoInvalido(
            f"resultado: version debe ser {VERSION_RESULTADO}"
        )
    agregacion = resultado["agregacion"]
    if agregacion.get("metodo") != METODO_AGREGACION:
        raise AgregacionInvalida(
            f"agregacion.metodo debe ser {METODO_AGREGACION}"
        )
    if not 1 <= len(resultado["evidencias"]) <= 3:
        raise ResultadoInvalido("evidencias: 1..3")
    if not 1 <= len(resultado["etapas"]) <= 17:
        raise ResultadoInvalido("etapas: 1..17")
    # Trazabilidad y señales fallidas por etapa: exigidos en el resultado efectivo
    # (el modelo Pydantic también los valida, pero los chequeamos aquí primero
    # para mensajes específicos de ResultadoInvalido antes del model_validate).
    for idx, etapa in enumerate(resultado["etapas"]):
        if not isinstance(etapa, dict):
            raise ResultadoInvalido(f"etapas[{idx}]: debe ser objeto")
        if "senales_fallidas" not in etapa:
            raise ResultadoInvalido(
                f"etapas[{idx}]: falta senales_fallidas (obligatorio)"
            )
        if "trazabilidad" not in etapa:
            raise ResultadoInvalido(
                f"etapas[{idx}]: falta trazabilidad (obligatorio)"
            )
        trazabilidad = etapa["trazabilidad"] or []
        if len(trazabilidad) > 16:
            raise ResultadoInvalido(
                f"etapas[{idx}]: trazabilidad > 16 elementos"
            )
        for tidx, registro in enumerate(trazabilidad):
            if not isinstance(registro, dict):
                raise ResultadoInvalido(
                    f"etapas[{idx}].trazabilidad[{tidx}]: debe ser objeto"
                )
            cat = registro.get("categoria_fallo")
            if cat is not None and cat not in CATEGORIAS_FALLO:
                raise ResultadoInvalido(
                    f"etapas[{idx}].trazabilidad[{tidx}].categoria_fallo "
                    f"{cat!r} no es uno de {list(CATEGORIAS_FALLO)}"
                )
            intento = registro.get("intento")
            if not isinstance(intento, int) or isinstance(intento, bool):
                raise ResultadoInvalido(
                    f"etapas[{idx}].trazabilidad[{tidx}].intento: entero"
                )
            if not 1 <= intento <= MAX_INTENTOS_GLOBAL:
                raise ResultadoInvalido(
                    f"etapas[{idx}].trazabilidad[{tidx}].intento "
                    f"{intento} fuera de 1..{MAX_INTENTOS_GLOBAL}"
                )
    try:
        ResultadoAntifraude.model_validate(resultado)
    except Exception as exc:
        raise ResultadoInvalido(f"contrato Pydantic: {exc}") from exc
    validar_contra_esquema(resultado)
