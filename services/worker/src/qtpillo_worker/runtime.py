"""Supervisor continuo: polling pausado, readiness, latido, plazo y apagado ordenado.

Cada corrida tomada lleva un ``ControlCorrida``:

- **Latido con posesión.** Un hilo renueva el lease con ``latir_analisis``; si la
  base responde ``false`` (la corrida ya no es de este worker/intento), la corrida
  se aborta: no se persiste nada más ni se cierra.
- **Plazo.** Al superar ``WORKER_MAX_RUN_SECONDS`` el latido deja de renovarse y el
  próximo puerto de la corrida aborta; el cierre es ``reintentar_analisis`` con
  ``analisis_tiempo_agotado`` (backoff y consumo de intento, como un fallo
  transitorio). Si la corrida está colgada dentro de una llamada nativa, el lease
  vence y ``recuperar_analisis_colgados`` la reencola.
- **Puertos vigilados.** Los puertos de trabajo, escritura y cierre comprueban el
  control antes de actuar; escrituras y cierres se serializan con la liberación
  del apagado para no dejar una escritura a medias sobre una corrida devuelta.
- **Apagado ordenado.** SIGTERM/SIGINT dejan de tomar trabajo, conceden
  ``WORKER_SHUTDOWN_GRACE_S`` a la corrida en curso y, si no termina, la devuelven a
  ``pendiente`` con ``liberar_analisis`` (sin consumir intento).
- **Archivo de latido.** El bucle principal toca ``WORKER_HEALTH_FILE`` en cada vuelta
  (sin red); deja de hacerlo si una corrida supera su plazo en más de
  ``MARGEN_COLGADA_S``, y el HEALTHCHECK del contenedor lo reinicia.
- **Avisos salientes.** El job de avisos corre en su propio hilo (una pasada a la vez,
  cada ``WORKER_POLL_INTERVAL_S``): una pasada lenta no retrasa corridas ni latido.
"""

from __future__ import annotations

import logging
import os
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable

from .config import ConfiguracionWorker
from .errores import (
    CODIGO_APAGADO,
    CODIGO_POSESION_PERDIDA,
    CODIGO_TIEMPO_AGOTADO,
    CorridaAbortada,
    describir_error,
    posesion_perdida,
)
from .orquestacion.analisis import procesar_corrida
from .presupuesto import presupuesto_corrida

log = logging.getLogger(__name__)

#: Segundos sobre `WORKER_MAX_RUN_SECONDS` tras los cuales una corrida se considera
#: colgada: el archivo de latido deja de tocarse y el contenedor se reinicia.
MARGEN_COLGADA_S = 60
#: Espera máxima a que termine una escritura en curso antes de liberar al apagar.
ESPERA_ESCRITURA_S = 2
#: Espera máxima al hilo de avisos al apagar (tuvo ya el margen de apagado para cerrar
#: el aviso en curso): margen + escritura + esta espera caben en los 10 s de Swarm.
ESPERA_AVISOS_S = 2
#: Paso del bucle principal mientras espera corridas activas.
_PASO_ESPERA_S = 1.0

#: Puertos que hacen trabajo largo o leen: se comprueban antes de empezar.
PUERTOS_TRABAJO = frozenset({
    "perfil_por_id", "registrar_acceso", "descargar_origen", "descargar_derivada",
    "llamar_pixelguard", "coordinar_redaccion", "obtener_contexto_geotemporal_reporte",
    "coordinar_contexto", "preparar_duplicados", "buscar_vecinos",
    "obtener_embedding_ca5", "buscar_near_duplicates_ca5", "ejecutar_neurocnt",
    "leer_objetivo_vehiculo",
})
#: Puertos que escriben en la base o en Storage: se comprueban y se serializan
#: con la liberación del apagado.
PUERTOS_ESCRITURA = frozenset({
    "persistir", "persistir_parcial", "persistir_senales_deterministicas",
    "persistir_etapas_cierre", "persistir_contexto_geotemporal_reporte",
    "escribir_derivada", "confirmar_registro", "marcar_derivada_verificada",
    "registrar_clasificacion_vlm", "registrar_detecciones_vlm",
    "registrar_lectura_placa", "registrar_intento_placa", "registrar_fallo",
    "fijar_embedding_ca5", "declarar_origen", "registrar_evaluacion_corrida",
    "registrar_ficha_runt", "registrar_comparador_vehiculo",
})
#: Cierres de la corrida: permitidos tras agotar el plazo, nunca tras perder la
#: posesión o liberar por apagado.
PUERTOS_CIERRE = frozenset({"completar", "reintentar", "marcar_incompleto"})


