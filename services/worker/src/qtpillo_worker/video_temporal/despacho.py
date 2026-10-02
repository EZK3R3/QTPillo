"""Despacho automático del video temporal (CA-worker-clips-automatico T5, D10).

Mismo ciclo que el despacho de clips: lista solicitudes `pendiente`, reclama cada una en
exclusividad (lo hace `generar_video_temporal` vía `reclamar_video_temporal`), mantiene el lease
con un latido y cierra en `listo`/`fallido` según la clasificación del error. Al final purga los
vencidos con la retención común vigente (el TTL de la URL firmada no se toca).
"""

from __future__ import annotations

import logging
import threading
from dataclasses import dataclass
from typing import Any

from .generador import (
    DependenciasVideoTemporal,
    generar_video_temporal,
    purgar_videos_vencidos,
)

log = logging.getLogger("video_temporal")


class _LatidoTemporal:
    def __init__(self, repositorio: Any, solicitud_id: str, intervalo_s: float) -> None:
        self._repositorio = repositorio
        self._solicitud_id = solicitud_id
        self._intervalo = max(1.0, float(intervalo_s))
        self._stop = threading.Event()
        self._hilo: threading.Thread | None = None

    def _objetivo(self) -> None:
        while not self._stop.wait(self._intervalo):
            try:
                if not self._repositorio.renovar(self._solicitud_id):
                    return
            except Exception as exc:  # noqa: BLE001
                log.warning("video_temporal_latido_fallido solicitud=%s %s",
                            self._solicitud_id, type(exc).__name__)
                return

    def iniciar(self) -> None:
        self._hilo = threading.Thread(target=self._objetivo, name="latido-video-temporal", daemon=True)
        self._hilo.start()

    def detener(self) -> None:
        self._stop.set()
        if self._hilo is not None:
            self._hilo.join(timeout=1)


@dataclass
class DependenciasDespachoTemporal:
    video: DependenciasVideoTemporal
    heartbeat_interval_s: float = 30.0


def ciclo_despacho_video_temporal(
    deps: DependenciasDespachoTemporal, *, continuar: Any = None,
) -> dict[str, Any]:
    """Una pasada: genera las solicitudes pendientes y purga los vencidos.

    ``continuar`` falso (apagado del worker) corta la pasada antes de la siguiente solicitud.
    """
    pendientes = deps.video.repositorio.listar_pendientes()
    generados = fallidos = 0
    for solicitud_id in pendientes:
        if callable(continuar) and not continuar():
            break
        latido = _LatidoTemporal(deps.video.repositorio, solicitud_id, deps.heartbeat_interval_s)
        latido.iniciar()
        try:
            info = generar_video_temporal(solicitud_id, deps.video)
        except Exception as exc:  # noqa: BLE001 - una solicitud no detiene el ciclo
            log.warning("video_temporal_despacho_fallido solicitud=%s %s",
                        solicitud_id, type(exc).__name__)
            continue
        finally:
            latido.detener()
        estado = str(info.get("estado"))
        if estado == "listo":
            generados += 1
        elif estado == "fallido":
            fallidos += 1

    purgados = purgar_videos_vencidos(deps.video)
    return {
        "modo": "despacho-video-temporal",
        "pendientes": len(pendientes),
        "generados": generados,
        "fallidos": fallidos,
        "purgados": purgados,
    }


__all__ = ["DependenciasDespachoTemporal", "ciclo_despacho_video_temporal"]