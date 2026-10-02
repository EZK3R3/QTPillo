"""Posesión de la corrida, plazo, apagado ordenado y archivo de latido.

La base se sustituye por un doble que implementa el contrato de la cola con
posesión: ``latir_analisis(id, worker_id, intento)`` devuelve ``false`` y los
cierres lanzan la guarda P0001 ``analisis_posesion_perdida`` cuando la corrida ya
no es de ese worker/intento; ``liberar_analisis`` la devuelve a ``pendiente`` sin
consumir intento. Los workers usan el adaptador productivo ``PostgresWorker``
con una conexión falsa, así que el SQL y la propagación de la posesión son los de
producción.
"""

from __future__ import annotations

import os
import re
import tempfile
import threading
import time
from types import SimpleNamespace

import pytest

from qtpillo_worker.adaptadores.postgres import CONEXION_TIMEOUT_S, PostgresWorker
from qtpillo_worker.config import ConfiguracionWorker
from qtpillo_worker.errores import CODIGO_POSESION_PERDIDA, CorridaAbortada
from qtpillo_worker.orquestacion.analisis import procesar_corrida
from qtpillo_worker.runtime import MARGEN_COLGADA_S, ControlCorrida, WorkerRuntime

AID = "00000000-0000-0000-0000-0000000000a1"


class _GuardaSql(Exception):
    """Excepción con la forma de psycopg para una guarda PL/pgSQL (P0001)."""

    sqlstate = "P0001"

    def __init__(self, mensaje: str) -> None:
        super().__init__(mensaje)
        self.diag = SimpleNamespace(message_primary=mensaje, sqlstate="P0001")


class _ColaFalsa:
    """Una fila de `analisis` con el contrato de posesión del lote de la cola."""

    def __init__(self) -> None:
        self.estado = "pendiente"
        self.worker_id: str | None = None
        self.intento = 0
        self.latidos: list[tuple[str, int]] = []
        self.cierres: list[tuple[str, str, int]] = []
        self.sql: list[str] = []

    def vencer_lease(self) -> None:
        """`recuperar_analisis_colgados`: la corrida vuelve a la cola."""
        self.estado = "pendiente"

    def _es_dueno(self, worker_id, intento) -> bool:
        return self.estado == "en_proceso" and worker_id == self.worker_id and intento == self.intento

    def ejecutar(self, sql: str, params: tuple):
        self.sql.append(sql)
        nombre = re.search(r"public\.(\w+)\(", sql).group(1)
        if nombre == "tomar_analisis":
            if self.estado != "pendiente":
                return None
            self.estado, self.worker_id = "en_proceso", params[0]
            self.intento += 1
            return {"analisis_id": AID, "reporte_id": None, "version": 1,
                    "intento": self.intento, "perfil_ejecucion_id": "p"}
        worker_id, intento = params[-2], params[-1]
        if nombre == "latir_analisis":
            vigente = self._es_dueno(worker_id, intento)
            if vigente:
                self.latidos.append((worker_id, intento))
            return {"vigente": vigente}
        if nombre == "liberar_analisis":
            if not self._es_dueno(worker_id, intento):
                return {"liberada": False}
            self.estado, self.worker_id = "pendiente", None
            self.intento -= 1  # sin consumir intento
            return {"liberada": True}
        if not self._es_dueno(worker_id, intento):
            raise _GuardaSql(f"{CODIGO_POSESION_PERDIDA}: la corrida es de otro worker")
        self.cierres.append((nombre, worker_id, intento))
        self.estado = {"completar_analisis": "completado"}.get(nombre, "pendiente")
        return None


class _Cursor:
    def __init__(self, cola: _ColaFalsa) -> None:
        self._cola, self._fila = cola, None
        self.description = None

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, sql, params=()):
        self._fila = self._cola.ejecutar(sql, tuple(params))

    def fetchone(self):
        return self._fila

    def fetchall(self):
        return [] if self._fila is None else [self._fila]


class _Conexion:
    def __init__(self, cola: _ColaFalsa) -> None:
        self._cola = cola

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def cursor(self):
        return _Cursor(self._cola)

    def commit(self):
        pass


def _worker(cola: _ColaFalsa) -> PostgresWorker:
    return PostgresWorker("postgres://doble", connect=lambda _url: _Conexion(cola))


# --- Adaptador: posesión propagada a cada función de la cola ---------------------

