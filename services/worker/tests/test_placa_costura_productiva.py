"""CA-placa-lectura-robusta — costura productiva de la lectura de placa.

Heurística `corrección urgente`: reproduce la FORMA real de la base (identificador
`uuid.UUID`, `placa_confianza numeric`/`Decimal`, bbox jsonb, confirmación por
`rowcount`) y la composición de producción, no solo el unit del arreglo. No se
abre red ni base: las conexiones y cursores son dobles.

Cubre T1 (UUID de punta a punta borde→registradores), T3 (confirmación por
filas), T4 (el rastro declarado se emite) y T2/T5 (desenlace codificado por
intento, incluido el fallo transitorio sin reintento).
"""

from __future__ import annotations

import logging
from decimal import Decimal
from uuid import UUID

import pytest

from neuralmask.redaccion import log_neuralmask
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.composicion import construir_ocr_por_evidencia
from qtpillo_worker.config import ConfiguracionOCR
from qtpillo_worker.orquestacion.analisis import _persistir_lectura_placa
from qtpillo_worker.orquestacion.redaccion import coordinar_redaccion

REPORTE_UUID = UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
EVIDENCIA_UUID = UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
MODELO_UUID = UUID("11111111-1111-4111-8111-111111111111")


# ---------------------------------------------------------------------------
# Dobles con la forma real de la base
# ---------------------------------------------------------------------------


class CursorRepositorio:
    """Cursor de PostgresRepositorio; `rowcount` configurable (T3)."""

    def __init__(self, respuestas, rowcount=1):
        self.respuestas = list(respuestas)
        self.sentencias: list[tuple[str, tuple]] = []
        self.rowcount = rowcount

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def fetchone(self):
        return self.respuestas.pop(0) if self.respuestas else None

    def fetchall(self):
        return []

    def close(self):
        return None


class ConexionRepositorio:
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


def _repo(respuestas, rowcount=1):
    cursor = CursorRepositorio(respuestas, rowcount)
    conexion = ConexionRepositorio(cursor)
    repositorio = PostgresRepositorio("postgres://test", connect=lambda _url: conexion)
    return repositorio, cursor, conexion


class CursorRpc:
    """Cursor del adaptador RPC; responde según la sentencia ejecutada."""

    def __init__(self, trabajo_fila, evidencias_filas):
        self.trabajo_fila = trabajo_fila
        self.evidencias_filas = list(evidencias_filas)
        self._resultados: list = []
        self._i = 0
        self.description: list = []

    def execute(self, sql, _params):
        if "tomar_analisis" in sql:
            self._resultados = [self.trabajo_fila]
            self.description = [("analisis_id",), ("reporte_id",)]
        elif "from public.evidencias" in sql:
            self._resultados = list(self.evidencias_filas)
            self.description = [("id",)]
        else:
            self._resultados = []
            self.description = []
        self._i = 0

    def fetchone(self):
        if self._i < len(self._resultados):
            fila = self._resultados[self._i]
            self._i += 1
            return fila
        return None

    def fetchall(self):
        filas = self._resultados[self._i:]
        self._i = len(self._resultados)
        return filas

    def close(self):
        return None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class ConexionRpc:
    def __init__(self, cursor):
        self.cursor_falso = cursor

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        return None

    def close(self):
        return None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


# ---------------------------------------------------------------------------
# T1 — el identificador llega como UUID real desde la base
# ---------------------------------------------------------------------------


class TestUuidProductivo:
    def test_uuid_recorre_borde_y_registradores(self):
        trabajo = {
            "analisis_id": "an-1",
            "reporte_id": REPORTE_UUID,
            "perfil_ejecucion_id": "p-1",
        }
        conexion = ConexionRpc(CursorRpc(trabajo, [(EVIDENCIA_UUID,)]))
        worker = PostgresWorker("postgres://test", connect=lambda _url: conexion)

        tomado = worker.tomar_analisis("w-1")

        assert tomado["reporte_id"] == str(REPORTE_UUID)
        assert tomado["evidencia_ids"] == [str(EVIDENCIA_UUID)]
        # El borde normalizó ANTES de que el registrador lo reciba.
        repositorio, cursor, _conexion = _repo([(str(MODELO_UUID),), ("fila-objetivo",)])
        resultado = repositorio.registrar_lectura_placa(
            tomado["reporte_id"], tomado["evidencia_ids"][0],
            [0.35, 0.35, 0.3, 0.3], "abc12d", Decimal("0.9300"),
        )
        assert resultado == {"estado": "actualizada"}
        select_params = next(
            params for sql, params in cursor.sentencias
            if "where reporte_id" in sql.lower()
        )
        assert str(REPORTE_UUID) in select_params
        update_params = next(
            params for sql, params in cursor.sentencias
            if "update public.vehiculos_reporte" in sql.lower()
        )
        assert str(EVIDENCIA_UUID) in update_params


# ---------------------------------------------------------------------------
# T3 — la escritura se confirma por filas
# ---------------------------------------------------------------------------


