"""CA-capacidades-vlm-innti · T5: puertos VLM, corrección de etapas y modelo_id.

Costura productiva (heurística `corrección urgente`): puertos reales
(`registrar_clasificacion_vlm` / `registrar_detecciones_vlm`) con conexión falsa,
corrección worker-side de las tres etapas y derivación de `modelo_id` desde la
trazabilidad. Sin red ni base real.
"""

from __future__ import annotations

import json
import os
import sys
from types import SimpleNamespace

import pytest

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio  # noqa: E402
from qtpillo_worker.adaptadores.persistencia.etapas import proyectar_etapa  # noqa: E402
from qtpillo_worker.adaptadores.persistencia import MemoriaRepositorio  # noqa: E402
from qtpillo_worker.orquestacion.analisis import (  # noqa: E402
    _corregir_etapas_worker,
    _persistir_vlm,
)
from qtpillo_pixelguard.pipeline import construir_registro_etapa  # noqa: E402


class CursorFalso:
    rowcount = 1

    def __init__(self, respuestas=None):
        self.respuestas = list(respuestas or [])
        self.sentencias: list[tuple[str, tuple]] = []
        self.cerrado = False

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def fetchone(self):
        return self.respuestas.pop(0) if self.respuestas else None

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


def _repo(respuestas=None):
    cursor = CursorFalso(respuestas)
    conexion = ConexionFalsa(cursor)
    repo = PostgresRepositorio("postgres://test", connect=lambda _url: conexion)
    return repo, cursor, conexion


def _sentencias(cursor) -> str:
    return " ".join(sql for sql, _ in cursor.sentencias).lower()


MODELO_VLM = "3e7327a4-e3e2-4c66-a387-5c95f064049c"

PROPUESTA = {
    "codigo": "C.02", "literal": "a", "confianza": 0.9,
    "razonamiento": "vehículo en zona restringida",
}


# ---------------------------------------------------------------------------
# Puerto de clasificación
# ---------------------------------------------------------------------------


class TestRegistrarClasificacion:
    def test_inserta_fuente_vlm(self):
        repo, cursor, conexion = _repo()

        resultado = repo.registrar_clasificacion_vlm(
            "rep-1", "an-1", "ev-1", dict(PROPUESTA), MODELO_VLM,
        )

        assert resultado == {"estado": "registrada"}
        sql = _sentencias(cursor)
        assert "insert into public.clasificaciones" in sql
        assert "'vlm'" in sql
        insert_sql, params = next(
            (s, p) for s, p in cursor.sentencias
            if "insert into public.clasificaciones" in s.lower()
        )
        assert "respuesta_cruda" in insert_sql.lower()
        assert MODELO_VLM in params
        assert "C.02" in params
        assert conexion.commits == 1
        assert conexion.rollbacks == 0

    def test_razonamiento_vacio_no_descarta_por_forma(self):
        # El contrato `vlm_salida.v1` (y `propuesta_valida` de neuralmask) solo
        # exigen `razonamiento: string ≤2000`, no no-vacío (#7588).
        repo, cursor, conexion = _repo()
        propuesta = dict(PROPUESTA, razonamiento="")

        resultado = repo.registrar_clasificacion_vlm(
            "rep-1", "an-1", "ev-1", propuesta, MODELO_VLM,
        )

        assert resultado == {"estado": "registrada"}
        assert "insert into public.clasificaciones" in _sentencias(cursor)
        assert conexion.commits == 1
        assert conexion.rollbacks == 0

    @pytest.mark.parametrize("propuesta,motivo", [
        ({"codigo": "ZZZ", "confianza": 0.9, "razonamiento": "x"}, "propuesta_invalida"),
        ({"codigo": "C.02", "confianza": 2.0, "razonamiento": "x"}, "propuesta_invalida"),
        ({"codigo": "C.02", "confianza": 0.9}, "propuesta_invalida"),
        ("no-es-dict", "propuesta_invalida"),
    ])
    def test_descarta_sin_escribir(self, propuesta, motivo):
        repo, cursor, conexion = _repo()

        resultado = repo.registrar_clasificacion_vlm(
            "rep-1", "an-1", "ev-1", propuesta, MODELO_VLM,
        )

        assert resultado == {"estado": "descartada", "motivo": motivo}
        assert cursor.sentencias == []
        assert conexion.commits == 0
        assert conexion.rollbacks == 0

    def test_rechazo_de_la_base_es_descartada(self):
        repo, _cursor, conexion = _repo()

        def _connect(_url):
            conexion_falsa = ConexionFalsa(CursorFalso())

            def _cursor():
                raise RuntimeError("fk violada")

            # El cursor de _fase se abre con conexion.cursor(); se reemplaza.
            conexion_falsa.cursor = _cursor
            return conexion_falsa

        repo = PostgresRepositorio("postgres://test", connect=_connect)
        resultado = repo.registrar_clasificacion_vlm(
            "rep-1", "an-1", "ev-1", dict(PROPUESTA), MODELO_VLM,
        )
        assert resultado["estado"] == "descartada"
        assert resultado["motivo"] == "persistencia_rechazada"


