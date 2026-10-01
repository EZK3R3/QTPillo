"""Presupuesto de tiempo de la corrida en curso, visible para los adaptadores.

El runtime fija, en el hilo de cada corrida, el instante (``time.monotonic``) en
que vence ``WORKER_MAX_RUN_SECONDS``. Los adaptadores de red lo consultan para
acotar su propio plazo: una llamada nunca espera más allá del final de la corrida.
Fuera de una corrida del runtime (pruebas, CLIs) no hay límite y cada adaptador
conserva su timeout configurado.
"""

from __future__ import annotations

import threading
import time
from contextlib import contextmanager
from typing import Iterator

_local = threading.local()


@contextmanager
def presupuesto_corrida(vence_en: float) -> Iterator[None]:
    """Fija el vencimiento (reloj monotónico) de la corrida del hilo actual."""
    anterior = getattr(_local, "vence_en", None)
    _local.vence_en = float(vence_en)
    try:
        yield
    finally:
        _local.vence_en = anterior


def restante_s() -> float | None:
    """Segundos que le quedan a la corrida del hilo; ``None`` sin presupuesto."""
    vence_en = getattr(_local, "vence_en", None)
    if vence_en is None:
        return None
    return vence_en - time.monotonic()


def acotar_s(timeout_s: float) -> float:
    """``timeout_s`` acotado al presupuesto restante (nunca negativo)."""
    restante = restante_s()
    if restante is None:
        return float(timeout_s)
    return max(0.0, min(float(timeout_s), restante))


__all__ = ["acotar_s", "presupuesto_corrida", "restante_s"]
