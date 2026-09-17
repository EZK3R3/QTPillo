import unittest
import os
import sys

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))

from qtpillo_worker.adaptadores.persistencia import MemoriaRepositorio
from qtpillo_worker.adaptadores.storage import AlmacenDerivadas
from qtpillo_worker.orquestacion.analisis import validar_resultado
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