# ---------------------------------------------------------------------------
# Puerto de detecciones
# ---------------------------------------------------------------------------


class TestRegistrarDetecciones:
    def test_mapea_vehiculos_y_omite_no_objetivo(self):
        repo, cursor, conexion = _repo()
        detecciones = [
            {"clase": "moto", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.91},
            {"clase": "persona", "bbox": [0.1, 0.1, 0.1, 0.1], "confianza": 0.77},
            {"clase": "carro", "bbox": [1.5, 0.0, 0.1, 0.1], "confianza": 0.8},
        ]

        resultado = repo.registrar_detecciones_vlm("rep-1", "ev-1", detecciones, "vlm-innti-dev")

        assert resultado == {"estado": "registradas", "n": 1}
        # Una sola sentencia, sin DELETE: qtpillo_worker no tiene ese privilegio.
        assert len(cursor.sentencias) == 1
        sql, params = cursor.sentencias[0]
        assert "delete" not in sql.lower()
        assert "insert into public.vehiculos_reporte" in sql.lower()
        assert "not exists" in sql.lower() and "es_objetivo = false" in sql.lower()
        assert json.loads(params[2]) == [{"tipo": "moto", "bbox": [0.1, 0.2, 0.3, 0.4]}]
        assert conexion.commits == 1

    def test_reintento_conserva_las_previas(self):
        repo, cursor, _conexion = _repo()
        cursor.rowcount = 0  # (reporte, evidencia) ya tenía no-objetivo: el not exists no inserta

        resultado = repo.registrar_detecciones_vlm(
            "rep-1", "ev-1", [{"clase": "bus", "bbox": [0.1, 0.1, 0.2, 0.2]}], None,
        )

        assert resultado == {"estado": "registradas", "n": 0, "previas_conservadas": True}

    def test_lista_vacia_no_escribe(self):
        repo, cursor, _conexion = _repo()

        resultado = repo.registrar_detecciones_vlm("rep-1", "ev-1", [], "vlm-innti-dev")

        assert resultado == {"estado": "registradas", "n": 0}
        assert cursor.sentencias == []

    def test_detecciones_no_lista_descarta(self):
        repo, cursor, _conexion = _repo()
        assert repo.registrar_detecciones_vlm("rep-1", "ev-1", "x", None) == {
            "estado": "descartada", "motivo": "detecciones_invalidas",
        }
        assert cursor.sentencias == []


# ---------------------------------------------------------------------------
# Derivación de modelo_id y corrección de etapas
# ---------------------------------------------------------------------------


def _etapa_omitida(etapa: str, modelo_id: str | None = MODELO_VLM) -> dict:
    return construir_registro_etapa(
        etapa, 1, "omitida",
        motivo_omision="desactivada_por_configuracion",
        metricas={"causa": "adaptador_no_disponible"},
        senales_omitidas=["calidad_imagen"] if etapa == "deteccion" else [],
        trazabilidad=[{
            "productor_id": f"{etapa}-productor", "modelo_id": modelo_id,
            "categoria_fallo": None, "duracion_ms": 0.0, "intento": 1,
        }],
    )


def _perfil_worker() -> SimpleNamespace:
    return SimpleNamespace(productores_por_etapa={
        "clasificacion_vlm": (SimpleNamespace(
            productor_id="clasificacion_vlm-productor", modelo_clave="vlm-innti-dev",
            modelo_id=MODELO_VLM,
        ),),
        "deteccion": (SimpleNamespace(
            productor_id="deteccion-productor", modelo_clave="vlm-innti-dev",
            modelo_id=MODELO_VLM,
        ),),
        "ocr_placa": (SimpleNamespace(
            productor_id="ocr_placa-productor", modelo_clave="ocr-plate-recognizer",
            modelo_id="da8a86e8-3190-4959-af27-ad03cc566650",
        ),),
    })


class TestModeloIdProyeccion:
    def test_single_producer_deriva_modelo_id(self):
        fila = proyectar_etapa(_etapa_omitida("deteccion"))
        assert fila["modelo_id"] == MODELO_VLM

    def test_multi_producer_deja_modelo_id_ausente(self):
        etapa = _etapa_omitida("deteccion")
        etapa["trazabilidad"].append({
            "productor_id": "otro", "modelo_id": "22222222-2222-4222-8222-222222222222",
            "categoria_fallo": None, "duracion_ms": 0.0, "intento": 1,
        })
        fila = proyectar_etapa(etapa)
        assert "modelo_id" not in fila or fila.get("modelo_id") is None

    def test_memoria_escribir_etapas_persiste_modelo_id(self):
        repo = MemoriaRepositorio()
        repo.escribir_etapas("an-1", [_etapa_omitida("deteccion")])
        fila = repo.tablas["analisis_etapas"][-1]
        assert fila["modelo_id"] == MODELO_VLM