def test_dos_workers_lease_vencido_a_no_cierra_el_intento_de_b():
    cola = _ColaFalsa()
    a, b = _worker(cola), _worker(cola)
    trabajo_a = a.tomar_analisis("worker-a")
    assert trabajo_a["intento"] == 1
    assert a.latir_analisis(AID) is True

    cola.vencer_lease()
    trabajo_b = b.tomar_analisis("worker-b")
    assert trabajo_b["intento"] == 2

    # A ya no renueva ni cierra: la base rechaza su posesión (worker-a, 1).
    assert a.latir_analisis(AID) is False
    with pytest.raises(CorridaAbortada) as rechazo:
        a.completar_analisis(AID)
    assert rechazo.value.codigo == CODIGO_POSESION_PERDIDA and rechazo.value.cerrable is False
    with pytest.raises(CorridaAbortada):
        a.reintentar_analisis(AID, "error_ejecucion", "m")
    with pytest.raises(CorridaAbortada):
        a.marcar_analisis_incompleto_definitivo(AID, "senales_insuficientes", "m")
    assert cola.estado == "en_proceso" and cola.worker_id == "worker-b"
    assert cola.cierres == []

    # B, dueño del intento 2, cierra.
    assert b.latir_analisis(AID) is True
    b.completar_analisis(AID)
    assert cola.cierres == [("completar_analisis", "worker-b", 2)]


def test_cada_funcion_de_la_cola_lleva_worker_e_intento_con_cast():
    cola = _ColaFalsa()
    w = _worker(cola)
    w.tomar_analisis("worker-a")
    w.latir_analisis(AID)
    w.reintentar_analisis(AID, "MODELO_NO_DISPONIBLE", "m")
    for sql in cola.sql[1:]:
        assert "%s::text" in sql and "%s::integer" in sql, sql


def test_liberar_devuelve_la_corrida_sin_consumir_intento():
    cola = _ColaFalsa()
    w = _worker(cola)
    w.tomar_analisis("worker-a")
    assert w.liberar_analisis(AID, "worker-a", 1) is True
    assert cola.estado == "pendiente" and cola.intento == 0
    assert w.tomar_analisis("worker-a")["intento"] == 1


def test_conexion_con_connect_timeout():
    factory = PostgresWorker("postgres://x")._factory()
    assert factory.keywords == {"connect_timeout": CONEXION_TIMEOUT_S}
    assert CONEXION_TIMEOUT_S == 10


# --- Runtime: la corrida se aborta sin persistir --------------------------------

class _Llamadas:
    def __init__(self) -> None:
        self.persistio = False
        self.cierres: list[tuple] = []


def _deps_corrida(cola: _ColaFalsa, worker: PostgresWorker, llamadas: _Llamadas,
                  motor) -> dict:
    perfil = SimpleNamespace(clave="perfil-prueba")

    def persistir(*_args):
        llamadas.persistio = True

    def completar(aid):
        llamadas.cierres.append(("completar", aid))
        worker.completar_analisis(aid)

    def reintentar(aid, codigo, mensaje):
        llamadas.cierres.append(("reintentar", codigo))
        worker.reintentar_analisis(aid, codigo, mensaje)

    def marcar(aid, codigo, mensaje):
        llamadas.cierres.append(("marcar", codigo))
        worker.marcar_analisis_incompleto_definitivo(aid, codigo, mensaje)

    return {
        "tomar_analisis": lambda: worker.tomar_analisis("worker-a"),
        "perfil_por_id": lambda _pid: perfil,
        "registrar_acceso": lambda *_a: None,
        "descargar_origen": lambda ids: [],
        "buscar_vecinos": lambda _ids: [],
        "llamar_pixelguard": motor,
        "validar": lambda *_a, **_k: None,
        "persistir": persistir,
        "completar": completar,
        "reintentar": reintentar,
        "marcar_incompleto": marcar,
        "latir": worker.latir_analisis,
        "liberar": worker.liberar_analisis,
    }


def _cfg(**extra) -> ConfiguracionWorker:
    base = {"poll_interval_s": 0.001, "heartbeat_interval_s": 0.01,
            "max_run_seconds": 30, "apagado_margen_s": 0.1}
    base.update(extra)
    return ConfiguracionWorker("worker-a", "db", "url", "key", **base)


def _esperar(condicion, limite_s: float = 3.0) -> bool:
    fin = time.monotonic() + limite_s
    while time.monotonic() < fin:
        if condicion():
            return True
        time.sleep(0.005)
    return condicion()


