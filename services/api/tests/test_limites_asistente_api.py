"""AS-R15 / DD-04 / DD-09 — `LimitadorAsistente`: ventana por identidad, presupuesto global, cupos con arrendamiento e IP."""

from __future__ import annotations

import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path

import pytest
from starlette.requests import Request

from qtpillo_api.rutas.errores import ProblemaHttp
from qtpillo_api.seguridad.limites import LimitadorAsistente, iniciar_poda, ip_de, normalizar_ip


@dataclass
class Reloj:
    t: float = 1000.0

    def __call__(self) -> float:
        return self.t


def limitador(reloj: Reloj, **cambios: float) -> LimitadorAsistente:
    return LimitadorAsistente(reloj=reloj, **cambios)


def test_ac_15_1_el_mensaje_21_en_10_minutos_es_429_con_retry_after() -> None:
    reloj = Reloj()
    lim = limitador(reloj, global_por_minuto=1000)
    for i in range(20):
        reloj.t = 1000.0 + i * 10
        lim.admitir("ip:181.51.0.10")
    reloj.t = 1300.0
    with pytest.raises(ProblemaHttp) as exc:
        lim.admitir("ip:181.51.0.10")
    assert exc.value.status == 429 and exc.value.code == "limite_asistente"
    assert exc.value.cabeceras["Retry-After"] == "300"
    lim.admitir("ip:181.51.0.11")
    reloj.t = 1600.0
    lim.admitir("ip:181.51.0.10")


def test_presupuesto_global_por_minuto() -> None:
    reloj = Reloj()
    lim = limitador(reloj, global_por_minuto=3)
    for i in range(3):
        lim.admitir(f"ip:10.0.0.{i}")
    reloj.t += 15
    with pytest.raises(ProblemaHttp) as exc:
        lim.admitir("ip:10.0.0.9")
    assert exc.value.cabeceras["Retry-After"] == "45"
    reloj.t += 45
    lim.admitir("ip:10.0.0.9")


def test_un_rechazo_no_consume_cupo_de_la_ventana() -> None:
    reloj = Reloj()
    lim = limitador(reloj, mensajes_por_ventana=1, global_por_minuto=1000)
    lim.admitir("sub:a")
    for _ in range(5):
        with pytest.raises(ProblemaHttp):
            lim.admitir("sub:a")
    reloj.t += 601
    lim.admitir("sub:a")


def test_ac_15_2_septima_transmision_es_503_y_el_cupo_se_libera_o_vence() -> None:
    reloj = Reloj()
    lim = limitador(reloj)
    cupos = [lim.tomar_cupo() for _ in range(6)]
    with pytest.raises(ProblemaHttp) as exc:
        lim.tomar_cupo()
    assert exc.value.status == 503 and exc.value.code == "asistente_ocupado" and exc.value.cabeceras["Retry-After"] == "5"
    cupos[0].liberar()
    cupos[0].liberar()
    assert lim.en_curso == 5
    otro = lim.tomar_cupo()
    reloj.t += 61
    assert lim.en_curso == 0
    for _ in range(6):
        lim.tomar_cupo()
    otro.liberar()
    assert lim.en_curso == 6


def solicitud(cliente: str, xff: str | None) -> Request:
    cabeceras = [(b"x-forwarded-for", xff.encode())] if xff is not None else []
    return Request({"type": "http", "method": "POST", "path": "/", "headers": cabeceras, "client": (cliente, 5000)})


def test_ac_15_3_una_ip_falsa_a_la_izquierda_no_evade_el_limite() -> None:
    assert ip_de(solicitud("10.0.0.2", "1.2.3.4, 181.51.0.10")) == "181.51.0.10"
    assert ip_de(solicitud("10.0.0.2", "9.9.9.9, 8.8.8.8 , 181.51.0.10 ")) == "181.51.0.10"
    assert ip_de(solicitud("10.0.0.2", None)) == "10.0.0.2"
    assert ip_de(solicitud("10.0.0.2", " , ")) == "10.0.0.2"
    reloj = Reloj()
    lim = limitador(reloj, mensajes_por_ventana=2, global_por_minuto=1000)
    for falsa in ("1.1.1.1", "2.2.2.2"):
        lim.admitir(f"ip:{ip_de(solicitud('10.0.0.2', f'{falsa}, 181.51.0.10'))}")
    with pytest.raises(ProblemaHttp):
        lim.admitir(f"ip:{ip_de(solicitud('10.0.0.2', '3.3.3.3, 181.51.0.10'))}")