class TestCorreccionEtapas:
    def _redaccion_ok(self) -> dict:
        return {
            "intento_clasificacion": "obtenida",
            "vlm_clasificacion": {"estado": "entregada", "propuesta": dict(PROPUESTA)},
            "intento_deteccion": "obtenida",
            "vlm_detecciones": {
                "estado": "entregada",
                "detecciones": [{"clase": "moto", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.91}],
            },
            "intento_placa": "obtenida",
            "ocr_entrega": {"estado": "entregada", "texto": "ABC123", "confianza_informada": 1.0},
        }

    def test_etapas_ok_con_via_ejecucion(self):
        etapas = [
            _etapa_omitida("ocr_placa", "da8a86e8-3190-4959-af27-ad03cc566650"),
            _etapa_omitida("clasificacion_vlm"),
            _etapa_omitida("deteccion"),
        ]
        redacciones = {"ev-1": self._redaccion_ok()}
        persist = {"ev-1": {"clasificacion": "ok", "detecciones": "ok"}}

        corregidas = {e["etapa"]: e for e in _corregir_etapas_worker(
            etapas, redacciones, _perfil_worker(), persist,
        )}

        for etapa in ("ocr_placa", "clasificacion_vlm", "deteccion"):
            assert corregidas[etapa]["estado"] == "ok"
            assert corregidas[etapa]["motivo_omision"] is None
            assert corregidas[etapa]["metricas"]["via_ejecucion"] == "orquestacion_worker"
        assert proyectar_etapa(corregidas["ocr_placa"])["modelo_id"] == (
            "da8a86e8-3190-4959-af27-ad03cc566650"
        )

    def test_vlm_caido_deja_fallido(self):
        etapas = [_etapa_omitida("clasificacion_vlm"), _etapa_omitida("deteccion")]
        redacciones = {"ev-1": {
            "intento_clasificacion": "sin_resultado",
            "vlm_clasificacion": {"estado": "fallida", "envelope": {"codigo": "TIMEOUT", "reintentable": True}},
            "intento_deteccion": "sin_resultado",
            "vlm_detecciones": {"estado": "fallida", "envelope": {"codigo": "SALIDA_INVALIDA", "reintentable": False}},
        }}
        persist = {"ev-1": {"clasificacion": "fallida", "detecciones": "fallida"}}

        corregidas = {e["etapa"]: e for e in _corregir_etapas_worker(
            etapas, redacciones, _perfil_worker(), persist,
        )}

        assert corregidas["clasificacion_vlm"]["estado"] == "fallido"
        assert corregidas["clasificacion_vlm"]["trazabilidad"][0]["categoria_fallo"] == "timeout"
        assert corregidas["clasificacion_vlm"]["error"] == "timeout"
        assert corregidas["deteccion"]["estado"] == "fallido"
        assert corregidas["deteccion"]["trazabilidad"][0]["categoria_fallo"] == "salida_invalida"
        assert corregidas["deteccion"]["senales_fallidas"] == ["calidad_imagen"]

    def test_no_toca_otras_etapas(self):
        otra = construir_registro_etapa("runt", 1, "ok", metricas={})
        etapas = [otra, _etapa_omitida("deteccion")]
        redacciones = {"ev-1": self._redaccion_ok()}
        persist = {"ev-1": {"clasificacion": "ok", "detecciones": "ok"}}
        corregidas = _corregir_etapas_worker(etapas, redacciones, _perfil_worker(), persist)
        assert corregidas[0] == otra

    def test_clasificacion_obtenida_no_persistida_deja_fallido(self):
        # Bug #7588: «obtenida y no persistida» caía en `return None` y la etapa
        # quedaba omitida/desactivada_por_configuracion, silenciando el descarte.
        etapas = [_etapa_omitida("clasificacion_vlm")]
        redacciones = {"ev-1": {
            "intento_clasificacion": "obtenida",
            "vlm_clasificacion": {"estado": "entregada", "propuesta": dict(PROPUESTA)},
        }}
        persist = {"ev-1": {
            "clasificacion": "descartada",
            "clasificacion_motivo": "propuesta_invalida",
        }}

        corregidas = {e["etapa"]: e for e in _corregir_etapas_worker(
            etapas, redacciones, _perfil_worker(), persist,
        )}

        etapa = corregidas["clasificacion_vlm"]
        assert etapa["estado"] == "fallido"
        assert etapa["motivo_omision"] is None
        assert etapa["metricas"]["via_ejecucion"] == "orquestacion_worker"
        assert etapa["metricas"]["motivo_persistencia"] == "propuesta_invalida"
        assert etapa["trazabilidad"][0]["productor_id"] == "clasificacion_vlm-productor"
        assert etapa["trazabilidad"][0]["categoria_fallo"] == "fallo_productor"

    def test_descarte_productivo_conserva_motivo_y_fallido(self):
        # Costura productiva (heurística `corrección urgente`): puerto real sobre
        # conexión falsa que rechaza la escritura, como en producción.
        def _connect(_url):
            conexion_falsa = ConexionFalsa(CursorFalso())

            def _cursor():
                raise RuntimeError("fk violada")

            conexion_falsa.cursor = _cursor
            return conexion_falsa

        repo = PostgresRepositorio("postgres://test", connect=_connect)
        redaccion = {
            "intento_clasificacion": "obtenida",
            "vlm_clasificacion": {"estado": "entregada", "propuesta": dict(PROPUESTA)},
        }
        persist = _persistir_vlm(
            {"registrar_clasificacion_vlm": repo.registrar_clasificacion_vlm},
            {"reporte_id": "rep-1"}, "an-1", {"ev-1": redaccion}, _perfil_worker(),
        )
        assert persist["ev-1"]["clasificacion"] == "descartada"
        assert persist["ev-1"]["clasificacion_motivo"] == "persistencia_rechazada"

        corregidas = {e["etapa"]: e for e in _corregir_etapas_worker(
            [_etapa_omitida("clasificacion_vlm")], {"ev-1": redaccion},
            _perfil_worker(), persist,
        )}
        assert corregidas["clasificacion_vlm"]["estado"] == "fallido"
        assert (
            corregidas["clasificacion_vlm"]["metricas"]["motivo_persistencia"]
            == "persistencia_rechazada"
        )