@dataclass(frozen=True)
class EstadoRuntime:
    saludable: bool
    listo: bool
    apagando: bool
    trabajos_activos: int


class ControlCorrida:
    """Estado compartido entre la corrida, su latido y el apagado ordenado."""

    def __init__(self, max_run_seconds: float, *, reloj: Callable[[], float] = time.monotonic):
        self._reloj = reloj
        self._max_run_s = float(max_run_seconds)
        self._estado = threading.Lock()
        #: Escrituras y cierres en curso; la liberación del apagado lo toma.
        self.escritura = threading.RLock()
        self.terminada = threading.Event()
        self.analisis_id: Any = None
        self.intento: int | None = None
        self.inicio: float | None = None
        self.cerrada = False
        self._abortada: tuple[str, bool] | None = None

    def vincular(self, trabajo: dict[str, Any]) -> None:
        self.analisis_id = trabajo["analisis_id"]
        self.intento = int(trabajo.get("intento") or 0)
        self.inicio = self._reloj()

    @property
    def vence_en(self) -> float:
        return (self.inicio if self.inicio is not None else self._reloj()) + self._max_run_s

    def transcurrido_s(self) -> float:
        return 0.0 if self.inicio is None else self._reloj() - self.inicio

    def restante_s(self) -> float:
        return self._max_run_s - self.transcurrido_s()

    @property
    def vencida(self) -> bool:
        return self.inicio is not None and self.restante_s() <= 0

    @property
    def abortada(self) -> str | None:
        with self._estado:
            return None if self._abortada is None else self._abortada[0]

    def abortar(self, codigo: str, *, cerrable: bool) -> bool:
        """Registra el primer motivo de aborto; ``True`` si este fue el primero."""
        with self._estado:
            if self._abortada is not None:
                return False
            self._abortada = (codigo, cerrable)
            return True

    def _excepcion(self) -> CorridaAbortada | None:
        with self._estado:
            if self._abortada is None:
                return None
            codigo, cerrable = self._abortada
        return CorridaAbortada(codigo, cerrable=cerrable)

    def verificar(self) -> None:
        """Antes de un puerto de trabajo o escritura: aborta si no debe seguir."""
        if self.vencida:
            self.abortar(CODIGO_TIEMPO_AGOTADO, cerrable=True)
        exc = self._excepcion()
        if exc is not None:
            raise exc

    def verificar_cierre(self) -> None:
        """Antes de un cierre: solo lo impiden la posesión perdida o la liberación."""
        exc = self._excepcion()
        if exc is not None and not exc.cerrable:
            raise exc


def _envolver_puertos(deps: dict[str, Any], control: ControlCorrida) -> dict[str, Any]:
    """Copia de ``deps`` con los puertos vigilados por ``control``."""
    envueltos = dict(deps)

    def trabajo(fn: Callable[..., Any]) -> Callable[..., Any]:
        def puerto(*args: Any, **kwargs: Any) -> Any:
            control.verificar()
            return fn(*args, **kwargs)
        return puerto

    def escritura(fn: Callable[..., Any]) -> Callable[..., Any]:
        def puerto(*args: Any, **kwargs: Any) -> Any:
            with control.escritura:
                control.verificar()
                return fn(*args, **kwargs)
        return puerto

    def cierre(fn: Callable[..., Any]) -> Callable[..., Any]:
        def puerto(*args: Any, **kwargs: Any) -> Any:
            with control.escritura:
                control.verificar_cierre()
                try:
                    resultado = fn(*args, **kwargs)
                except CorridaAbortada as exc:
                    if exc.codigo == CODIGO_POSESION_PERDIDA:
                        control.abortar(exc.codigo, cerrable=False)
                    raise
                control.cerrada = True
                return resultado
        return puerto

    def latir(fn: Callable[..., Any]) -> Callable[..., Any]:
        def puerto(analisis_id: Any, *args: Any, **kwargs: Any) -> Any:
            control.verificar()
            if fn(analisis_id, *args, **kwargs) is False:
                control.abortar(CODIGO_POSESION_PERDIDA, cerrable=False)
                raise posesion_perdida()
            return True
        return puerto

    for nombre, valor in deps.items():
        if not callable(valor):
            continue
        if nombre in PUERTOS_TRABAJO:
            envueltos[nombre] = trabajo(valor)
        elif nombre in PUERTOS_ESCRITURA:
            envueltos[nombre] = escritura(valor)
        elif nombre in PUERTOS_CIERRE:
            envueltos[nombre] = cierre(valor)
        elif nombre == "latir":
            envueltos[nombre] = latir(valor)
    # La orquestación consulta el aborto vigente antes de decidir un cierre por
    # fallo: un puerto abortado puede llegar envuelto por un adaptador.
    envueltos["verificar_corrida"] = control.verificar
    return envueltos


