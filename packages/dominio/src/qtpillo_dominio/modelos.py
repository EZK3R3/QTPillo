"""Modelos de contrato (reexportados de `qtpillo_contratos`, nunca redefinidos) y tipos internos de los casos de uso.

Los tipos internos son `dataclass(frozen=True)` que viajan entre casos de uso y puertos; no cruzan la frontera HTTP.
Las fechas son `datetime` con zona: `a_iso8601` las serializa para los contratos, que las reciben como texto.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal
from uuid import UUID

from qtpillo_contratos import (
    DecisionRegistradaV1,
    DecisionSolicitudV1,
    IngestaReporteV1,
    ProblemaV1,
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
ACTORES_AUDITORIA: tuple[str, ...] = ("sistema", "integracion")


def a_iso8601(instante: datetime) -> str:
    """Texto RFC 3339 con desfase explícito; rechaza fechas sin zona para no publicar horas ambiguas."""
    if instante.tzinfo is None or instante.utcoffset() is None:
        raise ValueError("la fecha debe llevar zona horaria")
    return instante.isoformat()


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
class ResultadoCalendario:
    """Respuesta del calendario OTS: `prueba` binaria si respondió; `detalle` ⊆ {calendario, http_status, error}."""

    prueba: bytes | None
    detalle: Mapping[str, object] = field(default_factory=dict)


@dataclass(frozen=True)
class RegistroAuditoria:
    """Fila de `auditoria_log` que el adaptador completa con `rol = 'api'`, `ip`, `user_agent` y la marca de tiempo."""

    accion: str
    actor_tipo: Literal["sistema", "integracion"]
    resultado: str
    actor_id: UUID | None = None
    cliente_integracion_id: UUID | None = None
    detalle: Mapping[str, object] = field(default_factory=dict)
    duracion_ms: int | None = None

    def __post_init__(self) -> None:
        if not PATRON_ACCION_AUDITORIA.fullmatch(self.accion):
            raise ValueError(f"accion de auditoria fuera del patron: {self.accion!r}")
        if self.actor_tipo not in ACTORES_AUDITORIA:
            raise ValueError(f"actor_tipo de auditoria no admitido: {self.actor_tipo!r}")
        if not PATRON_RESULTADO_AUDITORIA.fullmatch(self.resultado):
            raise ValueError(f"resultado de auditoria fuera del patron: {self.resultado!r}")
        object.__setattr__(self, "detalle", dict(self.detalle))


__all__ = [
    "ACTORES_AUDITORIA",
    "AccesoEvidencia",
    "CustodiaDecision",
    "DatosRecibo",
    "DecisionBase",
    "DecisionRegistradaV1",
    "DecisionSolicitudV1",
    "EventoCustodia",
    "FirmaDecision",
    "IngestaReporteV1",
    "ProblemaV1",
    "ReciboOriginalV1",
    "RegistroAuditoria",
    "ReporteCreadoV1",
    "ResultadoCalendario",
    "SelloDecision",
    "UrlEvidenciaV1",
    "VerificacionExpedienteV1",
    "a_iso8601",
]
