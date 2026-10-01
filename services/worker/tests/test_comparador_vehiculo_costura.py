"""CA-runt-comparador-alerta · T6: costura productiva del comparador.

Heurística `corrección urgente`: reproduce la FORMA real de la base
(identificador `uuid.UUID`, confianzas `numeric`/`Decimal`, confirmación por
`rowcount`, jsonb) y la orquestación de producción, no solo el unit. No se abre
red ni base: conexiones y cursores son dobles.

Cubre la persistencia UPDATE-only (`sin_fila` no crea, clave extra descartada
pre-SQL, 0 filas = fallo observable, JSON compatible con el CHECK), la lectura
de la ficha objetivo y la etapa `comparador_vehiculo` (ok/omitida).
"""

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from uuid import UUID

import jsonschema
import pytest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.orquestacion import analisis
from qtpillo_worker.orquestacion.comparador_vehiculo import comparar_atributos

REPORTE_UUID = UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
RUTA_SCHEMA = (
    Path(__file__).resolve().parents[3]
    / "packages" / "contracts" / "schemas" / "comparacion_vehiculo.v1.json"
)

OBSERVADO = {
    "color": "rojo", "marca": "toyota", "clase": "automovil",
    "color_conf": 0.9, "marca_conf": 0.8, "clase_conf": 0.9,
}
FICHA = {"color": "ROJO", "marca": "TOYOTA", "clase": "AUTOMOVIL"}
COMPARACION = comparar_atributos(OBSERVADO, FICHA)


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
# Persistencia UPDATE-only confirmada por filas
# ---------------------------------------------------------------------------


class TestPersistenciaComparador:
    def test_actualiza_fila_existente(self, schema):
        repositorio, cursor = _repo([("fila-objetivo",)])

        resultado = repositorio.registrar_comparador_vehiculo(
            REPORTE_UUID, "rojo", "toyota", "automovil",
            Decimal("0.9000"), Decimal("0.8000"), Decimal("0.9000"), dict(COMPARACION),
        )

        assert resultado == {"estado": "actualizada"}
        assert not any("insert" in sql.lower() for sql, _ in cursor.sentencias)
        select_params = next(
            params for sql, params in cursor.sentencias if "where reporte_id" in sql.lower()
        )
        assert str(REPORTE_UUID) in select_params
        update_params = next(
            params for sql, params in cursor.sentencias
            if "update public.vehiculos_reporte" in sql.lower()
        )
        # El UUID real llegó normalizado a str en el WHERE.
        assert str(REPORTE_UUID) not in update_params
        comparacion_json = next(
            p for p in update_params if isinstance(p, str) and "fuente_ficha" in p
        )
        jsonschema.validate(json.loads(comparacion_json), schema)

    def test_sin_fila_no_crea(self, schema):
        repositorio, cursor = _repo([])

        resultado = repositorio.registrar_comparador_vehiculo(
            REPORTE_UUID, None, None, None, None, None, None, dict(COMPARACION),
        )

        assert resultado == {"estado": "sin_fila"}
        assert all("insert" not in sql.lower() for sql, _ in cursor.sentencias)

    def test_rowcount_cero_es_fallida(self):
        repositorio, _cursor = _repo([("fila-objetivo",)], rowcount=0)

        resultado = repositorio.registrar_comparador_vehiculo(
            REPORTE_UUID, "rojo", "toyota", "automovil", None, None, None, dict(COMPARACION),
        )

        assert resultado == {"estado": "fallida", "motivo": "escritura_sin_filas"}

    def test_confianza_fuera_de_rango_descarta_pre_sql(self):
        repositorio, cursor = _repo([("fila-objetivo",)])

        resultado = repositorio.registrar_comparador_vehiculo(
            REPORTE_UUID, "rojo", "toyota", "automovil", Decimal("1.5"), None, None,
            dict(COMPARACION),
        )

        assert resultado == {"estado": "descartada", "motivo": "color_obs_conf_invalida"}
        assert cursor.sentencias == []

    def test_comparacion_con_clave_extra_descarta_pre_sql(self):
        repositorio, cursor = _repo([("fila-objetivo",)])

        resultado = repositorio.registrar_comparador_vehiculo(
            REPORTE_UUID, "rojo", "toyota", "automovil", None, None, None,
            {**COMPARACION, "extra": 1},
        )

        assert resultado == {"estado": "descartada", "motivo": "comparacion_invalida"}
        assert cursor.sentencias == []

    def test_resultado_fuera_de_enum_descarta(self):
        repositorio, cursor = _repo([("fila-objetivo",)])
        rota = json.loads(json.dumps(COMPARACION))
        rota["color"]["resultado"] = "no_coincide"

        resultado = repositorio.registrar_comparador_vehiculo(
            REPORTE_UUID, "rojo", "toyota", "automovil", None, None, None, rota,
        )

        assert resultado == {"estado": "descartada", "motivo": "comparacion_invalida"}
        assert cursor.sentencias == []


class TestLecturaFicha:
    def test_lee_color_marca_clase(self):
        repositorio, _cursor = _repo([("ROJO", "TOYOTA", "AUTOMOVIL", {"fuente_ficha": "mock"})])

        ficha = repositorio.leer_objetivo_vehiculo(REPORTE_UUID)

        assert ficha == {
            "color": "ROJO", "marca": "TOYOTA", "clase": "AUTOMOVIL",
            "comparacion_vehiculo": {"fuente_ficha": "mock"},
        }

    def test_sin_fila_es_none(self):
        repositorio, _cursor = _repo([])
        assert repositorio.leer_objetivo_vehiculo(REPORTE_UUID) is None