class WorkerRuntime:
    def __init__(self, config: ConfiguracionWorker, deps: dict[str, Any], *,
                 sleeper: Callable[[float], None] = time.sleep,
                 reloj: Callable[[], float] = time.monotonic):
        self.config = config
        self.deps = deps
        self._sleep = sleeper
        self._reloj = reloj
        self._stop = threading.Event()
        #: Fin del bucle principal (apagado o `max_cycles`): detiene el hilo de avisos.
        self._fin_avisos = threading.Event()
        self._hilo_avisos: threading.Thread | None = None
        self._hilo_video: threading.Thread | None = None
        self._ready = False
        self._healthy = False
        self._active = 0
        self._lock = threading.Lock()
        self._readiness_logueada: bool | None = None
        self._corridas: dict[int, tuple[ControlCorrida, Callable[..., Any] | None]] = {}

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

    # --- Una corrida ------------------------------------------------------------
    def _latir_periodicamente(self, control: ControlCorrida, latir: Callable[..., Any]) -> None:
        intervalo = float(self.config.heartbeat_interval_s)
        while not control.terminada.wait(max(0.01, min(intervalo, control.restante_s()))):
            if control.abortada is not None or control.cerrada:
                return
            if control.vencida:
                # Sin renovar: si la corrida está colgada, el lease vence y la base
                # la reencola; si no, su próximo puerto la cierra con reintento.
                if control.abortar(CODIGO_TIEMPO_AGOTADO, cerrable=True):
                    log.warning("corrida_tiempo_agotado analisis=%s max_run_s=%s",
                                control.analisis_id, self.config.max_run_seconds)
                return
            try:
                try:
                    # Posesión explícita: el latido nunca renueva el intento de otro.
                    vigente = latir(control.analisis_id, self.config.worker_id, control.intento)
                except TypeError:
                    vigente = latir(control.analisis_id)
            except CorridaAbortada as exc:
                vigente = False if exc.codigo == CODIGO_POSESION_PERDIDA else True
            except Exception as exc:  # noqa: BLE001
                log.warning("worker_heartbeat_failed %s", describir_error(exc))
                continue
            if vigente is False:
                if control.abortar(CODIGO_POSESION_PERDIDA, cerrable=False):
                    log.warning("corrida_posesion_perdida analisis=%s", control.analisis_id)
                return

    def ejecutar_una(self) -> Any:
        if self._stop.is_set():
            return None
        with self._lock:
            self._active += 1
        control = ControlCorrida(self.config.max_run_seconds, reloj=self._reloj)
        clave = id(control)
        try:
            deps = self._dependencias_corrida()
            original_tomar = deps.get("tomar_analisis")
            latir_crudo = deps.get("latir", lambda _aid: None)
            liberar = deps.get("liberar")
            heartbeat_thread: threading.Thread | None = None

            def tomar():
                # Tras SIGTERM no se toma trabajo nuevo.
                if self._stop.is_set():
                    return None
                trabajo = original_tomar()
                if trabajo:
                    control.vincular(trabajo)
                    with self._lock:
                        self._corridas[clave] = (control, liberar)
                    nonlocal heartbeat_thread
                    heartbeat_thread = threading.Thread(
                        target=self._latir_periodicamente, args=(control, latir_crudo),
                        name="latido-corrida", daemon=True)
                    heartbeat_thread.start()
                return trabajo

            deps = _envolver_puertos(dict(deps), control)
            deps["tomar_analisis"] = tomar
            try:
                with presupuesto_corrida(time.monotonic() + float(self.config.max_run_seconds)):
                    return procesar_corrida(deps)
            finally:
                control.terminada.set()
                if heartbeat_thread is not None:
                    heartbeat_thread.join(timeout=1)
        finally:
            with self._lock:
                self._corridas.pop(clave, None)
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

    def _bucle_avisos(self) -> None:
        """Avisos salientes en su propio hilo: una pasada lenta (reintentos HTTP, goteo)
        nunca retrasa las corridas ni el archivo de latido del HEALTHCHECK. Una sola
        pasada a la vez; entre pasadas espera `WORKER_POLL_INTERVAL_S`."""
        while not self._stop.is_set() and not self._fin_avisos.is_set():
            if self._ready:
                self.ejecutar_job_avisos()
            self._fin_avisos.wait(float(self.config.poll_interval_s))

    def _arrancar_avisos(self) -> threading.Thread | None:
        """Un solo hilo de avisos por proceso: si el anterior sigue vivo no se arranca otro."""
        if not callable(self.deps.get("job_avisos")):
            return None
        anterior = self._hilo_avisos
        if anterior is not None and anterior.is_alive():
            anterior.join(timeout=ESPERA_AVISOS_S)
            if anterior.is_alive():
                log.warning("worker_avisos_hilo_previo_vivo")
                return None
        self._fin_avisos.clear()
        # Daemon: si una pasada no termina en la espera del apagado, no retiene el
        # proceso; el aviso queda reclamado y vuelve a la cola al vencer el reclamo.
        hilo = threading.Thread(target=self._bucle_avisos, name="avisos", daemon=True)
        self._hilo_avisos = hilo
        hilo.start()
        return hilo

    def _detener_avisos(self, *, esperar: bool) -> None:
        self._fin_avisos.set()
        hilo = self._hilo_avisos
        if esperar and hilo is not None and hilo.is_alive():
            # El job deja de publicar avisos nuevos al ver el apagado (`continuar`); se
            # espera a que registre el que tenía en vuelo.
            hilo.join(timeout=ESPERA_AVISOS_S)
            if hilo.is_alive():
                log.warning("apagado_avisos_en_curso espera_s=%s", ESPERA_AVISOS_S)

    def ejecutar_job_video(self) -> Any:
        """Una pasada del despacho de video (clips + video temporal); aislada del ciclo de corridas."""
        job = self.deps.get("job_video")
        if not callable(job):
            return None
        try:
            return job()
        except Exception as exc:  # noqa: BLE001 — el video no tumba el worker
            log.warning("worker_video_failed %s", describir_error(exc))
            return None

    def _bucle_video(self) -> None:
        """Despacho de video (clips y video temporal) en su propio hilo: una pasada con
        ffmpeg y EgoBlur por fotograma puede durar minutos y nunca debe retrasar las
        corridas de foto ni el archivo de latido. Una pasada a la vez."""
        while not self._stop.is_set() and not self._fin_avisos.is_set():
            if self._ready:
                self.ejecutar_job_video()
            self._fin_avisos.wait(float(self.config.poll_interval_s))

    def _arrancar_video(self) -> threading.Thread | None:
        """Un solo hilo de video por proceso; el clip en curso conserva su lease y su latido."""
        if not callable(self.deps.get("job_video")):
            return None
        anterior = self._hilo_video
        if anterior is not None and anterior.is_alive():
            log.warning("worker_video_hilo_previo_vivo")
            return None
        hilo = threading.Thread(target=self._bucle_video, name="video", daemon=True)
        self._hilo_video = hilo
        hilo.start()
        return hilo

    # --- Bucle continuo -----------------------------------------------------------
    def _dormir(self, segundos: float) -> None:
        if self._sleep is time.sleep:
            # Interrumpible por SIGTERM: el apagado no espera el poll completo.
            self._stop.wait(segundos)
        else:
            self._sleep(segundos)

    def _corridas_vivas(self) -> list[tuple[ControlCorrida, Callable[..., Any] | None]]:
        with self._lock:
            return list(self._corridas.values())

    def hay_corrida_colgada(self) -> bool:
        limite = float(self.config.max_run_seconds) + MARGEN_COLGADA_S
        return any(control.transcurrido_s() > limite for control, _ in self._corridas_vivas())

    def tocar_latido(self) -> None:
        """Toca el archivo del HEALTHCHECK salvo que una corrida esté colgada."""
        ruta = getattr(self.config, "archivo_latido", "")
        if not ruta:
            return
        if self.hay_corrida_colgada():
            log.error("worker_corrida_colgada max_run_s=%s", self.config.max_run_seconds)
            return
        try:
            with open(ruta, "a", encoding="utf-8"):
                pass
            os.utime(ruta, None)
        except OSError as exc:
            log.warning("worker_latido_archivo_fallido %s", describir_error(exc))

    def _lanzar(self) -> threading.Thread:
        def objetivo() -> None:
            try:
                self.ejecutar_una()
            except Exception as exc:  # noqa: BLE001
                self._healthy = False
                self._ready = False
                log.error("worker_cycle_failed %s", describir_error(exc))

        # Daemon: una corrida colgada en código nativo no impide que el proceso
        # termine tras liberarla en el apagado.
        hilo = threading.Thread(target=objetivo, name="corrida", daemon=True)
        hilo.start()
        return hilo

    def _esperar(self, hilos: list[threading.Thread]) -> None:
        while True:
            vivos = [hilo for hilo in hilos if hilo.is_alive()]
            if not vivos or self._stop.is_set():
                return
            for hilo in vivos:
                hilo.join(timeout=_PASO_ESPERA_S / len(vivos))
            self.tocar_latido()

    def apagar_ordenadamente(self) -> list[Any]:
        """Margen corto a las corridas en curso; las que no terminan vuelven a la cola."""
        limite = self._reloj() + float(getattr(self.config, "apagado_margen_s", 0) or 0)
        while self._corridas_vivas() and self._reloj() < limite:
            time.sleep(min(0.2, max(0.0, limite - self._reloj())))
        liberadas: list[Any] = []
        for control, liberar in self._corridas_vivas():
            if control.cerrada or control.terminada.is_set():
                continue
            adquirida = control.escritura.acquire(timeout=ESPERA_ESCRITURA_S)
            try:
                control.abortar(CODIGO_APAGADO, cerrable=False)
                if not adquirida:
                    # Escritura en curso: devolverla ahora la dejaría a medias. El
                    # lease vence sin latido y la base la reencola.
                    log.warning("apagado_liberacion_omitida analisis=%s motivo=escritura_en_curso",
                                control.analisis_id)
                    continue
                if control.cerrada or not callable(liberar):
                    continue
                try:
                    liberar(control.analisis_id, self.config.worker_id, control.intento)
                    liberadas.append(control.analisis_id)
                    log.warning("apagado_corrida_liberada analisis=%s intento=%s",
                                control.analisis_id, control.intento)
                except Exception as exc:  # noqa: BLE001
                    log.warning("apagado_liberacion_fallida analisis=%s %s",
                                control.analisis_id, describir_error(exc))
            finally:
                if adquirida:
                    control.escritura.release()
        return liberadas

    def run(self, *, max_cycles: int | None = None) -> None:
        self.comprobar_dependencias()
        # `_arrancar_avisos` limpia el evento de fin de los jobs de fondo (avisos y video).
        self._arrancar_avisos()
        self._arrancar_video()
        try:
            self._bucle_corridas(max_cycles)
        finally:
            self._detener_avisos(esperar=self._stop.is_set())

    def _bucle_corridas(self, max_cycles: int | None) -> None:
        cycles = 0
        while not self._stop.is_set() and (max_cycles is None or cycles < max_cycles):
            self.tocar_latido()
            if not self._ready:
                self._dormir(self.config.poll_interval_s)
                self.comprobar_dependencias()
                cycles += 1
                continue
            hilos = []
            for _ in range(self.config.concurrency):
                if self._stop.is_set():
                    break
                hilos.append(self._lanzar())
            self._esperar(hilos)
            if self._stop.is_set():
                break
            self._dormir(self.config.poll_interval_s)
            cycles += 1
        if self._stop.is_set():
            log.info("worker_apagando corridas_activas=%d", len(self._corridas_vivas()))
            self.apagar_ordenadamente()
