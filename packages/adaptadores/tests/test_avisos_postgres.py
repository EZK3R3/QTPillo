"""Repositorio de avisos (lote 132): reclamo en una sentencia y registro con el reclamo guardado.

Conexión de prueba que registra cada sentencia y devuelve filas preparadas; no toca una base real. Lo que la base
garantiza (reclamo vigente, SKIP LOCKED, transición de cierre) lo prueba pgTAP en `132_avisos_salientes_endurecimiento`.
"""

from __future__ import annotations

from contextlib import contextmanager
from uuid import uuid4

from qtpillo_adaptadores import avisos_postgres
from qtpillo_adaptadores.avisos_postgres import (
    SQL_INTENTO,
    SQL_LIBERAR,
    SQL_INTERVENCION,
    SQL_PENDIENTES,
    SQL_RECLAMAR,
    SQL_REPORTE_PURGADO,
    SQL_RESULTADO,
    RepositorioAvisosPostgres,
)


def _fila(aviso_id, reclamo_id, resultado="pendiente"):
    return {
        "aviso_id": str(aviso_id),
        "reporte_id": str(uuid4()),
        "evento_id": 7,
        "numero_expediente": "QTP-2026-000127",
        "estado_notificado": "aprobado",
        "accion": "aprobar",
        "cuerpo": {},
        "hash_cuerpo": "a" * 64,
        "firma_b64": None,
        "kid": None,
        "huella": None,
        "destino": "mock",
        "url": None,
        "resultado": resultado,
        "intentos": 0,
        "proximo_intento_en": None,
        "ultimo_error": None,
        "actualizado_en": None,
        "reclamo_id": None if reclamo_id is None else str(reclamo_id),
    }


class Cursor:
    def __init__(self, registro, respuestas):
        self.registro = registro
        self.respuestas = respuestas
        self.actual = []

    def execute(self, sql, params=()):
        self.registro.append((sql, tuple(params)))
        self.actual = self.respuestas.pop(0) if self.respuestas else []

    def fetchone(self):
        return self.actual[0] if self.actual else None

    def fetchall(self):
        return list(self.actual)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class Conexion:
    def __init__(self, registro, respuestas):
        self.registro = registro
        self.respuestas = respuestas

    def cursor(self):
        return Cursor(self.registro, self.respuestas)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def repositorio(respuestas):
    registro: list = []

    @contextmanager
    def conexiones():
        yield Conexion(registro, respuestas)

    return RepositorioAvisosPostgres("postgresql://prueba", conexiones=conexiones, reclamante="worker-1",
                                     segundos_reclamo=90), registro


def test_avisos_pendientes_reclama_en_una_sentencia_y_guarda_el_reclamo():
    aviso, reclamo = uuid4(), uuid4()
    repo, registro = repositorio([[(_fila(aviso, reclamo),)], [(_fila(aviso, None, "enviado"),)]])
    avisos = repo.avisos_pendientes(5)
    assert [a.aviso_id for a in avisos] == [aviso]
    assert registro[0] == (SQL_PENDIENTES, ("worker-1", 5, 90))
    assert "for update" not in SQL_PENDIENTES.lower()  # el reclamo lo fija la base, no un candado de lectura
    repo.registrar_intento(aviso, 200, True, None)
    assert registro[1] == (SQL_INTENTO, (aviso, 200, True, None, reclamo))


def test_el_reclamo_se_usa_una_sola_vez():
    aviso, reclamo = uuid4(), uuid4()
    repo, registro = repositorio([
        [(_fila(aviso, reclamo),)],
        [(_fila(aviso, None),)],
        [(_fila(aviso, None),)],
    ])
    repo.avisos_pendientes()
    repo.registrar_intento(aviso, 500, False, "destino_no_disponible")
    repo.registrar_intento(aviso, 500, False, "destino_no_disponible")
    assert registro[1][1][-1] == reclamo
    assert registro[2][1][-1] is None  # sin reclamo vigente la base rechaza (aviso_sin_reclamo)


def test_reclamar_un_aviso_para_el_primer_intento_en_linea():
    aviso, reclamo = uuid4(), uuid4()
    repo, registro = repositorio([[(_fila(aviso, reclamo),)], [(_fila(aviso, None, "no_enviado"),)]])
    assert repo.reclamar(aviso) is True
    assert registro[0] == (SQL_RECLAMAR, (aviso, "worker-1", 90, False))
    repo.marcar_resultado(aviso, "no_enviado")
    assert registro[1] == (SQL_RESULTADO, (aviso, "no_enviado", reclamo))


def test_reclamar_devuelve_false_si_otro_proceso_lo_tiene():
    aviso = uuid4()
    repo, _ = repositorio([[(None,)]])
    assert repo.reclamar(aviso) is False


