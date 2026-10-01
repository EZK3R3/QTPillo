"""`RegistroRechazos`: bloqueo por dirección sin base, primera fila por (dirección, code) y ventana, cuenta agregada que
nunca se pierde (fila siguiente, volcado o acumulado de claves expulsadas), presupuesto global y memoria acotada."""

from __future__ import annotations

import threading
from dataclasses import dataclass

import pytest

from qtpillo_adaptadores.rechazos import Rechazo, RechazosPendientes, RegistroRechazos


@dataclass
class Reloj:
    t: float = 1000.0

    def __call__(self) -> float:
        return self.t


def registro(reloj: Reloj, **cambios: int) -> RegistroRechazos:
    return RegistroRechazos(reloj=reloj, **cambios)


def total(pendientes: list[RechazosPendientes]) -> int:
    return sum(p.cantidad for p in pendientes)


def test_el_primer_rechazo_se_audita_y_los_siguientes_se_agregan_en_la_fila_siguiente() -> None:
    reloj = Reloj()
    reg = registro(reloj)
    assert reg.registrar("198.51.100.7", "api_key_invalida", accion="integracion.a") == Rechazo(auditar=True)
    assert [reg.registrar("198.51.100.7", "api_key_invalida").auditar for _ in range(4)] == [False] * 4
    reloj.t += 60
    assert reg.registrar("198.51.100.7", "api_key_invalida") == Rechazo(auditar=True, agregados=4)
    assert reg.drenar(todo=True) == []


def test_cada_codigo_y_cada_direccion_tienen_su_propia_primera_fila() -> None:
    reg = registro(Reloj())
    assert reg.registrar("198.51.100.7", "api_key_invalida").auditar
    assert reg.registrar("198.51.100.7", "contrato_invalido").auditar
    assert reg.registrar("198.51.100.8", "api_key_invalida").auditar
    assert not reg.registrar("198.51.100.8", "api_key_invalida").auditar


def test_bloqueo_tras_n_rechazos_con_espera_y_cuenta_de_intentos_bloqueados() -> None:
    reloj = Reloj()
    reg = registro(reloj, maximo_por_ventana=3)
    for _ in range(3):
        assert reg.bloqueo("198.51.100.7") is None
        reg.registrar("198.51.100.7", "api_key_invalida", accion="integracion.a")
    reloj.t += 15
    assert reg.bloqueo("198.51.100.7", accion="integracion.a") == 45
    assert reg.bloqueo("198.51.100.8") is None, "otra dirección no se bloquea"
    reloj.t += 45
    assert reg.bloqueo("198.51.100.7") is None, "la ventana terminó"
    pendientes = reg.drenar()
    assert RechazosPendientes("198.51.100.7", "api_key_invalida", "integracion.a", 2) in pendientes
    assert RechazosPendientes("198.51.100.7", "limite_llamadas", "integracion.a", 1) in pendientes


def test_cien_rechazos_de_una_direccion_dejan_como_mucho_tres_filas_y_ninguno_se_pierde() -> None:
    reg = registro(Reloj())
    filas = 0
    contados = 0
    for _ in range(100):
        if reg.bloqueo("198.51.100.7") is not None:
            contados += 1
            continue
        decision = reg.registrar("198.51.100.7", "api_key_invalida")
        filas += decision.auditar
    pendientes = reg.drenar(todo=True)
    assert filas == 1 and contados == 80
    assert filas + total(pendientes) == 100
    assert filas + len(pendientes) <= 3


def test_el_presupuesto_global_cuenta_sin_auditar_y_la_siguiente_fila_lo_recoge() -> None:
    reloj = Reloj()
    reg = registro(reloj, auditadas_por_minuto=2)
    assert reg.registrar("198.51.100.1", "api_key_invalida").auditar
    assert reg.registrar("198.51.100.2", "api_key_invalida").auditar
    assert not reg.registrar("198.51.100.3", "api_key_invalida").auditar, "presupuesto agotado"
    reloj.t += 61
    assert reg.registrar("198.51.100.3", "api_key_invalida") == Rechazo(auditar=True, agregados=1)


def test_la_memoria_es_acotada_y_lo_expulsado_se_acumula_sin_direccion() -> None:
    reg = registro(Reloj(), max_claves=3)
    for i in range(10):
        reg.registrar(f"198.51.100.{i}", "api_key_invalida", accion="integracion.a")
        reg.registrar(f"198.51.100.{i}", "api_key_invalida", accion="integracion.a")
    assert reg.claves == 3 and reg.direcciones == 3
    pendientes = reg.drenar(todo=True)
    assert RechazosPendientes(None, "api_key_invalida", "integracion.a", 7) in pendientes
    assert total(pendientes) == 10, "un pendiente por dirección: 7 expulsadas y 3 vigentes"


