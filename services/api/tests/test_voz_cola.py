"""DA-74 — `ColaVoz`: admisión acotada sin esperar, ejecutor propio, espera máxima cumplida a tiempo, cliente desconectado
y ciclo de vida (abrir y cerrar)."""

from __future__ import annotations

import asyncio
import threading
import time

import pytest

from qtpillo_api.voz.cola import ClienteDesconectado, ColaVoz
from qtpillo_api.voz.motor import VozNoDisponible, VozOcupada


def test_la_cola_admite_concurrencia_mas_espera_y_despues_rechaza_al_instante() -> None:
    cola = ColaVoz(concurrencia=1, en_espera=2, en_curso_por_identidad=5)
    turnos = [cola.tomar(f"ip:{i}") for i in range(3)]
    inicio = time.monotonic()
    with pytest.raises(VozOcupada) as exc:
        cola.tomar("ip:9")
    assert exc.value.motivo == "cola_llena" and time.monotonic() - inicio < 0.05
    turnos[0].liberar()
    turnos[0].liberar()
    assert cola.en_curso == 2
    cola.tomar("ip:9")


def test_como_mucho_dos_en_curso_por_identidad() -> None:
    cola = ColaVoz(concurrencia=1, en_espera=8, en_curso_por_identidad=2)
    primero, _ = cola.tomar("sub:a"), cola.tomar("sub:a")
    with pytest.raises(VozOcupada) as exc:
        cola.tomar("sub:a")
    assert exc.value.motivo == "identidad_ocupada"
    cola.tomar("sub:b")
    primero.liberar()
    cola.tomar("sub:a")


def test_el_trabajo_corre_en_el_ejecutor_propio_y_mide_la_espera() -> None:
    cola = ColaVoz(concurrencia=1)
    ejecucion = asyncio.run(cola.ejecutar(lambda: threading.current_thread().name))
    assert ejecucion.valor.startswith("qtpillo-voz") and ejecucion.espera_ms >= 0


def test_un_turno_que_no_empieza_a_tiempo_se_descarta_sin_correr() -> None:
    cola = ColaVoz(concurrencia=1, espera_segundos=0.1)
    bloqueo = threading.Event()
    corridos: list[str] = []

    async def escenario() -> None:
        largo = asyncio.ensure_future(cola.ejecutar(lambda: (bloqueo.wait(5), corridos.append("largo"))))
        await asyncio.sleep(0.05)
        segundo = asyncio.ensure_future(cola.ejecutar(lambda: corridos.append("segundo")))
        await asyncio.sleep(0.3)
        bloqueo.set()
        await largo
        with pytest.raises(VozOcupada) as exc:
            await segundo
        assert exc.value.motivo == "espera_vencida"

    asyncio.run(escenario())
    assert corridos == ["largo"]


def test_la_espera_maxima_se_cumple_a_tiempo_aunque_el_de_delante_tarde_mas() -> None:
    cola = ColaVoz(concurrencia=1, espera_segundos=0.3)
    bloqueo = threading.Event()
    corridos: list[str] = []

    async def escenario() -> float:
        largo = asyncio.ensure_future(cola.ejecutar(lambda: (bloqueo.wait(5), corridos.append("largo"))))
        await asyncio.sleep(0.05)
        inicio = time.monotonic()
        with pytest.raises(VozOcupada) as exc:
            await cola.ejecutar(lambda: corridos.append("segundo"))
        demora = time.monotonic() - inicio
        assert exc.value.motivo == "espera_vencida"
        assert not bloqueo.is_set(), "el 503 llega mientras el de delante sigue corriendo"
        bloqueo.set()
        await largo
        return demora

    demora = asyncio.run(escenario())
    time.sleep(0.05)
    assert 0.2 <= demora < 0.8, demora
    assert corridos == ["largo"], "el turno vencido se cancela sin correr"


def test_con_la_cola_cerrada_no_se_ejecuta_y_abrir_la_repone() -> None:
    cola = ColaVoz(concurrencia=1)
    cola.cerrar()
    cola.cerrar()
    assert not cola.abierta
    with pytest.raises(VozNoDisponible):
        asyncio.run(cola.ejecutar(lambda: 1))
    cola.abrir()
    assert cola.abierta and asyncio.run(cola.ejecutar(lambda: 7)).valor == 7


def test_si_el_cliente_se_va_mientras_espera_no_se_sintetiza() -> None:
    cola = ColaVoz(concurrencia=1, sondeo_segundos=0.02)
    bloqueo = threading.Event()
    corridos: list[str] = []
    se_fue = {"valor": False}

    async def desconectado() -> bool:
        return se_fue["valor"]

    async def escenario() -> None:
        largo = asyncio.ensure_future(cola.ejecutar(lambda: (bloqueo.wait(5), corridos.append("largo"))))
        await asyncio.sleep(0.05)
        esperando = asyncio.ensure_future(cola.ejecutar(lambda: corridos.append("huerfano"), desconectado=desconectado))
        await asyncio.sleep(0.05)
        se_fue["valor"] = True
        with pytest.raises(ClienteDesconectado):
            await asyncio.wait_for(esperando, 2)
        bloqueo.set()
        await largo

    asyncio.run(escenario())
    time.sleep(0.05)
    assert corridos == ["largo"]


def test_desde_configuracion_usa_los_defectos() -> None:
    from qtpillo_api.configuracion import ConfiguracionVoz

    cola = ColaVoz.desde_configuracion(ConfiguracionVoz())
    assert (cola._capacidad, cola._por_identidad_max, cola._espera) == (5, 2, 8.0)
    assert cola._ejecutor._max_workers == 1
