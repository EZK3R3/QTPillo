"""DA-74 — `LimitadorVoz`: costo por caracteres leídos en la ventana y por minuto, comprobación sin anotar, poda y la
base común con el asistente."""

from __future__ import annotations

from dataclasses import dataclass

import pytest

from qtpillo_api.rutas.errores import ProblemaHttp
from qtpillo_api.seguridad.limites import (
    COSTO_FIJO_VOZ,
    LimitadorAsistente,
    LimitadorVentana,
    LimitadorVoz,
    Marcas,
    iniciar_poda,
)


@dataclass
class Reloj:
    t: float = 1000.0

    def __call__(self) -> float:
        return self.t


def test_el_costo_son_los_caracteres_leidos_mas_uno_fijo() -> None:
    assert COSTO_FIJO_VOZ == 20 and LimitadorVoz.costo(600) == 620 and LimitadorVoz.costo(0) == 20


def test_la_ventana_suma_costos_y_el_retry_after_espera_a_que_quepa() -> None:
    reloj = Reloj()
    lim = LimitadorVoz(reloj=reloj, caracteres_por_ventana=1000, caracteres_por_minuto=1_000_000)
    lim.admitir("ip:1", 400)
    reloj.t = 1100.0
    lim.admitir("ip:1", 400)
    reloj.t = 1200.0
    with pytest.raises(ProblemaHttp) as exc:
        lim.admitir("ip:1", 300)
    assert (exc.value.status, exc.value.code) == (429, "limite_voz")
    assert exc.value.cabeceras["Retry-After"] == "400", "cabe cuando vence la primera marca (1000 + 600 - 1200)"
    lim.admitir("ip:1", 200)
    lim.admitir("ip:2", 900)
    reloj.t = 1601.0
    lim.admitir("ip:1", 300)


def test_presupuesto_global_por_minuto_en_caracteres() -> None:
    reloj = Reloj()
    lim = LimitadorVoz(reloj=reloj, caracteres_por_minuto=1000)
    lim.admitir("ip:1", 600)
    reloj.t += 20
    lim.admitir("ip:2", 300)
    with pytest.raises(ProblemaHttp) as exc:
        lim.admitir("sub:otra", 200)
    assert exc.value.code == "limite_voz" and exc.value.cabeceras["Retry-After"] == "40"
    reloj.t += 40
    lim.admitir("sub:otra", 200)


def test_comprobar_sin_registrar_no_anota_ni_guarda_la_identidad() -> None:
    lim = LimitadorVoz(reloj=Reloj(), caracteres_por_ventana=100)
    lim.admitir("ip:1", registrar=False)
    assert lim.identidades == 0
    lim.admitir("ip:1", 100)
    with pytest.raises(ProblemaHttp):
        lim.admitir("ip:1", registrar=False)
    assert lim._por_identidad["ip:1"].suma == 100


def test_un_rechazo_no_consume_y_la_poda_olvida_identidades() -> None:
    reloj = Reloj()
    lim = LimitadorVoz(reloj=reloj, caracteres_por_ventana=100, ventana_segundos=60)
    lim.admitir("sub:a", 100)
    for _ in range(5):
        with pytest.raises(ProblemaHttp):
            lim.admitir("sub:a", 1)
    assert lim.identidades == 1 and lim._por_identidad["sub:a"].suma == 100
    reloj.t += 61
    lim.podar()
    assert lim.identidades == 0
    lim.admitir("sub:a", 100)


def test_un_costo_mayor_que_el_presupuesto_nunca_cabe() -> None:
    lim = LimitadorVoz(reloj=Reloj(), caracteres_por_ventana=100, ventana_segundos=600)
    with pytest.raises(ProblemaHttp) as exc:
        lim.admitir("ip:1", 101)
    assert exc.value.cabeceras["Retry-After"] == "600"


def test_marcas_llevan_la_suma_al_dia() -> None:
    marcas = Marcas()
    marcas.anotar(1.0, 5)
    marcas.anotar(2.0, 7)
    assert marcas.suma == 12 and marcas.ultima == 2.0 and bool(marcas)
    marcas.olvidar_hasta(1.0)
    assert marcas.suma == 7 and len(marcas.marcas) == 1


def test_los_defectos_son_los_de_la_configuracion() -> None:
    lim = LimitadorVoz()
    assert (lim._maximo, lim._ventana, lim._global) == (15_000, 600.0, 6_000)


def test_voz_y_asistente_comparten_la_base_con_su_propio_code() -> None:
    assert issubclass(LimitadorVoz, LimitadorVentana) and issubclass(LimitadorAsistente, LimitadorVentana)
    reloj = Reloj()
    asistente = LimitadorAsistente(reloj=reloj, mensajes_por_ventana=1)
    voz = LimitadorVoz(reloj=reloj, caracteres_por_ventana=1)
    for limitador, code in ((asistente, "limite_asistente"), (voz, "limite_voz")):
        limitador.admitir("ip:1")
        with pytest.raises(ProblemaHttp) as exc:
            limitador.admitir("ip:1")
        assert exc.value.code == code


def test_iniciar_poda_tambien_poda_la_voz() -> None:
    reloj = Reloj()
    lim = LimitadorVoz(reloj=reloj, ventana_segundos=10)
    lim.admitir("ip:1", 50)
    reloj.t += 11
    detener = iniciar_poda([lim], periodo=0.01)
    try:
        for _ in range(200):
            if lim.identidades == 0:
                break
            detener.wait(0.01)
    finally:
        detener.set()
    assert lim.identidades == 0
