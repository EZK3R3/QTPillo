"""Casos de uso de QTPillo compartidos por `services/api` y `services/mcp`.

Recibir un original, ingerir un reporte, firmar la URL de una evidencia, registrar una decisión, verificar un expediente,
autenticar un cliente de integración y consultar, listar, medir y decidir por integración se implementan UNA vez aquí, siempre con la identidad del llamante (JWT del
usuario reenviado o api key) y nunca con `service_role` (la única excepción, firmar la URL, vive en un puerto).
El asistente conversacional (`qtpillo_dominio.asistente`) prepara y responde turnos con un `MotorConversacional`.

Fronteras: solo `pydantic` y `qtpillo_contratos`; sin transporte, SQL ni criptografía (puertos en `puertos.py`).
"""

from __future__ import annotations

from qtpillo_dominio.asistente import (
    MetricasTurno,
    TurnoPreparado,
    cargar_conocimiento,
    preparar_turno,
    responder_asistente,
)
from qtpillo_dominio.casos_uso import (
    autenticar_cliente,
    consultar_expediente,
    decidir_integracion,
    estadisticas,
    ingerir_reporte,
    listar_reportes,
    recibir_original,
    registrar_decision,
    url_evidencia,
    verificar_expediente,
    verificar_integridad_integracion,
)
from qtpillo_dominio.errores import ErrorDominio, TipoError
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.modelos import (
    AccesoEvidencia,
    Cursor,
    DatosRecibo,
    DecisionBase,
    DecisionIntegracionBase,
    EventoCustodia,
    FiltrosListado,
    RegistroAuditoria,
    ResultadoCalendario,
)
from qtpillo_dominio.puertos import MotorConversacional, PeticionMotor

__all__ = [
    "AccesoEvidencia",
    "ClienteIntegracion",
    "Cursor",
    "DatosRecibo",
    "DecisionBase",
    "DecisionIntegracionBase",
    "ErrorDominio",
    "EventoCustodia",
    "FiltrosListado",
    "MetricasTurno",
    "MotorConversacional",
    "PeticionMotor",
    "RegistroAuditoria",
    "ResultadoCalendario",
    "TipoError",
    "TurnoPreparado",
    "Usuario",
    "autenticar_cliente",
    "cargar_conocimiento",
    "consultar_expediente",
    "decidir_integracion",
    "estadisticas",
    "ingerir_reporte",
    "listar_reportes",
    "preparar_turno",
    "recibir_original",
    "registrar_decision",
    "responder_asistente",
    "url_evidencia",
    "verificar_expediente",
    "verificar_integridad_integracion",
]
