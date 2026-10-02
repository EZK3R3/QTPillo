"""Modelos de contrato (reexportados de `qtpillo_contratos`, nunca redefinidos) y tipos internos de los casos de uso.

Los tipos internos son `dataclass(frozen=True)` que viajan entre casos de uso y puertos; no cruzan la frontera HTTP.
Las fechas son `datetime` con zona: `a_iso8601` las serializa para los contratos, que las reciben como texto.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID

from qtpillo_contratos import (
    DecisionIntegracionV1,
    DecisionRegistradaV1,
    DecisionSolicitudV1,
    EstadisticasIntegracionV1,
    ExpedienteIntegracionV1,
    FichaIntegradaV1,
    IngestaClipV1,
    IngestaReporteV1,
    LimitesClipV1,
    ListadoReportesV1,
    ProblemaV1,
    ReciboClipOriginalV1,
    ReciboOriginalV1,
    ReporteCreadoV1,
    UrlEvidenciaV1,
    VerificacionExpedienteV1,
)
from qtpillo_contratos.decision_registrada_v1 import Custodia as CustodiaDecision
from qtpillo_contratos.decision_registrada_v1 import Firma as FirmaDecision
from qtpillo_contratos.decision_registrada_v1 import Sello as SelloDecision

PATRON_ACCION_AUDITORIA = re.compile(r"^[a-z_.]{3,60}$")
PATRON_RESULTADO_AUDITORIA = re.compile(r"^[a-z][a-z0-9_]{0,60}$")
# `objeto_tipo` de las filas que escribe la API/MCP; los mismos nombres que usa la base (`decision`, `sello`, ...).
PATRON_OBJETO_AUDITORIA = re.compile(r"^[a-z][a-z_]{2,39}$")
ACTORES_AUDITORIA: tuple[str, ...] = ("sistema", "integracion")
LONGITUD_MAXIMA_CURSOR = 120
PATRON_CURSOR = re.compile(
    r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{8,15}(Z|[+-][0-9]{2}:[0-9]{2})[|]"
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"
)


def a_iso8601(instante: datetime) -> str:
    """Texto RFC 3339 con desfase explícito; rechaza fechas sin zona para no publicar horas ambiguas."""
    if instante.tzinfo is None or instante.utcoffset() is None:
        raise ValueError("la fecha debe llevar zona horaria")
    return instante.isoformat()


def instante(valor: datetime | str) -> datetime:
    """`datetime` con zona desde un `datetime` o un texto ISO 8601 (`Z` admitido); sin zona → `ValueError`."""
    if isinstance(valor, str):
        valor = datetime.fromisoformat(valor.replace("Z", "+00:00") if valor.endswith("Z") else valor)
    if not isinstance(valor, datetime) or valor.tzinfo is None or valor.utcoffset() is None:
        raise ValueError("instante sin zona horaria")
    return valor


def a_minuto_utc(valor: datetime | str | None) -> str | None:
    """`AAAA-MM-DDTHH:MMZ` en UTC (minimización de los instantes que salen por integración); `None` pasa tal cual."""
    if valor is None:
        return None
    return instante(valor).astimezone(UTC).strftime("%Y-%m-%dT%H:%MZ")


@dataclass(frozen=True)
class DatosRecibo:
    """Lo que certifica un recibo de original (§5): quién subió qué bytes, a qué ruta y hasta cuándo vale."""

    uid: UUID
    ruta: str
    sha256: str
    tamano: int
    mime: str
    expira_en: datetime


@dataclass(frozen=True)
class AccesoEvidencia:
    """Respuesta de `registrar_acceso_evidencia()`; la ruta nunca sale del dominio sin firmar."""

    bucket: str
    ruta_storage: str
    ttl_segundos: int


@dataclass(frozen=True)
class AccesoFotograma:
    """Respuesta de `registrar_acceso_fotograma_clip()`: bucket/ruta del fotograma y TTL corto."""

    bucket: str
    ruta_storage: str
    ttl_segundos: int


@dataclass(frozen=True)
class SolicitudVideoTemporal:
    """Solicitud de video anonimizado temporal devuelta por `solicitar_video_temporal()`."""

    solicitud_id: UUID
    estado: str
    expira_en: datetime | None
    reutilizada: bool


@dataclass(frozen=True)
class AccesoVideoTemporal:
    """Respuesta de `url_video_temporal()`: bucket/ruta, TTL corto y vencimiento lógico."""

    bucket: str
    ruta_storage: str
    ttl_segundos: int
    expira_en: datetime


@dataclass(frozen=True)
class EventoCustodia:
    """Evento `decision_registrada` devuelto por `registrar_decision_api`: id, secuencia y hash cabeza."""

    id: int
    secuencia: int
    hash: str


@dataclass(frozen=True)
class DecisionBase:
    """Decisión ya aplicada por la base (trigger `decisiones_aplicar`), antes de firma y sello."""

    decision_id: UUID
    creado_en: datetime
    estado_reporte: str
    evento: EventoCustodia


@dataclass(frozen=True)
class DecisionIntegracionBase(DecisionBase):
    """Decisión devuelta por `registrar_decision_mcp`: `repetida` = la misma persona repitió la misma decisión (E8)."""

    repetida: bool = False


@dataclass(frozen=True)
class FiltrosListado:
    """Filtros opcionales de `listar_reportes`; los valida el caso de uso (`contrato_invalido`), nunca se interpolan."""

    estados: tuple[str, ...] | None = None
    ciudad: str | None = None
    desde: datetime | None = None
    hasta: datetime | None = None
    codigo_infraccion: str | None = None


@dataclass(frozen=True)
class Cursor:
    """Posición opaca del listado: `<recibido_en ISO 8601>|<uuid>` del último elemento de la página anterior."""

    recibido_en: datetime
    id: UUID

    def a_texto(self) -> str:
        return f"{a_iso8601(self.recibido_en)}|{self.id}"

    @classmethod
    def desde_texto(cls, texto: str) -> Cursor:
        """Lanza `ValueError` si el texto no es exactamente `<instante con zona>|<uuid>`."""
        if not isinstance(texto, str) or len(texto) > LONGITUD_MAXIMA_CURSOR or not PATRON_CURSOR.fullmatch(texto):
            raise ValueError("cursor fuera de forma")
        marca, identificador = texto.split("|")
        return cls(recibido_en=instante(marca), id=UUID(identificador))


@dataclass(frozen=True)
class ResultadoCalendario:
    """Respuesta del calendario OTS: `prueba` binaria si respondió; `detalle` ⊆ {calendario, http_status, error}."""

    prueba: bytes | None
    detalle: Mapping[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class ClienteOAuth:
    """Cliente OAuth registrado dinámicamente (DCR); sin client secret, solo redirects exactas."""

    client_id: str
    redirect_uris: tuple[str, ...]
    nombre: str | None = None


@dataclass(frozen=True)
class TransaccionOAuth:
    """Transacción de autorización (código PKCE S256) y su estado; nunca lleva el token Supabase."""

    client_id: str
    redirect_uri: str
    state: str
    challenge: str
    metodo: str
    estado: str
    expira_en: datetime
    uid: UUID | None = None


@dataclass(frozen=True)
class AccesoOAuth:
    """Access token opaco resuelto: identidad humana (`uid`) y cliente OAuth de la conexión."""

    uid: UUID
    client_id: str
    grant_id: UUID


@dataclass(frozen=True)
class RotacionOAuth:
    """Refresh rotado: `expira_en` es el vencimiento ABSOLUTO del grant (no se extiende al rotar)."""

    uid: UUID
    client_id: str
    grant_id: UUID
    expira_en: datetime


@dataclass(frozen=True)
class ConfirmacionDecision:
    """Confirmación por operación del canal OpenCode; no es una decisión ni toca custodia."""

    id: UUID
    estado: str


@dataclass(frozen=True)
class ConfirmacionPendiente:
    """Vista mínima de una confirmación pendiente para la pantalla `/confirmar-decision`."""

    id: UUID
    numero_expediente: str
    accion: str
    expira_en: datetime


@dataclass(frozen=True)
class VehiculoObjetivo:
    """Fila `es_objetivo` de `vehiculos_reporte` leída con el JWT del personal (DA-96).

    `color`/`marca`/`runt_snapshot` son lo registral persistido (ficha minimizada, sin propietario); los `*_observado`
    son lo que vio el VLM sobre la derivada redactada, con su confianza 0..1. Nada de esto es un dato de la persona.
    """

    placa: str | None
    placa_legible: bool = True
    tipo_vehiculo: str | None = None
    color: str | None = None
    marca: str | None = None
    runt_snapshot: Mapping[str, object] | None = None
    color_observado: str | None = None
    color_observado_confianza: float | None = None
    marca_observada: str | None = None
    marca_observada_confianza: float | None = None
    clase_observada: str | None = None
    clase_observada_confianza: float | None = None


@dataclass(frozen=True)
class ExpedienteFicha:
    """Lo que la ficha integrada necesita del expediente: la ciudad del reporte, el tipo declarado y el objetivo.

    `vehiculo` es `None` mientras el análisis no haya fijado el vehículo objetivo.
    """

    reporte_id: UUID
    ciudad_codigo: str | None = None
    ciudad_nombre: str | None = None
    tipo_vehiculo_declarado: str | None = None
    vehiculo: VehiculoObjetivo | None = None


@dataclass(frozen=True)
class ContextoRegistros:
    """Contexto que el dominio entrega a `ProveedorRegistros.consultar` junto con la placa.

    Solo lo observado y lo persistido del vehículo, la ciudad del reporte y la fecha de referencia (hoy en Bogotá);
    nunca un dato de la persona. Un proveedor real puede ignorarlo; el simulado lo usa para no contradecir lo que ve
    el validador.
    """

    fecha_referencia: date
    tipo_vehiculo: str | None = None
    color_registral: str | None = None
    marca_registral: str | None = None
    runt_snapshot: Mapping[str, object] | None = None
    color_observado: str | None = None
    color_observado_confianza: float | None = None
    marca_observada: str | None = None
    marca_observada_confianza: float | None = None
    clase_observada: str | None = None
    clase_observada_confianza: float | None = None
    ciudad_codigo: str | None = None
    ciudad_nombre: str | None = None


EstadoFuenteRegistro = Literal["ok", "sin_resultado", "no_disponible"]
ESTADOS_FUENTE_REGISTRO: tuple[str, ...] = ("ok", "sin_resultado", "no_disponible")


@dataclass(frozen=True)
class SeccionRegistro:
    """Respuesta de una fuente: `ok` con `datos` (la sección de `ficha_integrada.v1`), `sin_resultado` o
    `no_disponible` (sin `datos`); para `runt_licencias`, `sin_resultado` también cuando el propietario es una
    persona jurídica."""

    estado: EstadoFuenteRegistro
    datos: Mapping[str, object] | None = None

    def __post_init__(self) -> None:
        if self.estado not in ESTADOS_FUENTE_REGISTRO:
            raise ValueError(f"estado de fuente desconocido: {self.estado!r}")


@dataclass(frozen=True)
class FichaRegistros:
    """Lo que devuelve `ProveedorRegistros.consultar`: una sección por fuente consultada."""

    vehiculo: SeccionRegistro
    propietario: SeccionRegistro
    licencia: SeccionRegistro
    simit: SeccionRegistro


@dataclass(frozen=True)
class RegistroAuditoria:
    """Fila de `auditoria_log` que el adaptador completa con `rol = 'api'`, `ip`, `user_agent` y la marca de tiempo.

    `reporte_id`, `objeto_tipo` y `objeto_id` son las columnas propias de la fila, como las que escribe la base
    (`decision_registrada`, `evidencia.url_firmada`): `objeto_tipo` y `objeto_id` van juntos o no van.
    """

    accion: str
    actor_tipo: Literal["sistema", "integracion"]
    resultado: str
    actor_id: UUID | None = None
    cliente_integracion_id: UUID | None = None
    detalle: Mapping[str, object] = field(default_factory=dict)
    duracion_ms: int | None = None
    reporte_id: UUID | None = None
    objeto_tipo: str | None = None
    objeto_id: UUID | None = None

    def __post_init__(self) -> None:
        if not PATRON_ACCION_AUDITORIA.fullmatch(self.accion):
            raise ValueError(f"accion de auditoria fuera del patron: {self.accion!r}")
        if self.actor_tipo not in ACTORES_AUDITORIA:
            raise ValueError(f"actor_tipo de auditoria no admitido: {self.actor_tipo!r}")
        if not PATRON_RESULTADO_AUDITORIA.fullmatch(self.resultado):
            raise ValueError(f"resultado de auditoria fuera del patron: {self.resultado!r}")
        if (self.objeto_tipo is None) != (self.objeto_id is None):
            raise ValueError("objeto_tipo y objeto_id de auditoria van juntos")
        if self.objeto_tipo is not None and not PATRON_OBJETO_AUDITORIA.fullmatch(self.objeto_tipo):
            raise ValueError(f"objeto_tipo de auditoria fuera del patron: {self.objeto_tipo!r}")
        object.__setattr__(self, "detalle", dict(self.detalle))


__all__ = [
    "ACTORES_AUDITORIA",
    "LONGITUD_MAXIMA_CURSOR",
    "PATRON_CURSOR",
    "PATRON_OBJETO_AUDITORIA",
    "AccesoEvidencia",
    "AccesoFotograma",
    "AccesoOAuth",
    "AccesoVideoTemporal",
    "ClienteOAuth",
    "ConfirmacionDecision",
    "ConfirmacionPendiente",
    "ContextoRegistros",
    "Cursor",
    "CustodiaDecision",
    "DatosRecibo",
    "DecisionBase",
    "DecisionIntegracionBase",
    "DecisionIntegracionV1",
    "DecisionRegistradaV1",
    "DecisionSolicitudV1",
    "ESTADOS_FUENTE_REGISTRO",
    "EstadisticasIntegracionV1",
    "EstadoFuenteRegistro",
    "EventoCustodia",
    "ExpedienteFicha",
    "ExpedienteIntegracionV1",
    "FichaIntegradaV1",
    "FichaRegistros",
    "FiltrosListado",
    "FirmaDecision",
    "IngestaClipV1",
    "IngestaReporteV1",
    "LimitesClipV1",
    "ListadoReportesV1",
    "ProblemaV1",
    "ReciboClipOriginalV1",
    "ReciboOriginalV1",
    "RegistroAuditoria",
    "ReporteCreadoV1",
    "ResultadoCalendario",
    "RotacionOAuth",
    "SeccionRegistro",
    "SelloDecision",
    "SolicitudVideoTemporal",
    "TransaccionOAuth",
    "UrlEvidenciaV1",
    "VehiculoObjetivo",
    "VerificacionExpedienteV1",
    "a_iso8601",
    "a_minuto_utc",
    "instante",
]