def test_el_volcado_respeta_el_presupuesto_por_minuto_y_agrega_el_exceso_sin_direccion() -> None:
    reloj = Reloj()
    reg = registro(reloj, auditadas_por_minuto=600)
    al_momento = sum(reg.registrar(f"10.{i // 65536}.{i // 256 % 256}.{i % 256}", "api_key_invalida",
                                   accion="integracion.a").auditar for i in range(20_000))
    assert al_momento == 600
    reloj.t += 30  # dentro del mismo minuto: el presupuesto ya está gastado
    pendientes = reg.drenar(todo=True)
    con_direccion = [p for p in pendientes if p.ip is not None]
    assert con_direccion == [], "sin presupuesto, nada sale con dirección"
    assert pendientes == [RechazosPendientes(None, "api_key_invalida", "integracion.a", 19_400)]
    reloj.t += 61  # minuto nuevo: 600 filas al momento y ninguna más con dirección en el volcado
    filas = 0
    for i in range(1_000):
        filas += reg.registrar(f"10.9.{i // 256}.{i % 256}", "contrato_invalido", accion="integracion.b").auditar
        filas += reg.registrar(f"10.9.{i // 256}.{i % 256}", "contrato_invalido", accion="integracion.b").auditar
    pendientes = reg.drenar(todo=True)
    assert filas == 600 and [p for p in pendientes if p.ip is not None] == []
    assert pendientes == [RechazosPendientes(None, "contrato_invalido", "integracion.b", 1_400)]
    reloj.t += 61
    reg.registrar("10.8.0.1", "api_key_invalida")
    reg.registrar("10.8.0.1", "api_key_invalida")
    pendientes = reg.drenar(todo=True)
    assert pendientes == [RechazosPendientes("10.8.0.1", "api_key_invalida", "", 1)], "con presupuesto, sale con dirección"


def test_el_volcado_nunca_pasa_del_presupuesto_aunque_haya_mas_claves() -> None:
    reloj = Reloj()
    reg = registro(reloj, auditadas_por_minuto=5, max_claves=100)
    for i in range(20):
        reg.registrar(f"198.51.100.{i}", "api_key_invalida", accion="integracion.a")
        reg.registrar(f"198.51.100.{i}", "api_key_invalida", accion="integracion.a")
    reloj.t += 61
    pendientes = reg.drenar(todo=True)
    assert len([p for p in pendientes if p.ip is not None]) == 5
    assert [p for p in pendientes if p.ip is None] == [RechazosPendientes(None, "api_key_invalida", "integracion.a", 30)]
    assert total(pendientes) == 35, "40 rechazos menos las 5 filas al momento: ninguno se pierde"


def test_drenar_solo_entrega_ventanas_terminadas_salvo_todo() -> None:
    reloj = Reloj()
    reg = registro(reloj)
    reg.registrar("198.51.100.7", "api_key_invalida")
    reg.registrar("198.51.100.7", "api_key_invalida")
    assert reg.drenar() == []
    reloj.t += 60
    assert total(reg.drenar()) == 1
    assert reg.claves == 0 and reg.drenar(todo=True) == []


def test_podar_olvida_direcciones_vencidas_sin_perder_cuentas() -> None:
    reloj = Reloj()
    reg = registro(reloj)
    reg.registrar("198.51.100.7", "api_key_invalida")
    reg.registrar("198.51.100.7", "api_key_invalida")
    reloj.t += 61
    reg.podar()
    assert reg.direcciones == 0
    assert total(reg.drenar()) == 1


def test_seguro_entre_hilos() -> None:
    reg = registro(Reloj(), maximo_por_ventana=10_000)
    decisiones: list[Rechazo] = []
    candado = threading.Lock()

    def golpear() -> None:
        for _ in range(250):
            decision = reg.registrar("198.51.100.7", "api_key_invalida")
            with candado:
                decisiones.append(decision)

    hilos = [threading.Thread(target=golpear) for _ in range(8)]
    for hilo in hilos:
        hilo.start()
    for hilo in hilos:
        hilo.join()
    assert sum(d.auditar for d in decisiones) == 1
    assert 1 + total(reg.drenar(todo=True)) == 2000


@pytest.mark.parametrize("cambios", [{"maximo_por_ventana": 0}, {"ventana_segundos": 0}, {"max_claves": 0}])
def test_limites_fuera_de_rango(cambios: dict[str, int]) -> None:
    with pytest.raises(ValueError):
        RegistroRechazos(**cambios)