def test_latido_rechazado_aborta_sin_persistir_ni_cerrar():
    cola = _ColaFalsa()
    worker, otro = _worker(cola), _worker(cola)
    llamadas = _Llamadas()

    def motor(*_args, **_kwargs):
        # Mientras el motor corre, el lease vence y otro worker toma el intento 2.
        _esperar(lambda: len(cola.latidos) >= 1)
        cola.vencer_lease()
        otro.tomar_analisis("worker-b")
        _esperar(lambda: control_abortado())
        return {"artefactos": [], "etapas": None}

    runtime = WorkerRuntime(_cfg(), {"corrida": lambda: _deps_corrida(cola, worker, llamadas, motor)})
    control_abortado = lambda: any(  # noqa: E731
        c.abortada for c, _ in runtime._corridas_vivas())
    decision = runtime.ejecutar_una()

    assert decision.accion == "abandonar" and decision.codigo == CODIGO_POSESION_PERDIDA
    assert llamadas.persistio is False
    assert llamadas.cierres == []
    assert cola.worker_id == "worker-b" and cola.estado == "en_proceso"


def test_plazo_agotado_deja_de_latir_y_reintenta_sin_persistir():
    cola = _ColaFalsa()
    worker = _worker(cola)
    llamadas = _Llamadas()

    def motor(*_args, **_kwargs):
        time.sleep(0.3)
        return {"artefactos": [], "etapas": None}

    runtime = WorkerRuntime(_cfg(max_run_seconds=0.1),
                            {"corrida": lambda: _deps_corrida(cola, worker, llamadas, motor)})
    decision = runtime.ejecutar_una()

    assert decision.accion == "reintentar_analisis" and decision.codigo == "analisis_tiempo_agotado"
    assert llamadas.persistio is False
    assert llamadas.cierres == [("reintentar", "analisis_tiempo_agotado")]
    assert cola.cierres == [("reintentar_analisis", "worker-a", 1)]
    # Sin latidos después del plazo (intervalo 0,01 s, plazo 0,1 s).
    assert len(cola.latidos) <= 12


def test_apagado_libera_la_corrida_en_curso_y_no_persiste_despues():
    cola = _ColaFalsa()
    worker = _worker(cola)
    llamadas = _Llamadas()
    en_motor, seguir = threading.Event(), threading.Event()

    def motor(*_args, **_kwargs):
        en_motor.set()
        seguir.wait(5)
        return {"artefactos": [], "etapas": None}

    runtime = WorkerRuntime(_cfg(), {"corrida": lambda: _deps_corrida(cola, worker, llamadas, motor)})
    hilo = threading.Thread(target=runtime.run, daemon=True)
    hilo.start()
    assert en_motor.wait(3)
    runtime.solicitar_apagado()
    hilo.join(5)
    assert not hilo.is_alive(), "run() vuelve tras el margen de apagado"
    assert cola.estado == "pendiente" and cola.intento == 0, "liberada sin consumir intento"

    seguir.set()  # la corrida colgada despierta tras la liberación
    assert _esperar(lambda: not runtime._corridas_vivas())
    assert llamadas.persistio is False
    assert llamadas.cierres == []


def test_apagado_espera_la_corrida_que_termina_dentro_del_margen():
    cola = _ColaFalsa()
    worker = _worker(cola)
    llamadas = _Llamadas()
    en_motor = threading.Event()

    def motor(*_args, **_kwargs):
        en_motor.set()
        time.sleep(0.05)
        return {"artefactos": [], "etapas": None}

    runtime = WorkerRuntime(_cfg(apagado_margen_s=2),
                            {"corrida": lambda: _deps_corrida(cola, worker, llamadas, motor)})
    hilo = threading.Thread(target=runtime.run, daemon=True)
    hilo.start()
    assert en_motor.wait(3)
    runtime.solicitar_apagado()
    hilo.join(5)
    assert llamadas.persistio is True
    assert cola.cierres == [("completar_analisis", "worker-a", 1)]


def test_tras_apagado_no_se_toma_trabajo():
    cola = _ColaFalsa()
    worker = _worker(cola)
    llamadas = _Llamadas()
    runtime = WorkerRuntime(_cfg(), {"corrida": lambda: _deps_corrida(
        cola, worker, llamadas, lambda *_a, **_k: {"artefactos": [], "etapas": None})})
    runtime.solicitar_apagado()
    assert runtime.ejecutar_una() is None
    assert cola.intento == 0


def test_procesar_corrida_sin_runtime_trata_latido_false_como_posesion_perdida():
    """La costura directa (arneses, CLIs) también respeta el `False` del latido."""
    llamadas = _Llamadas()
    deps = _deps_corrida(_ColaFalsa(), _worker(_ColaFalsa()), llamadas,
                         lambda *_a, **_k: {"artefactos": [], "etapas": None})
    deps["tomar_analisis"] = lambda: {"analisis_id": AID, "reporte_id": None,
                                      "intento": 1, "perfil_ejecucion_id": "p"}
    deps["latir"] = lambda _aid: False
    deps["inspeccionar_integridad"] = lambda *_a, **_k: []
    deps["productores_por_etapa"] = lambda _perfil: {}
    decision = procesar_corrida(deps)
    assert decision.accion == "abandonar"
    assert llamadas.persistio is False and llamadas.cierres == []