# ---------------------------------------------------------------------------
# Orquestación de la etapa (ok / omitida sin llamadas)
# ---------------------------------------------------------------------------


def _deps(ficha, *, registros: list | None = None):
    registros = registros if registros is not None else []

    def leer(_reporte_id):
        return ficha

    def registrar(reporte_id, color, marca, clase, cc, mc, kc, comparacion):
        registros.append((color, marca, clase, cc, mc, kc, comparacion))
        return {"estado": "actualizada"}

    return {"leer_objetivo_vehiculo": leer, "registrar_comparador_vehiculo": registrar}, registros


class TestOrquestacionComparador:
    def test_sin_ficha_ni_observacion_omite_sin_llamar(self):
        deps, registros = _deps(None)
        etapa = analisis.coordinar_comparador(
            deps, {"reporte_id": str(REPORTE_UUID)}, {}, orden=12,
        )

        assert etapa["estado"] == "omitida"
        assert etapa["motivo_omision"] == "dato_ausente"
        assert etapa["metricas"]["resultado"] == "sin_ficha_ni_observacion"
        assert registros == []

    def test_con_ficha_y_observacion_persiste(self):
        deps, registros = _deps(dict(FICHA))
        redacciones = {"ev-1": {"vlm_atributos": {"estado": "entregada", "atributos": dict(OBSERVADO)}}}

        etapa = analisis.coordinar_comparador(
            deps, {"reporte_id": str(REPORTE_UUID)}, redacciones, orden=12,
        )

        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["fuente"] == "mock"
        assert etapa["metricas"]["simulado"] is True
        assert etapa["metricas"]["resultado"] == (
            "color=coincide,marca=coincide,clase=coincide"
        )
        assert etapa["metricas"]["discrepancias"] == ""
        assert len(registros) == 1

    def test_discrepancia_reportada_y_persistida(self):
        deps, registros = _deps({"color": "AZUL", "marca": "TOYOTA", "clase": "AUTOMOVIL"})
        redacciones = {"ev-1": {"vlm_atributos": {"estado": "entregada", "atributos": dict(OBSERVADO)}}}

        etapa = analisis.coordinar_comparador(
            deps, {"reporte_id": str(REPORTE_UUID)}, redacciones, orden=12,
        )

        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["discrepancias"] == "color"
        assert registros[0][6]["color"]["resultado"] == "discrepa"

    def test_solo_ficha_compara_indeterminado(self):
        deps, registros = _deps(dict(FICHA))
        etapa = analisis.coordinar_comparador(
            deps, {"reporte_id": str(REPORTE_UUID)}, {}, orden=12,
        )

        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["resultado"] == (
            "color=indeterminado,marca=indeterminado,clase=indeterminado"
        )
        assert len(registros) == 1

    def test_obs_fallida_no_tumba(self):
        deps, registros = _deps(dict(FICHA))
        redacciones = {"ev-1": {"vlm_atributos": {"estado": "fallida", "envelope": {"codigo": "TIMEOUT"}}}}

        etapa = analisis.coordinar_comparador(
            deps, {"reporte_id": str(REPORTE_UUID)}, redacciones, orden=12,
        )

        assert etapa["estado"] == "ok"
        assert etapa["metricas"]["resultado"] == (
            "color=indeterminado,marca=indeterminado,clase=indeterminado"
        )


class TestActivacion:
    def test_declarado_con_vlm_innti(self):
        from types import SimpleNamespace

        prod = SimpleNamespace(modelo_clave="vlm-innti-dev")
        perfil = SimpleNamespace(productores_por_etapa={"deteccion": (prod,)})
        assert analisis._comparador_declarado(perfil) is True

    def test_no_declarado_sin_vlm(self):
        from types import SimpleNamespace

        perfil = SimpleNamespace(
            productores_por_etapa={
                "deteccion": (SimpleNamespace(modelo_clave="deteccion-objetos"),),
            },
        )
        assert analisis._comparador_declarado(perfil) is False


class TestAplicarComparador:
    def test_reemplaza_etapa_existente(self):
        deps, _registros = _deps(dict(FICHA))
        redacciones = {"ev-1": {"vlm_atributos": {"estado": "entregada", "atributos": dict(OBSERVADO)}}}
        previa = {"etapa": "comparador_vehiculo", "orden": 12, "estado": "omitida",
                  "motivo_omision": "dato_ausente"}

        etapas = analisis._aplicar_comparador(
            [previa], deps, {"reporte_id": str(REPORTE_UUID)}, redacciones, None,
        )

        assert len(etapas) == 1
        assert etapas[0]["estado"] == "ok"

    def test_anexa_si_no_existe(self):
        deps, _registros = _deps(dict(FICHA))
        etapas = analisis._aplicar_comparador(
            [{"etapa": "runt", "orden": 11, "estado": "ok"}],
            deps, {"reporte_id": str(REPORTE_UUID)}, {}, None,
        )

        assert [e["etapa"] for e in etapas] == ["runt", "comparador_vehiculo"]
        assert etapas[1]["orden"] == 12


if __name__ == "__main__":
    raise SystemExit(pytest.main([__file__, "-q"]))