class TestConfirmacionPorFilas:
    def test_rowcount_cero_es_fallida(self):
        repositorio, _cursor, _conexion = _repo(
            [(str(MODELO_UUID),), ("fila-objetivo",)], rowcount=0,
        )

        resultado = repositorio.registrar_lectura_placa(
            str(REPORTE_UUID), str(EVIDENCIA_UUID),
            [0.35, 0.35, 0.3, 0.3], "ABC12D", Decimal("0.9300"),
        )

        assert resultado == {"estado": "fallida", "motivo": "escritura_sin_filas"}

    def test_fallida_se_registra_como_sin_resultado(self):
        registro = []
        deps = {
            "registrar_lectura_placa": lambda *_a: {
                "estado": "fallida", "motivo": "escritura_sin_filas",
            },
            "registrar_intento_placa": lambda rep, ev, estado, bbox: registro.append(estado),
        }

        _persistir_lectura_placa(
            deps, {"reporte_id": str(REPORTE_UUID)}, "an-1", "ev-1",
            {"intento_placa": "obtenida", "ocr_entrega": {
                "estado": "entregada", "texto": "ABC12D", "confianza_informada": 0.93,
            }},
            {"ev-1": [0.4, 0.4, 0.2, 0.2]},
        )

        assert registro == ["sin_resultado"]


# ---------------------------------------------------------------------------
# T4 — el rastro declarado se emite de verdad
# ---------------------------------------------------------------------------


class TestRastroEmitido:
    def test_log_neuralmask_emite(self, caplog):
        with caplog.at_level(logging.INFO, logger="neuralmask"):
            devuelto = log_neuralmask("ocr_placas", "ref-1", "ocr_lectura_ok")

        assert "[NeuralMask]" in caplog.text
        assert "ocr_lectura_ok" in caplog.text
        # Sigue retornando la cadena por compatibilidad.
        assert "ocr_lectura_ok" in devuelto

    def test_desenlace_sin_entrega_deja_constancia(self, caplog):
        registro = []
        deps = {
            "registrar_intento_placa": lambda rep, ev, estado, bbox: registro.append(estado),
        }
        with caplog.at_level(logging.WARNING):
            _persistir_lectura_placa(
                deps, {"reporte_id": str(REPORTE_UUID)}, "an-1", "ev-1",
                {"ocr_entrega": None, "intento_placa": None},
                {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )

        assert registro == ["sin_resultado"]
        assert "ocr_entrega_ausente" in caplog.text


# ---------------------------------------------------------------------------
# T2/T5 — desenlace codificado y fallo transitorio distinguible
# ---------------------------------------------------------------------------


class TestDesenlaceCodificado:
    def test_transitorio_sin_reintento_no_es_indistinguible(self, caplog):
        registro = []
        deps = {
            "registrar_intento_placa": lambda rep, ev, estado, bbox: registro.append(estado),
        }
        with caplog.at_level(logging.WARNING):
            _persistir_lectura_placa(
                deps, {"reporte_id": str(REPORTE_UUID)}, "an-1", "ev-1",
                {"intento_placa": "sin_resultado",
                 "motivo_placa": "proveedor_fallo_transitorio_sin_reintento",
                 "ocr_entrega": None},
                {"ev-1": [0.4, 0.4, 0.2, 0.2]},
            )

        assert registro == ["sin_resultado"]
        assert "proveedor_fallo_transitorio_sin_reintento" in caplog.text

    def test_reuso_transitorio_sin_cola_marca_motivo(self):
        # `cola_send=None` + TIMEOUT: el adaptador re-lanza SALIDA_INVALIDA, pero
        # el puente conserva el código transitorio del contexto (T2/T5).
        import io

        from PIL import Image

        def _jpeg():
            buf = io.BytesIO()
            Image.new("RGB", (64, 48), (30, 60, 90)).save(buf, format="JPEG")
            return buf.getvalue()

        def transporte(_crop, _timeout):
            from neuralmask.redaccion import NeuralMaskError

            raise NeuralMaskError("TIMEOUT", True, "ref-transitorio")

        salida = coordinar_redaccion(
            "ev-1", _jpeg(), modelo_id="modelo",
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            descargar_derivada=lambda _id: _jpeg(),
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor={
                "transport": transporte, "umbral": 0.80, "timeout_ms": 10000,
                "cola_send": None,
            },
        )

        assert salida["intento_placa"] == "sin_resultado"
        assert salida["motivo_placa"] == "proveedor_fallo_transitorio_sin_reintento"

    def test_reuso_sin_derivada_marca_no_intentada(self):
        salida = coordinar_redaccion(
            "ev-1", b"", modelo_id="modelo",
            placa_objetivo_bbox=[0.4, 0.4, 0.2, 0.2],
            consultar_derivada=lambda *_a: "derivada-existente",
            marcar_derivada_verificada=lambda *_a: None,
            ocr_consumidor={"transport": lambda *_a: None, "umbral": 0.8, "timeout_ms": 1000},
        )

        assert salida["intento_placa"] == "no_intentada"
        assert salida["motivo_placa"] == "sin_derivada"


# ---------------------------------------------------------------------------
# Composición real (fail-closed)
# ---------------------------------------------------------------------------


class TestComposicionProductiva:
    def test_builder_habilitado_efectivo_arma_consumidores(self):
        config = ConfiguracionOCR(
            habilitado=True, url="https://api.plate.example.com/v1", token="token",
        )

        puerto = construir_ocr_por_evidencia(config)

        assert callable(puerto)
        consumidores = puerto(
            str(REPORTE_UUID), [str(EVIDENCIA_UUID)],
            {str(EVIDENCIA_UUID): [0.4, 0.4, 0.2, 0.2]},
        )
        assert set(consumidores) == {str(EVIDENCIA_UUID)}
        assert consumidores[str(EVIDENCIA_UUID)]["cola_send"] is None

    def test_builder_apagado_no_arma(self):
        assert construir_ocr_por_evidencia(None) is None
        assert construir_ocr_por_evidencia(ConfiguracionOCR(habilitado=False)) is None


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