class TestPersistirVlm:
    def test_persiste_clasificacion_y_detecciones(self):
        llamadas = {"clasificacion": [], "detecciones": []}
        deps = {
            "registrar_clasificacion_vlm": lambda *a: llamadas["clasificacion"].append(a) or {"estado": "registrada"},
            "registrar_detecciones_vlm": lambda *a: llamadas["detecciones"].append(a) or {"estado": "registradas", "n": 1},
        }
        redaccion = {
            "vlm_clasificacion": {"estado": "entregada", "propuesta": dict(PROPUESTA)},
            "vlm_detecciones": {"estado": "entregada", "detecciones": [
                {"clase": "moto", "bbox": [0.1, 0.2, 0.3, 0.4], "confianza": 0.9},
            ]},
        }
        resultado = _persistir_vlm(
            deps, {"reporte_id": "rep-1"}, "an-1", {"ev-1": redaccion}, _perfil_worker(),
        )
        assert resultado["ev-1"] == {"clasificacion": "ok", "detecciones": "ok"}
        assert llamadas["clasificacion"][0][3]["codigo"] == "C.02"
        assert len(llamadas["detecciones"][0][2]) == 1

    def test_puerto_caido_no_tumba_y_marca_fallida(self):
        def _explota(*_a):
            raise RuntimeError("boom")

        deps = {"registrar_clasificacion_vlm": _explota, "registrar_detecciones_vlm": _explota}
        redaccion = {
            "vlm_clasificacion": {"estado": "entregada", "propuesta": dict(PROPUESTA)},
            "vlm_detecciones": {"estado": "entregada", "detecciones": []},
        }
        resultado = _persistir_vlm(
            deps, {"reporte_id": "rep-1"}, "an-1", {"ev-1": redaccion}, _perfil_worker(),
        )
        assert resultado["ev-1"] == {"clasificacion": "fallida", "detecciones": "fallida"}

    def test_descarte_conserva_motivo(self):
        deps = {
            "registrar_clasificacion_vlm": lambda *a: {
                "estado": "descartada", "motivo": "propuesta_invalida",
            },
            "registrar_detecciones_vlm": lambda *a: {
                "estado": "descartada", "motivo": "detecciones_invalidas",
            },
        }
        redaccion = {
            "vlm_clasificacion": {"estado": "entregada", "propuesta": dict(PROPUESTA)},
            "vlm_detecciones": {"estado": "entregada", "detecciones": "x"},
        }

        resultado = _persistir_vlm(
            deps, {"reporte_id": "rep-1"}, "an-1", {"ev-1": redaccion}, _perfil_worker(),
        )

        assert resultado["ev-1"]["clasificacion"] == "descartada"
        assert resultado["ev-1"]["clasificacion_motivo"] == "propuesta_invalida"
        assert resultado["ev-1"]["detecciones"] == "descartada"
        assert resultado["ev-1"]["detecciones_motivo"] == "detecciones_invalidas"