# --- Archivo de latido del HEALTHCHECK --------------------------------------------

def test_archivo_de_latido_se_toca_y_se_congela_con_una_corrida_colgada():
    with tempfile.TemporaryDirectory() as tmp:
        ruta = os.path.join(tmp, "latido")
        runtime = WorkerRuntime(_cfg(archivo_latido=ruta, max_run_seconds=10), {})
        runtime.tocar_latido()
        assert os.path.exists(ruta)
        os.utime(ruta, (0, 0))

        reloj = [1000.0]
        control = ControlCorrida(10, reloj=lambda: reloj[0])
        control.vincular({"analisis_id": AID, "intento": 1})
        runtime._corridas[1] = (control, None)
        reloj[0] += 10 + MARGEN_COLGADA_S + 1
        runtime.tocar_latido()
        assert os.path.getmtime(ruta) == 0, "corrida colgada: el HEALTHCHECK debe fallar"

        del runtime._corridas[1]
        runtime.tocar_latido()
        assert os.path.getmtime(ruta) > 0


def test_job_de_avisos_lento_no_retrasa_corridas_ni_latido():
    with tempfile.TemporaryDirectory() as tmp:
        ruta = os.path.join(tmp, "latido")
        en_job, soltar = threading.Event(), threading.Event()
        tomadas: list[int] = []

        def job():
            en_job.set()
            soltar.wait(5)  # pasada lenta: reintentos HTTP, goteo
            return {}

        runtime = WorkerRuntime(_cfg(archivo_latido=ruta), {
            "corrida": lambda: {"tomar_analisis": lambda: tomadas.append(1) or None},
            "job_avisos": job,
        })
        try:
            hilo = threading.Thread(target=runtime.run, kwargs={"max_cycles": 3}, daemon=True)
            hilo.start()
            assert en_job.wait(3)
            hilo.join(3)
            assert not hilo.is_alive(), "el bucle de corridas no espera al job de avisos"
            assert len(tomadas) == 3
            assert os.path.exists(ruta)
        finally:
            soltar.set()


def test_apagado_espera_al_aviso_en_vuelo_y_no_duplica_el_hilo():
    from qtpillo_worker.runtime import ESPERA_AVISOS_S

    en_job, terminado = threading.Event(), threading.Event()
    hilos_avisos: list[str] = []

    def job():
        hilos_avisos.append(threading.current_thread().name)
        en_job.set()
        time.sleep(0.3)  # aviso en vuelo: publicar y registrar
        terminado.set()
        return {}

    runtime = WorkerRuntime(_cfg(poll_interval_s=0.05), {
        "corrida": lambda: {"tomar_analisis": lambda: None}, "job_avisos": job})
    hilo = threading.Thread(target=runtime.run, daemon=True)
    hilo.start()
    assert en_job.wait(3)
    runtime.solicitar_apagado()
    hilo.join(5)
    assert not hilo.is_alive()
    assert terminado.is_set(), "run() espera al aviso en vuelo antes de volver"
    assert ESPERA_AVISOS_S <= 2

    # Un segundo run() con el hilo anterior vivo no arranca otro.
    bloqueo = threading.Event()
    runtime2 = WorkerRuntime(_cfg(), {"corrida": lambda: {"tomar_analisis": lambda: None},
                                      "job_avisos": lambda: bloqueo.wait(10) and {}})
    try:
        runtime2._arrancar_avisos()
        primero = runtime2._hilo_avisos
        runtime2._ready = True
        assert runtime2._arrancar_avisos() is None and runtime2._hilo_avisos is primero
    finally:
        bloqueo.set()
        runtime2._detener_avisos(esperar=True)


def test_despacho_de_video_lento_no_retrasa_corridas_ni_latido():
    with tempfile.TemporaryDirectory() as tmp:
        ruta = os.path.join(tmp, "latido")
        en_video, soltar = threading.Event(), threading.Event()
        tomadas: list[int] = []

        def job_video():
            en_video.set()
            soltar.wait(5)  # ffmpeg + EgoBlur por fotograma
            return {}

        runtime = WorkerRuntime(_cfg(archivo_latido=ruta), {
            "corrida": lambda: {"tomar_analisis": lambda: tomadas.append(1) or None},
            "job_video": job_video,
        })
        try:
            hilo = threading.Thread(target=runtime.run, kwargs={"max_cycles": 3}, daemon=True)
            hilo.start()
            assert en_video.wait(3)
            hilo.join(3)
            assert not hilo.is_alive() and len(tomadas) == 3 and os.path.exists(ruta)
        finally:
            soltar.set()