def test_las_identidades_inactivas_se_podan() -> None:
    reloj = Reloj()
    lim = limitador(reloj, global_por_minuto=100_000)
    import qtpillo_api.seguridad.limites as modulo

    original = modulo.MAX_IDENTIDADES
    modulo.MAX_IDENTIDADES = 5
    try:
        for i in range(5):
            lim.admitir(f"ip:{i}")
        reloj.t += 601
        lim.admitir("ip:nueva")
        assert set(lim._por_identidad) == {"ip:nueva"}
    finally:
        modulo.MAX_IDENTIDADES = original



# ----------------------------------------------------------------------------- auditoría F4: A-04, A-05, A-08, A-09


@pytest.mark.parametrize("valor,esperado", [
    ("2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"),
    ("2001:db8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"),
    ("[2001:db8:1:3::1]:443", "2001:db8:1:3::/64"),
    ("fe80::1%eth0", "fe80::/64"),
    ("::ffff:203.0.113.7", "203.0.113.7"),
    ("203.0.113.7", "203.0.113.7"),
    ("203.0.113.7:5000", "203.0.113.7"),
    ("no-es-ip", "no-es-ip"),
])
def test_a05_ipv6_cuenta_por_su_64_y_la_ipv4_mapeada_como_ipv4(valor: str, esperado: str) -> None:
    assert normalizar_ip(valor) == esperado


def test_a05_rotar_dentro_de_un_64_no_evade_el_limite() -> None:
    reloj = Reloj()
    lim = limitador(reloj, mensajes_por_ventana=2, global_por_minuto=1000)
    for sufijo in ("1", "2"):
        lim.admitir(f"ip:{ip_de(solicitud('10.0.0.2', f'2001:db8:1:2::{sufijo}'))}")
    with pytest.raises(ProblemaHttp):
        lim.admitir(f"ip:{ip_de(solicitud('10.0.0.2', '2001:db8:1:2:dead:beef::9'))}")
    lim.admitir(f"ip:{ip_de(solicitud('10.0.0.2', '2001:db8:1:3::1'))}")


def test_a04_cupo_diario_por_dia_de_bogota() -> None:
    pared = {"t": 1790654400.0}  # 2026-09-28 23:00 en Bogotá (04:00 UTC del 29)
    lim = LimitadorAsistente(diario=2, reloj=Reloj(), reloj_pared=lambda: pared["t"])
    assert lim.consumir_diario() and lim.consumir_diario() and not lim.consumir_diario()
    pared["t"] += 30 * 60  # 23:30 en Bogotá: sigue siendo el mismo día aunque en UTC ya sea el 29
    assert not lim.consumir_diario()
    pared["t"] += 60 * 60  # 00:30 del 29 en Bogotá
    assert lim.consumir_diario()


def test_a08_ninguna_identidad_queda_mas_alla_de_la_ventana_y_un_minuto() -> None:
    reloj = Reloj()
    lim = limitador(reloj, global_por_minuto=1000)
    lim.admitir("ip:203.0.113.7")
    reloj.t += 600 + 61
    lim.admitir("sub:otra")
    assert lim.identidades == 1
    reloj.t += 24 * 3600
    lim.podar()
    assert lim.identidades == 0


def test_a08_iniciar_poda_llama_podar_periodicamente() -> None:
    llamadas: list[int] = []

    class Contador:
        def podar(self) -> None:
            llamadas.append(1)

    class Roto:
        def podar(self) -> None:
            raise RuntimeError("no rompe la poda")

    detener = iniciar_poda([Roto(), Contador()], periodo=0.01)
    limite = time.monotonic() + 2
    while len(llamadas) < 3 and time.monotonic() < limite:
        time.sleep(0.01)
    detener.set()
    assert len(llamadas) >= 3


def test_a09_el_modulo_de_limites_se_importa_solo_sin_ciclo() -> None:
    fuente = Path(__file__).resolve().parents[1] / "src"
    codigo = f"import sys; sys.path.insert(0, r'{fuente}'); import qtpillo_api.seguridad.limites"
    resultado = subprocess.run([sys.executable, "-c", codigo], capture_output=True, text=True, timeout=60)
    assert resultado.returncode == 0, resultado.stderr[-500:]
