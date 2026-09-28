"""CA-expediente-custodia-y-placa-validador — estado del intento de lectura de placa.

Unidad + costura productiva (heurística `corrección urgente`): se ejercita el
repositorio con la FORMA real de la base (fila `vehiculos_reporte`: placa
`AAA00A`, `placa_confianza numeric`, bbox jsonb, placa NULL por retención) y el
puerto de orquestación tal como lo cablea `composicion.py`. No se abre red ni
base: la conexión es un doble.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.orquestacion.analisis import _persistir_lectura_placa


class CursorFalso:
    #: Confirmación por filas que exige el repositorio (T3): el doble declara
    #: una fila afectada por defecto y cada test lo ajusta si necesita 0.
    rowcount = 1

    def __init__(self, respuestas):
        self.respuestas = list(respuestas)
        self.sentencias: list[tuple[str, tuple]] = []
        self.cerrado = False

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def fetchone(self):
        return self.respuestas.pop(0) if self.respuestas else None

    def fetchall(self):
        return []

    def close(self):
        self.cerrado = True


class ConexionFalsa:
    def __init__(self, cursor):
        self.cursor_falso = cursor
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        return None


def _repo(respuestas):
    cursor = CursorFalso(respuestas)
    conexion = ConexionFalsa(cursor)
    repo = PostgresRepositorio("postgres://test", connect=lambda _url: conexion)
    return repo, cursor, conexion


def _sql(cursor) -> str:
    return " ".join(sql for sql, _ in cursor.sentencias).lower()


class TestRegistrarLecturaObtenida:
    def test_insert_marca_obtenida(self):
        repo, cursor, conexion = _repo([("modelo-uuid",), None])

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-1", [0.4, 0.4, 0.2, 0.2], "ABC12D", Decimal("0.9200"),
        )

        assert resultado == {"estado": "registrada"}
        sql = _sql(cursor)
        assert "insert into public.vehiculos_reporte" in sql
        assert "intento_estado" in sql and "'obtenida'" in sql
        assert "consulta_fallida" in sql
        assert conexion.commits == 1

    def test_update_marca_obtenida(self):
        repo, cursor, _conexion = _repo([("modelo-uuid",), ("fila-objetivo",)])

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-2", [0.1, 0.1, 0.2, 0.2], "XYZ98A", 0.88,
        )

        assert resultado == {"estado": "actualizada"}
        sql = _sql(cursor)
        assert "update public.vehiculos_reporte" in sql
        assert "intento_estado = 'obtenida'" in sql

    def test_update_sin_filas_es_fallida(self):
        # Confirmación por filas (T3): un UPDATE que no afecta filas no declara
        # «actualizada» — es un fallo observable, nunca un éxito aparente.
        repo, cursor, _conexion = _repo([("modelo-uuid",), ("fila-objetivo",)])
        cursor.rowcount = 0

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-2", [0.1, 0.1, 0.2, 0.2], "XYZ98A", 0.88,
        )

        assert resultado == {"estado": "fallida", "motivo": "escritura_sin_filas"}

    def test_insert_sin_filas_es_fallida(self):
        repo, cursor, _conexion = _repo([("modelo-uuid",), None])
        cursor.rowcount = 0

        resultado = repo.registrar_lectura_placa(
            "rep-1", "ev-1", [0.1, 0.1, 0.2, 0.2], "XYZ98A", 0.88,
        )

        assert resultado == {"estado": "fallida", "motivo": "escritura_sin_filas"}

    def test_acepta_uuid_en_los_registradores(self):
        # La base entrega UUID; el registrador acepta la forma equivalente y la
        # normaliza (T1), de modo que la lectura nunca se pierde por el tipo.
        from uuid import UUID

        reporte = UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
        evidencia = UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
        repo, cursor, _conexion = _repo([("modelo-uuid",), ("fila-objetivo",)])

        resultado = repo.registrar_lectura_placa(
            reporte, evidencia, [0.35, 0.35, 0.3, 0.3], "abc12d", Decimal("0.9300"),
        )

        assert resultado == {"estado": "actualizada"}
        select_params = next(
            params for sql, params in cursor.sentencias
            if "where reporte_id" in sql.lower()
        )
        assert str(reporte) in select_params
        update_params = next(
            params for sql, params in cursor.sentencias
            if "update public.vehiculos_reporte" in sql.lower()
        )
        assert str(evidencia) in update_params

    def test_reporte_vacio_es_reporte_invalido_sin_escribir(self):
        repo, cursor, conexion = _repo([])

        resultado = repo.registrar_lectura_placa(
            "   ", "ev-1", [0.4, 0.4, 0.2, 0.2], "ABC12D", 0.9,
        )

        assert resultado == {"estado": "descartada", "motivo": "reporte_invalido"}
        assert cursor.sentencias == []
        assert conexion.commits == 0

    @pytest.mark.parametrize("texto,confianza,bbox", [
        ("AB12", 0.9, [0.4, 0.4, 0.2, 0.2]),       # forma
        ("ABC12D", 0, [0.4, 0.4, 0.2, 0.2]),       # confianza
        ("ABC12D", None, [0.4, 0.4, 0.2, 0.2]),    # confianza NULL (forma real de la base)
        ("ABC12D", 0.9, None),                     # bbox ausente (retención)
    ])
    def test_descarte_sigue_sin_escribir_placa(self, texto, confianza, bbox):
        # La costura fail-closed del valor NO cambia: un descarte de forma no
        # inventa ni corrige; el estado del intento lo registra el puerto aparte.
        repo, cursor, conexion = _repo([])

        resultado = repo.registrar_lectura_placa("rep-1", "ev-1", bbox, texto, confianza)

        assert resultado["estado"] == "descartada"
        assert cursor.sentencias == []
        assert conexion.commits == 0


class TestRegistrarIntento:
    def test_actualiza_fila_sin_placa(self):
        repo, cursor, conexion = _repo([("fila-objetivo", None)])

        resultado = repo.registrar_intento_placa("rep-1", "ev-1", "sin_resultado", [0.4, 0.4, 0.2, 0.2])

        assert resultado == {"estado": "actualizado", "intento": "sin_resultado"}
        assert "update public.vehiculos_reporte set intento_estado" in _sql(cursor)
        assert conexion.commits == 1

    def test_no_degrada_una_lectura_utilizable(self):
        repo, cursor, conexion = _repo([("fila-objetivo", "ABC12D")])

        resultado = repo.registrar_intento_placa("rep-1", "ev-1", "sin_resultado", [0.4, 0.4, 0.2, 0.2])

        assert resultado == {"estado": "conservada", "intento": "sin_resultado"}
        assert "update public.vehiculos_reporte" not in _sql(cursor)
        assert conexion.commits == 1

    def test_sin_fila_con_bbox_valida_inserta_no_intentada(self):
        repo, cursor, _conexion = _repo([None])

        resultado = repo.registrar_intento_placa("rep-1", "ev-1", "no_intentada", [0.4, 0.4, 0.2, 0.2])

        assert resultado == {"estado": "registrado", "intento": "no_intentada"}
        sql = _sql(cursor)
        assert "insert into public.vehiculos_reporte" in sql
        assert "intento_estado" in sql

    def test_sin_fila_y_bbox_invalida_no_inventa_fila(self):
        repo, cursor, conexion = _repo([None])

        resultado = repo.registrar_intento_placa("rep-1", "ev-1", "sin_resultado", None)

        assert resultado == {"estado": "sin_fila", "motivo": "bbox_no_utilizable"}
        assert "insert into public.vehiculos_reporte" not in _sql(cursor)
        assert conexion.commits == 1

    def test_estado_invalido_no_escribe(self):
        repo, cursor, conexion = _repo([])

        resultado = repo.registrar_intento_placa("rep-1", "ev-1", "obtenida")

        assert resultado == {"estado": "descartada", "motivo": "estado_invalido"}
        assert cursor.sentencias == []
        assert conexion.commits == 0

    def test_acepta_uuid(self):
        from uuid import UUID

        repo, _cursor, _conexion = _repo([("fila-objetivo", None)])

        resultado = repo.registrar_intento_placa(
            UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
            UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
            "sin_resultado", [0.4, 0.4, 0.2, 0.2],
        )

        assert resultado == {"estado": "actualizado", "intento": "sin_resultado"}


class TestCosturaProductiva:
    """La fila objetivo real: utilizable queda 'obtenida'; el descarte, 'sin resultado'."""

    def test_utilizable_nunca_queda_como_sin_lectura(self):
        # Fila objetivo real (bbox jsonb ya persistida) + lectura AAA00A válida.
        repo, cursor, _conexion = _repo([("modelo-uuid",), ("fila-objetivo",)])

        resultado = repo.registrar_lectura_placa(
            "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "ev-1",
            [0.35, 0.35, 0.3, 0.3], "abc12d", Decimal("0.9300"),
        )

        assert resultado == {"estado": "actualizada"}
        sql = _sql(cursor)
        assert "intento_estado = 'obtenida'" in sql
        # La placa normalizada viaja como parámetro; nunca se escribe el descarte.
        update_params = next(params for sql_, params in cursor.sentencias if "update public.vehiculos_reporte" in sql_.lower())
        assert "ABC12D" in update_params

    def test_descarte_por_forma_se_registra_como_sin_resultado(self):
        # El intento ocurrió (hubo entrega) pero la forma no es utilizable: el
        # resultado del intento queda como «sin resultado», no como ausencia.
        repo, cursor, _conexion = _repo([("fila-objetivo", None)])

        resultado = repo.registrar_intento_placa("rep-1", "ev-1", "sin_resultado", [0.35, 0.35, 0.3, 0.3])

        assert resultado == {"estado": "actualizado", "intento": "sin_resultado"}

    def test_retencion_placa_null_es_no_intentada_por_defecto(self):
        # La retención deja placa NULL; el intento no corrio: no_intentada.
        repo, cursor, _conexion = _repo([("fila-objetivo", None)])

        resultado = repo.registrar_intento_placa("rep-1", "ev-1", "no_intentada", None)

        assert resultado == {"estado": "actualizado", "intento": "no_intentada"}


class TestPuertoOrquestacion:
    def _deps(self):
        llamadas = {"lectura": [], "intento": []}

        def registrar_lectura(*args):
            llamadas["lectura"].append(args)
            return {"estado": "actualizada"}

        def registrar_intento(*args):
            llamadas["intento"].append(args)
            return {"estado": "actualizado"}

        return {"registrar_lectura_placa": registrar_lectura, "registrar_intento_placa": registrar_intento}, llamadas

    def test_entregada_va_al_lector(self):
        deps, llamadas = self._deps()
        _persistir_lectura_placa(
            deps, {"reporte_id": "rep-1", "analisis_id": "an-1"}, "an-1", "ev-1",
            {"ocr_entrega": {"estado": "entregada", "texto": "ABC12D", "confianza_informada": 0.92},
             "intento_placa": "obtenida"},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )
        assert llamadas["lectura"] == [("rep-1", "ev-1", [0.4, 0.4, 0.2, 0.2], "ABC12D", 0.92)]
        assert llamadas["intento"] == []

    def test_sin_resultado_va_al_registro_de_intento(self):
        deps, llamadas = self._deps()
        _persistir_lectura_placa(
            deps, {"reporte_id": "rep-1", "analisis_id": "an-1"}, "an-1", "ev-1",
            {"ocr_entrega": None, "intento_placa": "sin_resultado"},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )
        assert llamadas["intento"] == [("rep-1", "ev-1", "sin_resultado", [0.4, 0.4, 0.2, 0.2])]
        assert llamadas["lectura"] == []

    def test_reuso_marca_no_intentada(self):
        deps, llamadas = self._deps()
        _persistir_lectura_placa(
            deps, {"reporte_id": "rep-1", "analisis_id": "an-1"}, "an-1", "ev-1",
            {"ocr_entrega": None, "reutilizada": True, "intento_placa": "no_intentada"},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )
        assert llamadas["intento"] == [("rep-1", "ev-1", "no_intentada", [0.4, 0.4, 0.2, 0.2])]

    def test_sin_intento_placa_conserva_el_comportamiento_previo(self, caplog):
        import logging

        deps, llamadas = self._deps()
        with caplog.at_level(logging.WARNING):
            _persistir_lectura_placa(
                deps, {"reporte_id": "rep-1", "analisis_id": "an-1"}, "an-1", "ev-1",
                {"ocr_entrega": {"estado": "agotada", "envelope": {"codigo": "TIMEOUT"}}},
                {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )
        # El lector no se invoca (no hay lectura utilizable): se conserva.
        assert llamadas["lectura"] == []
        # CA-lectura-placa-hasta-backoffice (T2): todo descarte deja constancia
        # `sin_resultado`; antes este camino retornaba en silencio y la fila
        # quedaba en `en_curso`.
        assert llamadas["intento"] == [
            ("rep-1", "ev-1", "sin_resultado", [0.4, 0.4, 0.2, 0.2])
        ]
        assert "ocr_lectura_no_utilizable" in caplog.text


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
