"""CA-runt-ficha-mock — costura productiva de la ficha RUNT (T5/T6).

Heurística `corrección urgente`: reproduce la FORMA real de la base
(identificador `uuid.UUID`, confirmación por `rowcount`, jsonb) y la composición
de producción, no solo el unit. No se abre red ni base: conexiones y cursores son
dobles.

Cubre T5 (persistencia UPDATE-only, sin INSERT, CHECK-compatible) y T6
(orquestación: sin placa no consulta; coincidencia persiste `runt_fuente='mock'`;
caído `fallido`; sin resultado `ok` sin snapshot; discrepancia no bifurca).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

import jsonschema
import pytest

from qtpillo_worker.adaptadores.inferencia import runt_mock
from qtpillo_worker.adaptadores.inferencia.productores import construir_productores_por_etapa
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.config import ConfiguracionRunt
from qtpillo_worker.orquestacion import analisis

REPORTE_UUID = UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
RUTA_SCHEMA = (
    Path(__file__).resolve().parents[3]
    / "packages" / "contracts" / "schemas" / "runt_snapshot.v1.json"
)

SNAPSHOT = {
    "soat_vigente": True,
    "soat_vence": "2027-01-01T00:00:00Z",
    "rtm_vigente": True,
    "rtm_vence": "2027-02-01T00:00:00Z",
    "clase": "AUTOMOVIL",
    "servicio": "PARTICULAR",
    "consultado_en": "2026-10-01T12:00:00Z",
}


# ---------------------------------------------------------------------------
# Dobles con la forma real de la base
# ---------------------------------------------------------------------------


class CursorRepositorio:
    def __init__(self, respuestas, rowcount=1):
        self.respuestas = list(respuestas)
        self.rowcount = rowcount
        self.sentencias: list[tuple[str, tuple]] = []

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

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        self.commits += 1

    def rollback(self):
        pass

    def close(self):
        return None


def _repo(respuestas, rowcount=1):
    cursor = CursorRepositorio(respuestas, rowcount)
    conexion = ConexionRepositorio(cursor)
    repositorio = PostgresRepositorio("postgres://test", connect=lambda _url: conexion)
    return repositorio, cursor


@pytest.fixture(scope="module")
def schema() -> dict:
    return json.loads(RUTA_SCHEMA.read_text(encoding="utf-8"))


# ---------------------------------------------------------------------------
# T5 — persistencia UPDATE-only confirmada por filas
# ---------------------------------------------------------------------------


class TestPersistenciaFicha:
    def test_actualiza_fila_existente(self, schema):
        repositorio, cursor = _repo([("fila-objetivo",)])

        resultado = repositorio.registrar_ficha_runt(
            REPORTE_UUID, "BLANCO", "CHEVROLET", dict(SNAPSHOT), "mock",
        )

        assert resultado == {"estado": "actualizada"}
        assert not any("insert" in sql.lower() for sql, _ in cursor.sentencias)
        select_params = next(
            params for sql, params in cursor.sentencias
            if "where reporte_id" in sql.lower()
        )
        # El UUID real llegó normalizado a str en el SELECT objetivo.
        assert str(REPORTE_UUID) in select_params
        update_params = next(
            params for sql, params in cursor.sentencias
            if "update public.vehiculos_reporte" in sql.lower()
        )
        snapshot_json = next(
            p for p in update_params if isinstance(p, str) and "soat_vigente" in p
        )
        jsonschema.validate(json.loads(snapshot_json), schema)

    def test_sin_fila_no_crea(self):
        repositorio, cursor = _repo([])

        resultado = repositorio.registrar_ficha_runt(
            REPORTE_UUID, None, None, None, None,
        )

        assert resultado == {"estado": "sin_fila"}
        assert all("insert" not in sql.lower() for sql, _ in cursor.sentencias)

    def test_rowcount_cero_es_fallida(self):
        repositorio, _cursor = _repo([("fila-objetivo",)], rowcount=0)

        resultado = repositorio.registrar_ficha_runt(
            REPORTE_UUID, "BLANCO", "CHEVROLET", dict(SNAPSHOT), "mock",
        )

        assert resultado == {"estado": "fallida", "motivo": "escritura_sin_filas"}

    def test_clave_extra_se_descarta_pre_sql(self):
        repositorio, cursor = _repo([("fila-objetivo",)])

        resultado = repositorio.registrar_ficha_runt(
            REPORTE_UUID, "BLANCO", "CHEVROLET",
            {**SNAPSHOT, "propietario": "x"}, "mock",
        )

        assert resultado == {"estado": "descartada", "motivo": "snapshot_invalido"}
        assert cursor.sentencias == []

    def test_fuente_invalida_se_descarta(self):
        repositorio, cursor = _repo([("fila-objetivo",)])

        resultado = repositorio.registrar_ficha_runt(
            REPORTE_UUID, "BLANCO", "CHEVROLET", dict(SNAPSHOT), "placapi",
        )

        assert resultado == {"estado": "descartada", "motivo": "fuente_invalida"}
        assert cursor.sentencias == []


# ---------------------------------------------------------------------------
# T4 — productor y wiring de la fábrica
# ---------------------------------------------------------------------------


def _declaracion_runt():
    from types import SimpleNamespace

    return SimpleNamespace(
        productor_id="runt_mock",
        modelo_clave="runt-mock-v1",
        modelo_id="11111111-1111-4111-8111-111111111111",
        senales_esperadas=(),
        insumos=(),
    )


class TestProductorWiring:
    def test_modo_mock_resuelve_productor_mock(self):
        from types import SimpleNamespace

        perfil = SimpleNamespace(
            productores_por_etapa={"runt": [_declaracion_runt()]}, umbrales={},
        )
        out = construir_productores_por_etapa(perfil, config_runt=ConfiguracionRunt(modo="mock"))
        ejecutor = out["runt"][0]
        assert ejecutor.callable is runt_mock.productor_runt_mock
        assert not getattr(ejecutor.callable, "no_disponible", False)

    def test_modo_desactivado_resuelve_stub_omitido(self):
        from types import SimpleNamespace

        perfil = SimpleNamespace(
            productores_por_etapa={"runt": [_declaracion_runt()]}, umbrales={},
        )
        out = construir_productores_por_etapa(
            perfil, config_runt=ConfiguracionRunt(modo="desactivado"),
        )
        ejecutor = out["runt"][0]
        assert getattr(ejecutor.callable, "no_disponible", False) is True

    def test_productor_exito_es_evaluada_simulada(self):
        salida = runt_mock.productor_runt_mock({
            "ev-1": {"placa": "AAA123", "semilla": 42, "caso": "coincidencia",
                     "origen_dato": "simulado"},
        })
        medicion = salida["mediciones_por_evidencia"]["ev-1"][0]
        assert medicion["estado"] == "evaluada"
        assert medicion["detalle"]["origen_dato"] == "simulado"
        assert medicion["detalle"]["fuente"] == "mock"

    def test_productor_sin_resultado_distinguible(self):
        salida = runt_mock.productor_runt_mock({
            "ev-1": {"placa": "AAA123", "semilla": 42, "caso": "placa_no_encontrada"},
        })
        medicion = salida["mediciones_por_evidencia"]["ev-1"][0]
        assert medicion["estado"] == "evaluada"
        assert medicion["detalle"]["resultado"] == "placa_sin_resultado"

    def test_productor_caido_levanta_causa_estable(self):
        with pytest.raises(runt_mock.RuntMockError) as excinfo:
            runt_mock.productor_runt_mock({
                "ev-1": {"placa": "AAA123", "semilla": 42, "caso": "proveedor_caido"},
            })
        assert excinfo.value.causa == "proveedor_simulado_caido"


# ---------------------------------------------------------------------------
# T6 — orquestación condicional de la etapa
# ---------------------------------------------------------------------------


def _deps_con_puerto(registro: list, *, modo: str = "mock") -> dict:
    def puerto(reporte_id, color, marca, snapshot, fuente):
        registro.append((reporte_id, color, marca, snapshot, fuente))
        return {"estado": "actualizada"}

    from types import SimpleNamespace

    return {
        "registrar_ficha_runt": puerto,
        "config_runt": SimpleNamespace(semilla_default=42, modo=modo),
    }


class TestOrquestacionRunt:
    def test_sin_placa_omite_sin_consultar(self, monkeypatch):
        llamadas: list = []
        original = analisis.generar_respuesta_cruda
        monkeypatch.setattr(
            analisis, "generar_respuesta_cruda",
            lambda *a, **k: llamadas.append(a) or original(*a, **k),
        )
        registro: list = []
        deps = _deps_con_puerto(registro)

        etapa = analisis.coordinar_runt(deps, str(REPORTE_UUID), None, False, 42)

        assert etapa["estado"] == "omitida"
        assert etapa["motivo_omision"] == "dato_ausente"
        assert etapa["metricas"]["resultado"] == "sin_placa_legible"
        assert llamadas == []
        assert registro == []

    def test_coincidencia_persiste_mock(self):
        registro: list = []
        deps = _deps_con_puerto(registro)

        etapa = analisis.coordinar_runt(
            deps, str(REPORTE_UUID), "AAA123", True, 42, "coincidencia",
        )

        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["fuente"] == "mock"
        assert etapa["metricas"]["simulado"] is True
        assert etapa["metricas"]["resultado"] == "coincidencia"
        assert registro[-1][4] == "mock"

    def test_caido_falla_con_causa_estable(self):
        registro: list = []
        deps = _deps_con_puerto(registro)

        etapa = analisis.coordinar_runt(
            deps, str(REPORTE_UUID), "AAA123", True, 42, "proveedor_caido",
        )

        assert etapa["estado"] == "fallido"
        assert etapa["error"] == "proveedor_simulado_caido"
        assert registro == []

    def test_sin_resultado_ok_sin_snapshot(self):
        registro: list = []
        deps = _deps_con_puerto(registro)

        etapa = analisis.coordinar_runt(
            deps, str(REPORTE_UUID), "AAA123", True, 42, "placa_no_encontrada",
        )

        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["resultado"] == "placa_sin_resultado"
        assert registro[-1][3] is None
        assert registro[-1][4] is None

    @pytest.mark.parametrize("caso", ["color_discrepante", "clase_discrepante"])
    def test_discrepancia_no_bifurca(self, caso):
        registro: list = []
        deps = _deps_con_puerto(registro)

        etapa = analisis.coordinar_runt(deps, str(REPORTE_UUID), "AAA123", True, 42, caso)

        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["resultado"] == caso

    def test_aplicar_runt_reemplaza_etapa_existente(self):
        from types import SimpleNamespace

        previa = {
            "etapa": "runt", "orden": 11, "estado": "omitida",
            "motivo_omision": "desactivada_por_configuracion",
        }
        registro: list = []
        deps = _deps_con_puerto(registro)
        perfil = SimpleNamespace(productores_por_etapa={"runt": [_declaracion_runt()]})
        redacciones = {
            "ev-1": {"ocr_entrega": {"estado": "entregada", "texto": "AAA123"}},
        }

        etapas = analisis._aplicar_runt(
            [previa], deps, {"reporte_id": str(REPORTE_UUID)}, redacciones, perfil,
        )

        assert len(etapas) == 1
        assert etapas[0]["estado"] == "ok"
        assert etapas[0]["metricas"]["fuente"] == "mock"


def test_etapa_no_propaga_mode_crudo():
    # El modo `live`/`cache` del crudo es un señuelo: nunca viaja a la ficha.
    crudo = runt_mock.generar_respuesta_cruda(
        "AAA123", 42, "coincidencia", ahora=datetime.now(timezone.utc),
    )
    assert crudo["metadatos"]["mode"] in ("live", "cache")
    ficha = runt_mock.normalizar_ficha(crudo, caso="coincidencia")
    assert "mode" not in json.dumps(ficha)
    assert "live" not in json.dumps(ficha)
    assert "cache" not in json.dumps(ficha)


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
