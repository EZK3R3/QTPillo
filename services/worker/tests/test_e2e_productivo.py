import unittest
import os
import sys
from types import SimpleNamespace

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))

from qtpillo_worker.adaptadores.persistencia import MemoriaRepositorio
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.adaptadores.storage import AlmacenDerivadas
from qtpillo_worker.composicion import construir_dependencias_corrida
from qtpillo_worker.orquestacion.analisis import procesar_corrida, validar_resultado
from qtpillo_pixelguard.perfil import cargar_perfil
from qtpillo_pixelguard.contratos import ProductorEjecutor
from qtpillo_worker.pixelguard import ejecutar_pixelguard
from qtpillo_pixelguard.senales import evaluar_near_duplicates

from test_frontera_contractual import (  # noqa: E402
    EV1,
    PERFIL_ID,
    mediciones_evidencia,
    perfil_valido,
)


class TestAceptacionProductiva(unittest.TestCase):
    def test_storage_exige_auditoria_y_confirmacion(self):
        storage = AlmacenDerivadas()
        with self.assertRaises(Exception):
            storage.descargar_origen("00000000-0000-4000-8000-000000000001")
        storage.registrar_acceso("00000000-0000-4000-8000-000000000001", "analisis")
        arte = storage.escribir_derivada("00000000-0000-4000-8000-000000000001", "miniatura", b"x")
        self.assertFalse(storage.esta_persistida(arte["ruta_storage"]))

    def test_repositorio_expone_idempotencia(self):
        repo = MemoriaRepositorio()
        self.assertFalse(repo.ya_persistido("analisis"))

    def test_ca5_e2e_contrato_embeddings_near_duplicates_y_veto(self):
        bruto = perfil_valido()
        bruto["pipeline"]["etapas"] = ["embeddings", *bruto["pipeline"]["etapas"]]
        bruto["pipeline"]["embeddings"] = {
            "generacion_timeout_ms": {"desarrollo": 30000, "produccion": 10000},
            "busqueda_timeout_ms": {"desarrollo": 1000, "produccion": 1000},
        }
        bruto["modelos"].append({
            "etapa": "embeddings",
            "modelo_id": PERFIL_ID,
            "clave": "embedding-dinov2-base-f9e44c8",
            "version": "f9e44c814b77203eaa57a6bdbbd535f21ede1415",
            "productor_id": "dinov2_embeddings",
            "senales_esperadas": [],
            "insumos": ["original"],
        })
        perfil = cargar_perfil(bruto)
        candidato = {
            "evidencia_similar_id": "77777777-7777-4777-8777-777777777777",
            "reporte_similar_id": "88888888-8888-4888-8888-888888888888",
            "similitud": 0.96,
            "modelo_id": PERFIL_ID,
            "revision_modelo": "f9e44c814b77203eaa57a6bdbbd535f21ede1415",
        }
        near = evaluar_near_duplicates(
            {"origen_dato": "real", "near_duplicates": {
                "estado": "ok", "modelo_id": PERFIL_ID,
                "revision_modelo": candidato["revision_modelo"],
                "candidatos": [candidato],
            }},
            perfil,
            EV1,
        )
        mediciones = [m for m in mediciones_evidencia()
                      if m["clave"] != "embedding_near_dup"] + [near]
        vector = [1.0] + [0.0] * 767
        declaracion_embeddings = perfil.productores_por_etapa["embeddings"][0]
        productores = {"embeddings": [ProductorEjecutor(
            declaracion=declaracion_embeddings, callable=lambda _ctx: {}
        )]}
        resultado = ejecutar_pixelguard(
            [b"original-canonico"], [], perfil,
            {EV1: mediciones}, "real", evidencias_ids=[EV1],
            productores=productores,
            contextos_por_evidencia={EV1: {
                "original": b"original-canonico",
                "near_duplicates": {
                    "estado": "ok", "modelo_id": PERFIL_ID,
                    "revision_modelo": candidato["revision_modelo"],
                    "candidatos": [candidato],
                },
            }},
            embeddings_reutilizados=[{
                "evidencia_id": EV1, "modelo_id": PERFIL_ID,
                "revision_modelo": candidato["revision_modelo"],
                "embedding": vector,
            }],
        )
        self.assertEqual(resultado["version"], 1)
        self.assertEqual(len(resultado["embeddings"]), 1)
        self.assertEqual(resultado["embeddings"][0]["revision_modelo"], candidato["revision_modelo"])
        near_senal = next(s for s in resultado["evidencias"][0]["senales"]
                          if s["clave"] == "embedding_near_dup")
        self.assertEqual(near_senal["valor"], 0.96)
        self.assertLessEqual(resultado["score"], 39)
        validar_resultado(resultado, perfil, analisis_id="99999999-9999-4999-8999-999999999999",
                          reporte_id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
        repo = MemoriaRepositorio()
        repo.persistir_resultado(
            resultado,
            {"analisis_id": "99999999-9999-4999-8999-999999999999",
             "reporte_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
             "perfil_ejecucion_id": PERFIL_ID},
            perfil,
        )
        self.assertEqual(len(repo.tablas["embeddings"]), 1)
        self.assertLessEqual(repo.tablas["scores"][0]["score"], 39)


class _CursorEspiaOrigen:
    description = [("declarar_origen_analisis",)]

    def __init__(self, registro):
        self.registro = registro

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, sql, params):
        self.registro.append((sql, params))

    def fetchone(self):
        return None


