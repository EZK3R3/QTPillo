"""CA-runt-activacion-produccion — costura productiva de la activación RUNT (T3/T4).

Heurística `corrección urgente`: reproduce la FORMA real de la base (identificador
`uuid.UUID`, `confianza` numeric→`Decimal`, confirmación por `rowcount`, jsonb) y
la composición de producción (el puerto `registrar_ficha_runt` del repositorio),
no solo el unit del arreglo. No se abre red ni base: conexiones y cursores son
dobles.

Cubre el wiring automático (`_aplicar_runt` sin caso explícito), el respeto del
caso explícito, la omisión sin placa sin llamar al generador, el fallo distinguible
del proveedor caído, el etiquetado `simulado`/`mock`, que el payload no lleve
claves L07 y que la expectativa de `pipeline_e2e_cli` quede intacta.
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

import jsonschema
import pytest

from qtpillo_worker.adaptadores.inferencia import runt_mock
from qtpillo_worker.adaptadores.inferencia.runt_mock import POOL_AUTO_RUNT
from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.orquestacion import analisis

REPORTE_UUID = UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
PLACA = "AAA123"
SEMILLA = 0  # RUNT_SEMILLA operativa del perfil de producción.
RUTA_SCHEMA = (
    Path(__file__).resolve().parents[3]
    / "packages" / "contracts" / "schemas" / "runt_snapshot.v1.json"
)

CLAVES_L07_PROHIBIDAS = ("propietario", "documento", "historial", "historico")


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


def _declaracion_runt():
    return SimpleNamespace(
        productor_id="runt_mock",
        modelo_clave="runt-mock-v1",
        modelo_id="11111111-1111-4111-8111-111111111111",
        senales_esperadas=(),
        insumos=(),
    )


def _perfil():
    return SimpleNamespace(
        productores_por_etapa={"runt": [_declaracion_runt()]},
        pipeline_etapas=("ocr_placa", "runt", "motor_reglas"),
    )


def _deps(registro: list, repositorio=None, *, semilla=SEMILLA, modo="mock") -> dict:
    deps = {"config_runt": SimpleNamespace(semilla_default=semilla, modo=modo)}
    if repositorio is not None:
        deps["registrar_ficha_runt"] = repositorio.registrar_ficha_runt
    else:
        def puerto(reporte_id, color, marca, snapshot, fuente):
            registro.append((reporte_id, color, marca, snapshot, fuente))
            return {"estado": "actualizada"}
        deps["registrar_ficha_runt"] = puerto
    return deps


def _redacciones(*, confianza=Decimal("0.93")):
    # `confianza` numeric→Decimal y `bbox` jsonb: forma real de la base.
    return {
        "ev-1": {
            "ocr_entrega": {
                "estado": "entregada",
                "texto": PLACA,
                "confianza": confianza,
                "bbox": {"x": 0.1, "y": 0.2, "ancho": 0.3, "alto": 0.1},
            },
        },
    }


# ---------------------------------------------------------------------------
# T3/T4 — wiring automático de `_aplicar_runt`
# ---------------------------------------------------------------------------


class TestAplicarRuntAuto:
    def test_auto_caso_en_pool_y_caso_auto(self):
        registro: list = []
        deps = _deps(registro)
        etapas = analisis._aplicar_runt(
            None, deps, {"reporte_id": REPORTE_UUID}, _redacciones(), _perfil(),
        )
        assert len(etapas) == 1
        etapa = etapas[0]
        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["caso"] in POOL_AUTO_RUNT
        assert etapa["metricas"]["caso_auto"] is True
        assert etapa["metricas"]["pool_auto"] is True
        assert etapa["metricas"]["fuente"] == "mock"
        assert etapa["metricas"]["simulado"] is True
        # El puerto recibió el UUID real y la ficha (color/marca/snapshot/fuente).
        assert registro and registro[-1][0] == REPORTE_UUID
        assert registro[-1][4] == "mock"

    def test_auto_reproducible_misma_placa_y_semilla(self):
        casos = set()
        for _ in range(10):
            etapas = analisis._aplicar_runt(
                None, _deps([]), {"reporte_id": REPORTE_UUID}, _redacciones(), _perfil(),
            )
            casos.add(etapas[0]["metricas"]["caso"])
        assert len(casos) == 1
        assert next(iter(casos)) == runt_mock.seleccionar_caso_runt(PLACA, SEMILLA)

    def test_persistencia_update_only_con_rowcount(self, schema_fixture):
        repositorio, cursor = _repo([("fila-objetivo",)], rowcount=1)
        etapas = analisis._aplicar_runt(
            None, _deps([], repositorio), {"reporte_id": REPORTE_UUID},
            _redacciones(), _perfil(),
        )
        etapa = etapas[0]
        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["persistencia"] == "actualizada"
        assert not any("insert" in sql.lower() for sql, _ in cursor.sentencias)
        update_params = next(
            params for sql, params in cursor.sentencias
            if "update public.vehiculos_reporte" in sql.lower()
        )
        assert str(REPORTE_UUID) in next(
            params for sql, params in cursor.sentencias
            if "where reporte_id" in sql.lower()
        )
        payload = json.dumps(
            [p for p in update_params if isinstance(p, str)], default=str,
        )
        for clave in CLAVES_L07_PROHIBIDAS:
            assert clave not in payload
        snapshot_json = next(
            p for p in update_params if isinstance(p, str) and "soat" in p
        )
        jsonschema.validate(json.loads(snapshot_json), schema_fixture)

    def test_sin_placa_omite_sin_llamar_generador(self, monkeypatch):
        llamadas: list = []
        original = analisis.generar_respuesta_cruda
        monkeypatch.setattr(
            analisis, "generar_respuesta_cruda",
            lambda *a, **k: llamadas.append(a) or original(*a, **k),
        )
        etapas = analisis._aplicar_runt(
            None, _deps([]), {"reporte_id": REPORTE_UUID},
            {"ev-1": {"ocr_entrega": {"estado": "entregada", "texto": "XX"}}},
            _perfil(),
        )
        etapa = etapas[0]
        assert etapa["estado"] == "omitida"
        assert etapa["motivo_omision"] == "dato_ausente"
        assert etapa["metricas"]["caso_auto"] is False
        assert etapa["metricas"]["pool_auto"] is True
        assert llamadas == []

    def test_explicito_caido_falla_distinguible(self):
        etapas = analisis._aplicar_runt(
            None, _deps([]), {"reporte_id": REPORTE_UUID}, _redacciones(), _perfil(),
            caso="proveedor_caido",
        )
        etapa = etapas[0]
        assert etapa["estado"] == "fallido"
        assert etapa["error"] == "proveedor_simulado_caido"
        assert etapa["metricas"]["caso_auto"] is False

    def test_explicito_coincidencia_no_es_auto(self):
        etapas = analisis._aplicar_runt(
            None, _deps([]), {"reporte_id": REPORTE_UUID}, _redacciones(), _perfil(),
            caso="coincidencia",
        )
        etapa = etapas[0]
        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["caso"] == "coincidencia"
        assert etapa["metricas"]["caso_auto"] is False

    def test_reemplazo_no_duplica_etapa(self):
        previa = {
            "etapa": "runt", "orden": 11, "estado": "omitida",
            "motivo_omision": "desactivada_por_configuracion",
        }
        etapas = analisis._aplicar_runt(
            [previa], _deps([]), {"reporte_id": REPORTE_UUID}, _redacciones(), _perfil(),
        )
        assert len(etapas) == 1
        assert etapas[0]["estado"] == "ok"
        assert etapas[0]["orden"] == 11


# ---------------------------------------------------------------------------
# T4 — productor: auto solo ante ausencia, explícito intacto
# ---------------------------------------------------------------------------


class TestProductorAuto:
    def test_sin_caso_auto_en_pool(self):
        salida = runt_mock.productor_runt_mock(
            {"ev-1": {"placa": PLACA, "semilla": SEMILLA, "origen_dato": "simulado"}},
        )
        medicion = salida["mediciones_por_evidencia"]["ev-1"][0]
        assert medicion["estado"] == "evaluada"
        assert medicion["detalle"]["caso"] in POOL_AUTO_RUNT
        assert medicion["detalle"]["caso_auto"] is True
        assert medicion["detalle"]["fuente"] == "mock"
        assert medicion["detalle"]["origen_dato"] == "simulado"
        assert medicion["detalle"]["simulado"] is True
        assert salida["metricas"]["pool_auto"] is True

    def test_coincidencia_explicita_literal(self):
        salida = runt_mock.productor_runt_mock(
            {"ev-1": {"placa": PLACA, "semilla": SEMILLA, "caso": "coincidencia"}},
        )
        medicion = salida["mediciones_por_evidencia"]["ev-1"][0]
        assert medicion["detalle"]["caso"] == "coincidencia"
        assert medicion["detalle"]["caso_auto"] is False

    def test_caso_vacio_trata_como_auto(self):
        salida = runt_mock.productor_runt_mock(
            {"ev-1": {"placa": PLACA, "semilla": SEMILLA, "caso": ""}},
        )
        medicion = salida["mediciones_por_evidencia"]["ev-1"][0]
        assert medicion["detalle"]["caso_auto"] is True
        assert medicion["detalle"]["caso"] in POOL_AUTO_RUNT

    def test_proveedor_caido_explicito_levantado(self):
        with pytest.raises(runt_mock.RuntMockError):
            runt_mock.productor_runt_mock(
                {"ev-1": {"placa": PLACA, "semilla": SEMILLA, "caso": "proveedor_caido"}},
            )


# ---------------------------------------------------------------------------
# No-regresión de la expectativa del arnés E2E
# ---------------------------------------------------------------------------


def test_pipeline_e2e_cli_expectativa_runt_intacta():
    from qtpillo_worker import pipeline_e2e_cli

    assert pipeline_e2e_cli.EXPECTATIVAS["runt"] == "omitida"


@pytest.fixture(scope="module")
def schema_fixture() -> dict:
    return json.loads(RUTA_SCHEMA.read_text(encoding="utf-8"))


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
