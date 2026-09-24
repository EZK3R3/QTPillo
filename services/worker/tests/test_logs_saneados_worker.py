"""Logs del worker sin datos personales ni secretos, sondas con clase y SQLSTATE,
y accesos auditados que no sobreviven a su corrida."""

from __future__ import annotations

import logging
import threading

from qtpillo_worker.__main__ import AccesosPorCorrida
from qtpillo_worker.config import ConfiguracionWorker
from qtpillo_worker.errores import describir_error, sanear_log
from qtpillo_worker.runtime import WorkerRuntime


class _ErrorSql(RuntimeError):
    sqlstate = "08006"

    def __init__(self) -> None:
        super().__init__(
            "conexion fallida postgresql://worker:clave@db.interna:5432/qtpillo "
            "token=abc123 https://x.supabase.co/storage/v1/object/sign/a.jpg?token=eyJh")


def test_sanear_log_retira_urls_credenciales_y_datos_personales() -> None:
    texto = (
        "fallo https://proyecto.supabase.co/storage/v1/object/sign/x.jpg?token=secreto "
        "postgresql://u:p@host/db Bearer abc.def api_key=sk-XYZ123 "
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.firma correo persona@correo.test "
        "placa ABC123 cedula 1020304050 ruta /home/usuario/archivo\nsegunda linea"
    )
    limpio = sanear_log(texto, 500)
    for prohibido in ("supabase.co", "token=secreto", "u:p@host", "abc.def", "sk-XYZ123",
                      "eyJhbGci", "persona@correo.test", "ABC123", "1020304050",
                      "/home/usuario", "\n"):
        assert prohibido not in limpio, prohibido
    assert limpio.startswith("fallo [url]")


def test_sanear_log_conserva_codigos_de_contrato() -> None:
    assert sanear_log("error_codigo_invalido: no MODELO_NO_DISPONIBLE") == (
        "error_codigo_invalido: no MODELO_NO_DISPONIBLE")
    assert sanear_log("x" * 500) == "x" * 200


def test_describir_error_no_incluye_el_mensaje() -> None:
    descripcion = describir_error(_ErrorSql())
    assert descripcion == "clase=_ErrorSql sqlstate=08006 codigo=-"


def test_sonda_que_lanza_registra_clase_y_sqlstate_sin_mensaje(caplog) -> None:
    def sonda() -> bool:
        raise _ErrorSql()

    runtime = WorkerRuntime(
        ConfiguracionWorker("w", "db", "url", "key", poll_interval_s=0.001),
        {"comprobar_postgres": sonda, "comprobar_storage": lambda: True},
    )
    with caplog.at_level(logging.WARNING, logger="qtpillo_worker.runtime"):
        assert runtime.comprobar_dependencias() is False
        assert runtime.comprobar_dependencias() is False
    registros = [r.getMessage() for r in caplog.records if "worker_no_listo" in r.getMessage()]
    assert len(registros) == 1, "una línea por transición de readiness"
    assert "clase=_ErrorSql" in registros[0] and "sqlstate=08006" in registros[0]
    for prohibido in ("clave", "db.interna", "supabase.co", "abc123", "eyJh"):
        assert prohibido not in caplog.text


def test_accesos_por_corrida_no_sobreviven_a_la_corrida() -> None:
    accesos = AccesosPorCorrida()
    accesos.reiniciar()
    accesos.fijar("ev-1", {"bucket": "b", "ruta_storage": "r"})
    assert accesos.obtener("ev-1") == {"bucket": "b", "ruta_storage": "r"}
    accesos.reiniciar()
    assert accesos.obtener("ev-1") is None


def test_accesos_por_corrida_aislados_entre_hilos() -> None:
    accesos = AccesosPorCorrida()
    accesos.fijar("ev-1", {"ruta_storage": "principal"})
    visto: dict[str, object] = {}

    def otra_corrida() -> None:
        accesos.reiniciar()
        visto["antes"] = accesos.obtener("ev-1")
        accesos.fijar("ev-1", {"ruta_storage": "otra"})

    hilo = threading.Thread(target=otra_corrida)
    hilo.start()
    hilo.join()
    assert visto["antes"] is None
    assert accesos.obtener("ev-1") == {"ruta_storage": "principal"}
