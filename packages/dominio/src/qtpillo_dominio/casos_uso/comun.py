"""Utilidades compartidas por los casos de uso: auditoría que nunca rompe la respuesta y duración en milisegundos."""

from __future__ import annotations

import logging
from datetime import datetime

from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import Auditor

_log = logging.getLogger("qtpillo_dominio")


def auditar_sin_fallar(auditor: Auditor, registro: RegistroAuditoria) -> bool:
    """Registra la auditoría; si el puerto falla, deja constancia en el log del proceso (sin PII) y sigue."""
    try:
        auditor.auditar(registro)
    except Exception:  # noqa: BLE001 — un fallo de auditoría no cambia el desenlace del caso de uso
        _log.warning("auditoria no registrada accion=%s resultado=%s", registro.accion, registro.resultado)
        return False
    return True


def milisegundos(inicio: datetime, fin: datetime) -> int:
    return max(0, int((fin - inicio).total_seconds() * 1000))


__all__ = ["auditar_sin_fallar", "milisegundos"]
