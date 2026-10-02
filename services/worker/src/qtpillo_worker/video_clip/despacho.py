"""Despacho automático de clips del worker de video (CA-worker-clips-automatico T2, D1/D7/D8).

Ciclo, por cada clip reclamable:

    recuperar colgados -> listar -> reclamar (posesión exclusiva) -> latido de lease ->
    ejecutar el procesamiento (inspection/remux/fotogramas/anonimización/hash/persistencia) ->
    cerrar clasificado (procesado | reencolar si reintentable | fallido terminal) ->
    disparar el motor de análisis posterior.

Reglas:

- La posesión la da `reclamar_clip` (RPC atómica): dos workers concurrentes no procesan el mismo
  clip; un lease vencido (worker interrumpido) vuelve a ser reclamable.
- Un fallo transitorio (`reintentable=true`) con intentos disponibles reencola; agotado o no
  reintentable queda en `fallido` conservado y visible, nunca `procesado`.
- El motor posterior (D8) no revierte el clip: si falla, queda `procesado` + auditoría.
- Todo el IO vive en `DependenciasDespacho` (repositorio RPC, Storage, detector, motor inyectado).
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from .orquestacion import ejecutar_procesamiento_clip

log = logging.getLogger("video_worker")

#: Presupuesto de intentos vigente para clips (D13: 1..10, nunca ampliado).
MAX_INTENTOS_CLIP = 10
#: Clips tomados por ciclo si no se especifica límite.
LIMITE_POR_CICLO = 4


@dataclass
class DependenciasDespacho:
    """Dependencias inyectables del despacho automático (todo IO vive aquí)."""

    repositorio: Any
    storage: Any
    worker_id: str
    detector: Any = None
    lease_s: int = 300
    heartbeat_interval_s: float = 30.0
    max_intentos: int = MAX_INTENTOS_CLIP
    limite: int = LIMITE_POR_CICLO
    #: Motor posterior inyectado: `callable(reporte_id) -> ResultadoAnalisisVideo | None`.
    motor: Callable[[str], Any] | None = None


class _Latido:
    """Hilo de latido que renueva el lease del clip mientras se procesa."""

    def __init__(self, deps: DependenciasDespacho, reporte_id: str) -> None:
        self._deps = deps
        self._reporte_id = reporte_id
        self._stop = threading.Event()
        self._hilo: threading.Thread | None = None

    def _objetivo(self) -> None:
        intervalo = max(1.0, float(self._deps.heartbeat_interval_s))
        while not self._stop.wait(intervalo):
            try:
                if not self._deps.repositorio.renovar(self._reporte_id):
                    # Posesión perdida: el cierre de este worker no podrá clobberear al nuevo.
                    return
            except Exception as exc:  # noqa: BLE001 - el latido no tumba la corrida
                log.warning("clip_latido_fallido reporte=%s %s", self._reporte_id, type(exc).__name__)
                return

    def iniciar(self) -> None:
        self._hilo = threading.Thread(target=self._objetivo, name="latido-clip", daemon=True)
        self._hilo.start()

    def detener(self) -> None:
        self._stop.set()
        if self._hilo is not None:
            self._hilo.join(timeout=1)


def _disparar_motor(reporte_id: str, deps: DependenciasDespacho) -> Any:
    """Dispara el motor posterior; un fallo NO revierte el clip (D8), solo se audita."""
    if not callable(deps.motor):
        return None
    try:
        return deps.motor(reporte_id)
    except Exception as exc:  # noqa: BLE001 - el motor no rompe el cierre del clip
        log.warning("clip_analisis_fallo reporte=%s %s", reporte_id, type(exc).__name__)
        try:
            deps.repositorio.auditar(
                "clip.analisis_fallo", reporte_id,
                {"etapa": "motor", "codigo": "video_no_completado"}, resultado="error",
            )
        except Exception:  # noqa: BLE001
            pass
        return None


def reclamar_y_procesar(reporte_id: str, deps: DependenciasDespacho) -> dict[str, Any]:
    """Reclama un clip en exclusiva, lo procesa, lo cierra y dispara el motor.

    Devuelve `{reporte_id, estado, cierre}`; `estado='no_reclamado'` si otro worker lo posee.
    """
    reclamo = deps.repositorio.reclamar(reporte_id)
    if not reclamo:
        return {"reporte_id": reporte_id, "estado": "no_reclamado", "cierre": None}

    latido = _Latido(deps, reporte_id)
    latido.iniciar()
    try:
        resultado = ejecutar_procesamiento_clip(
            reporte_id, repositorio=deps.repositorio, storage=deps.storage, detector=deps.detector
        )
    finally:
        latido.detener()

    cierre = deps.repositorio.cerrar(
        reporte_id,
        resultado.estado,
        etapa=resultado.etapa,
        codigo=resultado.codigo,
        reintentable=(resultado.estado == "fallido" and resultado.reintentable),
        max_intentos=deps.max_intentos,
    )

    if resultado.estado == "procesado":
        _disparar_motor(reporte_id, deps)

    return {
        "reporte_id": reporte_id,
        "estado": resultado.estado,
        "etapa": resultado.etapa,
        "codigo": resultado.codigo,
        "reintentable": resultado.reintentable,
        "cierre": cierre,
    }


def ciclo_despacho_clips(deps: DependenciasDespacho) -> dict[str, Any]:
    """Una pasada del despacho: recupera huérfanos, reclama y procesa hasta el límite."""
    try:
        recuperados = deps.repositorio.recuperar_colgados()
    except Exception as exc:  # noqa: BLE001
        log.warning("clip_recuperacion_fallida %s", type(exc).__name__)
        recuperados = 0

    pendientes = deps.repositorio.listar_reclamables(deps.limite)
    procesados = fallidos = no_reclamados = 0
    for reporte_id in pendientes:
        try:
            info = reclamar_y_procesar(reporte_id, deps)
        except Exception as exc:  # noqa: BLE001 - un clip no detiene el ciclo
            log.warning("clip_despacho_fallido reporte=%s %s", reporte_id, type(exc).__name__)
            continue
        if info["estado"] == "procesado":
            procesados += 1
        elif info["estado"] == "no_reclamado":
            no_reclamados += 1
        else:
            fallidos += 1

    return {
        "modo": "despacho-clips",
        "recuperados": int(recuperados),
        "tomados": len(pendientes),
        "procesados": procesados,
        "fallidos": fallidos,
        "no_reclamados": no_reclamados,
    }


__all__ = [
    "LIMITE_POR_CICLO",
    "MAX_INTENTOS_CLIP",
    "DependenciasDespacho",
    "ciclo_despacho_clips",
    "reclamar_y_procesar",
]