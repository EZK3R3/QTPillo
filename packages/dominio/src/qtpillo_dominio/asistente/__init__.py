"""Asistente conversacional de QTPillo: conocimiento curado, herramientas en el dispositivo y modo guía sin IA.

`preparar_turno` valida y minimiza una `asistente_consulta.v1` antes de transmitir; `responder_asistente` produce los
`asistente_evento.v1` con un `MotorConversacional` (o la guía determinista si no hay motor). El servidor no guarda
conversaciones: todo el estado viaja en la consulta.
"""

from __future__ import annotations

from qtpillo_dominio.asistente.conocimiento import Conocimiento, ConocimientoInvalido, cargar_conocimiento
from qtpillo_dominio.asistente.conversacion import (
    LIMITES,
    LimitesConversacion,
    MetricasTurno,
    TurnoPreparado,
    preparar_turno,
    responder_asistente,
)
from qtpillo_dominio.asistente.herramientas import CATALOGO as HERRAMIENTAS_ASISTENTE
from qtpillo_dominio.asistente.instrucciones import PROMPT_VERSION
from qtpillo_dominio.asistente.privacidad import ocultar_datos_personales

__all__ = [
    "HERRAMIENTAS_ASISTENTE",
    "LIMITES",
    "PROMPT_VERSION",
    "Conocimiento",
    "ConocimientoInvalido",
    "LimitesConversacion",
    "MetricasTurno",
    "TurnoPreparado",
    "cargar_conocimiento",
    "ocultar_datos_personales",
    "preparar_turno",
    "responder_asistente",
]
