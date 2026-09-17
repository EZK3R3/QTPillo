"""Pruebas de validación y timeout de la fase pura de embeddings CA5."""

import sys
import time
import unittest
from copy import deepcopy
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))

from qtpillo_pixelguard.embeddings import (  # noqa: E402
    EmbeddingError,
    EmbeddingTimeout,
    ejecutar_fase_embeddings,
    validar_vector_embedding,
)
from qtpillo_pixelguard.senales.duplicados import evaluar_near_duplicates  # noqa: E402


EVIDENCIA = "11111111-1111-4111-8111-111111111111"
MODELO = "22222222-2222-4222-8222-222222222222"
REVISION = "f9e44c814b77203eaa57a6bdbbd535f21ede1415"


def _vector():
    return [1.0] + [0.0] * 767


class TestEmbeddingsNearDuplicates(unittest.TestCase):
    def test_valida_vector_768_normalizado(self):
        self.assertEqual(len(validar_vector_embedding(_vector())), 768)

    def test_rechaza_dimension_y_norma(self):
        with self.assertRaisesRegex(EmbeddingError, "dimension"):
            validar_vector_embedding([0.0])
        with self.assertRaisesRegex(EmbeddingError, "norma"):
            validar_vector_embedding([0.0] * 768)

    def test_fase_exige_ids_y_modelo_revision(self):
        resultado = ejecutar_fase_embeddings(
            {EVIDENCIA: {"original": b"imagen"}},
            lambda contextos: {
                "embeddings": [{
                    "evidencia_id": EVIDENCIA,
                    "modelo_id": MODELO,
                    "revision_modelo": REVISION,
                    "embedding": _vector(),
                }],
            },
            modelo_id=MODELO,
            revision_modelo=REVISION,
            timeout_ms=1000,
        )
        self.assertEqual(resultado["metricas"]["embeddings_generados"], 1)
        self.assertFalse(resultado["reutilizado"])

    def test_timeout_es_fail_closed(self):
        def productor(_):
            time.sleep(0.03)
            return []

        with self.assertRaises(EmbeddingTimeout):
            ejecutar_fase_embeddings(
                {EVIDENCIA: {"original": b"imagen"}}, productor,
                modelo_id=MODELO, revision_modelo=REVISION, timeout_ms=1,
            )

    def test_productor_tipado_conserva_codigo_fase_y_reintentable(self):
        class ErrorTransitorio(RuntimeError):
            codigo = "dinov2_inferencia_fallida"
            fase = "generacion"
            reintentable = True

        with self.assertRaises(EmbeddingError) as contexto:
            ejecutar_fase_embeddings(
                {EVIDENCIA: {"original": b"imagen"}},
                lambda _contextos: (_ for _ in ()).throw(ErrorTransitorio("/private/path")),
                modelo_id=MODELO,
                revision_modelo=REVISION,
                timeout_ms=1000,
            )
        self.assertEqual(contexto.exception.codigo, "dinov2_inferencia_fallida")
        self.assertEqual(contexto.exception.fase, "generacion")
        self.assertTrue(contexto.exception.reintentable)
        self.assertNotIn("/private/path", str(contexto.exception))

    def test_empate_repite_orden_sql_fecha_descendente_evidencia_ascendente(self):
        primero = "123e4567-e89b-12d3-a456-42661417abcd"
        segundo = "123e4567-e89b-12d3-a456-42661417abce"
        contexto = {
            "near_duplicates": {
                "estado": "ok", "modelo_id": MODELO, "revision_modelo": REVISION,
                "candidatos": [
                    {"evidencia_similar_id": segundo, "reporte_similar_id": segundo,
                     "similitud": 0.95, "creado_en": "2026-09-17T10:00:00+00:00"},
                    {"evidencia_similar_id": primero, "reporte_similar_id": primero,
                     "similitud": 0.95, "creado_en": "2026-09-17T10:00:00+00:00"},
                ],
            }
        }
        resultado = evaluar_near_duplicates(contexto, None, EVIDENCIA)
        self.assertEqual(resultado["detalle"]["evidencia_similar_id"], primero)

    def test_consulta_vacia_es_evaluada_y_fallo_no_es_ausencia(self):
        vacia = evaluar_near_duplicates({
            "near_duplicates": {"estado": "ok", "modelo_id": MODELO,
                                "revision_modelo": REVISION, "candidatos": []}
        }, None, EVIDENCIA)
        self.assertEqual(vacia["estado"], "evaluada")
        self.assertEqual(vacia["valor"], 0.0)
        self.assertEqual(vacia["confianza"], 1.0)

        fallida = evaluar_near_duplicates({
            "near_duplicates": {"estado": "timeout", "modelo_id": MODELO,
                                "revision_modelo": REVISION, "candidatos": []}
        }, None, EVIDENCIA)
        self.assertEqual(fallida["estado"], "fallida")

    def test_maximo_y_detalle_acotado_no_dependen_del_orden(self):
        resultado = evaluar_near_duplicates({
            "near_duplicates": {"estado": "ok", "modelo_id": MODELO,
                "revision_modelo": REVISION, "candidatos": [
                    {"evidencia_similar_id": "123e4567-e89b-12d3-a456-42661417abcd",
                     "reporte_similar_id": "123e4567-e89b-12d3-a456-42661417abce",
                     "similitud": 0.92, "modelo_id": MODELO, "revision_modelo": REVISION},
                    {"evidencia_similar_id": "123e4567-e89b-12d3-a456-42661417abcf",
                     "reporte_similar_id": "123e4567-e89b-12d3-a456-42661417abd0",
                     "similitud": 0.95, "modelo_id": MODELO, "revision_modelo": REVISION},
                ]}
        }, None, EVIDENCIA)
        self.assertEqual(resultado["valor"], 0.95)
        self.assertEqual(resultado["detalle"]["evidencia_similar_id"],
                         "123e4567-e89b-12d3-a456-42661417abcf")
        self.assertEqual(len(resultado["detalle"]["candidatos"]), 2)
        self.assertNotIn("embedding", resultado["detalle"])


if __name__ == "__main__":
    unittest.main()
