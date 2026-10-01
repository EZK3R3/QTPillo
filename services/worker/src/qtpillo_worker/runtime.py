"""Supervisor continuo: polling pausado, readiness, latido y apagado seguro."""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, Callable

from .config import ConfiguracionWorker
from .errores import describir_error
from .orquestacion.analisis import procesar_corrida

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class EstadoRuntime:
    saludable: bool
    listo: bool
    apagando: bool
    trabajos_activos: int


class WorkerRuntime:
    def __init__(self, config: ConfiguracionWorker, deps: dict[str, Any], *, sleeper: Callable[[float], None] = time.sleep):
        self.config = config
        self.deps = deps
        self._sleep = sleeper
        self._stop = threading.Event()
        self._ready = False
        self._healthy = False
        self._active = 0
        self._lock = threading.Lock()
        self._readiness_logueada: bool | None = None

    @property
    def estado(self) -> EstadoRuntime:
        with self._lock:
            return EstadoRuntime(self._healthy, self._ready, self._stop.is_set(), self._active)

    def readiness(self) -> bool:
        return self._ready and not self._stop.is_set()

    def health(self) -> bool:
        return self._healthy

    def comprobar_dependencias(self) -> bool:
        sondas = sorted(
            nombre for nombre in self.deps
            if nombre.startswith("comprobar_") and nombre != "comprobar_dependencias"
        )
        if sondas:
            causas: dict[str, str] = {}
            fallidas = [nombre for nombre in sondas if not self._sonda_lista(nombre, causas)]
            ok = not fallidas
            if ok and self._readiness_logueada is not True:
                log.info("worker_listo")
            elif not ok and self._readiness_logueada is not False:
                # Una línea por transición: sondas caídas y, si lanzaron, clase y
                # SQLSTATE de la excepción; nunca su mensaje.
                log.warning("worker_no_listo: %s causas=%s", fallidas, causas or "-")
            self._readiness_logueada = ok
        else:
            try:
                checker = self.deps.get("comprobar_dependencias")
                ok = bool(checker()) if checker else True
            except Exception as exc:  # noqa: BLE001
                log.error("worker_dependency_unavailable %s", describir_error(exc))
                ok = False
        self._healthy = ok
        self._ready = ok
        return ok

    def _sonda_lista(self, nombre: str, causas: dict[str, str] | None = None) -> bool:
        try:
            return bool(self.deps[nombre]())
        except Exception as exc:  # noqa: BLE001
            if causas is not None:
                causas[nombre] = describir_error(exc)
            return False

    def solicitar_apagado(self) -> None:
        self._stop.set()
        self._ready = False

    def _dependencias_corrida(self) -> dict[str, Any]:
        return self.deps["corrida"]() if callable(self.deps.get("corrida")) else self.deps

    def ejecutar_una(self) -> Any:
        if self._stop.is_set():
            return None
        with self._lock:
            self._active += 1
        try:
            deps = self._dependencias_corrida()
            original_tomar = deps.get("tomar_analisis")
            original_latir = deps.get("latir", lambda _aid: None)
            heartbeat_stop = threading.Event()
            heartbeat_thread: threading.Thread | None = None
            adquirido: dict[str, Any] = {}

            def tomar():
                trabajo = original_tomar()
                if trabajo:
                    adquirido.update(trabajo)
                    def heartbeat() -> None:
                        while not heartbeat_stop.wait(self.config.heartbeat_interval_s):
                            try:
                                original_latir(trabajo["analisis_id"])
                            except Exception as exc:  # noqa: BLE001
                                log.warning("worker_heartbeat_failed %s", describir_error(exc))
                    nonlocal heartbeat_thread
                    heartbeat_thread = threading.Thread(target=heartbeat, daemon=True)
                    heartbeat_thread.start()
                return trabajo

            deps = dict(deps)
            deps["tomar_analisis"] = tomar
            try:
                return procesar_corrida(deps)
            finally:
                heartbeat_stop.set()
                if heartbeat_thread is not None:
                    heartbeat_thread.join(timeout=1)
        finally:
            with self._lock:
                self._active -= 1

    def run_once(self) -> Any:
        if not self.comprobar_dependencias() or self._stop.is_set():
            return None
        return self.ejecutar_una()

    def ejecutar_job_avisos(self) -> Any:
        """Una pasada del job de avisos salientes si está cableado; aislada del ciclo de corridas."""
        job = self.deps.get("job_avisos")
        if not callable(job):
            return None
        try:
            return job()
        except Exception as exc:  # noqa: BLE001 — el job de avisos no tumba el worker
            log.warning("worker_avisos_failed %s", describir_error(exc))
            return None

    def run(self, *, max_cycles: int | None = None) -> None:
        self.comprobar_dependencias()
        cycles = 0
        with ThreadPoolExecutor(max_workers=self.config.concurrency) as executor:
            while not self._stop.is_set() and (max_cycles is None or cycles < max_cycles):
                if not self._ready:
                    self._sleep(self.config.poll_interval_s)
                    self.comprobar_dependencias()
                    cycles += 1
                    continue
                self.ejecutar_job_avisos()
                futures = []
                for _ in range(self.config.concurrency):
                    if self._stop.is_set():
                        break
                    future = executor.submit(self.ejecutar_una)
                    futures.append(future)
                for future in futures:
                    try:
                        future.result()
                    except Exception as exc:  # noqa: BLE001
                        self._healthy = False
                        self._ready = False
                        log.error("worker_cycle_failed %s", describir_error(exc))
                self._sleep(self.config.poll_interval_s)
                cycles += 1