class _ConexionEspiaOrigen:
    def __init__(self, registro):
        self.registro = registro

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def cursor(self):
        return _CursorEspiaOrigen(self.registro)

    def commit(self):
        pass


def _fallo_posterior(*_args, **_kwargs):
    raise RuntimeError("fallo posterior a la declaracion")


class TestOrigenDatoCosturaProductiva(unittest.TestCase):
    """CA-origen-dato-metricas: costura productiva del origen efectivo.

    Reproduce el formato real de la base y las conexiones como producción: la
    composición real (`construir_dependencias_corrida`) cablea el puerto al
    adaptador `PostgresWorker`, cuyo `_call` emite la RPC productiva
    `select public.declarar_origen_analisis(%s,%s)`. El resto de bordes
    (Storage/DB y cursor) son dobles; la semántica de la base (declare-once,
    reserva, reintento y métricas oficiales) se verifica en pgTAP
    `supabase/tests/102_declarar_origen_corrida.sql`.
    """

    SQL = "select public.declarar_origen_analisis(%s,%s)"

    def _deps(self, *, origenes):
        from test_origen_dato_corrida import (
            ANALISIS_ID,
            _config,
            _deps_corrida,
            _repositorio_fake,
        )

        registro: list = []
        postgres = PostgresWorker(
            "postgres://test", connect=lambda _url: _ConexionEspiaOrigen(registro)
        )
        deps, _observado = _deps_corrida(origenes=origenes)
        deps.pop("declarar_origen", None)
        composicion = construir_dependencias_corrida(
            config=_config(),
            postgres=postgres,
            repositorio=_repositorio_fake(),
            storage=SimpleNamespace(
                descargar_origen=lambda *_a: b"",
                subir_derivada=lambda *_a: None,
                borrar_derivada=lambda *_a: None,
            ),
            coordinador_contexto=SimpleNamespace(preparar=lambda datos: datos),
            incluir_neurocnt=False,
        )
        deps["declarar_origen"] = composicion["declarar_origen"]
        return deps, registro, ANALISIS_ID

    def test_origen_dato_real_declara_por_la_composicion(self):
        deps, registro, analisis_id = self._deps(origenes=("real", "real"))
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "completar")
        self.assertEqual(registro, [(self.SQL, (analisis_id, "real"))])

    def test_origen_dato_simulado_no_declara(self):
        deps, registro, _analisis_id = self._deps(origenes=("real", "simulado"))
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "completar")
        self.assertEqual(registro, [])

    def test_origen_dato_real_que_falla_despues_igual_declara(self):
        deps, registro, analisis_id = self._deps(origenes=("real", "real"))
        deps["llamar_pixelguard"] = _fallo_posterior
        decision = procesar_corrida(deps)
        self.assertEqual(registro, [(self.SQL, (analisis_id, "real"))])
        self.assertNotEqual(decision.accion, "completar")