def test_un_reclamo_explicito_tiene_prioridad():
    aviso, explicito = uuid4(), uuid4()
    repo, registro = repositorio([[(_fila(aviso, None, "enviado"),)]])
    repo.registrar_intento(aviso, 200, True, None, reclamo_id=explicito)
    assert registro[0][1][-1] == explicito


def test_reporte_purgado_consulta_reporte_y_avisos():
    reporte = uuid4()
    repo, registro = repositorio([[(True,)]])
    assert repo.reporte_purgado(reporte) is True
    assert registro[0] == (SQL_REPORTE_PURGADO, (reporte, reporte))


def test_reclamante_por_defecto_identifica_el_proceso():
    repo = RepositorioAvisosPostgres("postgresql://prueba")
    assert ":" in repo._reclamante and len(repo._reclamante) <= 80


def test_reclamo_manual_y_la_intervencion_pasa_y_retira_el_reclamo():
    aviso, reclamo = uuid4(), uuid4()
    repo, registro = repositorio([[(_fila(aviso, reclamo, "no_enviado"),)], [(_fila(aviso, None, "enviado"),)]])
    assert repo.reclamar(aviso, manual=True) is True
    assert registro[0] == (SQL_RECLAMAR, (aviso, "worker-1", 90, True))
    assert repo.reclamos_guardados() == 1
    repo.registrar_intervencion_manual(aviso, None, "reintentar", "sub", "validador", True, 200, None, None)
    assert registro[1] == (SQL_INTERVENCION, (aviso, None, "reintentar", "sub", "validador", True, 200, None, None, reclamo))
    assert repo.reclamos_guardados() == 0


def test_un_reclamo_vencido_no_se_usa_y_se_purga(monkeypatch):
    reloj = [1000.0]
    monkeypatch.setattr(avisos_postgres.time, "monotonic", lambda: reloj[0])
    viejo, nuevo = uuid4(), uuid4()
    repo, registro = repositorio([
        [(_fila(viejo, uuid4()),)],
        [(_fila(nuevo, uuid4()),)],
        [(_fila(viejo, None),)],
    ])
    repo.reclamar(viejo)
    reloj[0] += 91  # vence el reclamo de 90 s
    repo.reclamar(nuevo)
    assert repo.reclamos_guardados() == 1  # el vencido se purgó al guardar el nuevo
    repo.registrar_intento(viejo, 500, False, "destino_no_disponible")
    assert registro[2][1][-1] is None  # sin reclamo vigente: la base no registra (aviso_sin_reclamo)


def test_los_cierres_retiran_el_reclamo():
    a, b = uuid4(), uuid4()
    repo, _ = repositorio([
        [(_fila(a, uuid4()), ), (_fila(b, uuid4()), )],
        [(_fila(a, None, "enviado"),)],
        [(_fila(b, None, "no_enviado"),)],
    ])
    repo.avisos_pendientes()
    assert repo.reclamos_guardados() == 2
    repo.registrar_intento(a, 200, True, None)
    repo.marcar_resultado(b, "no_enviado")
    assert repo.reclamos_guardados() == 0


def test_restante_del_reclamo_y_vigencia_publica(monkeypatch):
    reloj = [500.0]
    monkeypatch.setattr(avisos_postgres.time, "monotonic", lambda: reloj[0])
    aviso, otro = uuid4(), uuid4()
    repo, _ = repositorio([[(_fila(aviso, uuid4()),)], [(_fila(aviso, None),)]])
    assert repo.segundos_reclamo == 90
    assert repo.restante_reclamo_s(aviso) is None  # sin reclamo
    repo.avisos_pendientes()
    assert repo.restante_reclamo_s(aviso) == 90.0
    reloj[0] += 30
    assert repo.restante_reclamo_s(aviso) == 60.0
    reloj[0] += 100
    assert repo.restante_reclamo_s(aviso) == 0.0  # vencido
    assert repo.restante_reclamo_s(otro) is None
    repo.registrar_intento(aviso, 500, False, "destino_no_disponible")
    assert repo.restante_reclamo_s(aviso) is None  # usado: ya no se guarda


def test_liberar_usa_y_retira_el_reclamo_guardado():
    aviso, reclamo = uuid4(), uuid4()
    repo, registro = repositorio([[(_fila(aviso, reclamo),)], [(True,)]])
    repo.reclamar(aviso)
    assert repo.liberar(aviso) is True
    assert registro[1] == (SQL_LIBERAR, (aviso, reclamo))
    assert repo.restante_reclamo_s(aviso) is None
    assert repo.liberar(aviso) is False  # ya no hay reclamo guardado: no consulta la base
    assert len(registro) == 2
