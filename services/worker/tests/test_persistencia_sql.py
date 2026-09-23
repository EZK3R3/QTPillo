import unittest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio


class CursorFalso:
    def __init__(self):
        self.sentencias = []

    def execute(self, sql, params):
        self.sentencias.append((sql, params))

    def fetchone(self):
        return ("uuid-muestra",)


class ConexionFalsa:
    def __init__(self):
        self.cursor_falso = CursorFalso()
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return self.cursor_falso

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1


class TestRepositorioSQL(unittest.TestCase):
    def setUp(self):
        self.conexiones = []

        def connect(_url):
            conexion = ConexionFalsa()
            self.conexiones.append(conexion)
            return conexion

        self.repo = PostgresRepositorio("postgres://test", connect=connect)

    def test_cada_fase_confirma_su_transaccion_y_es_idempotente(self):
        aid = "00000000-0000-4000-8000-000000000001"
        self.repo.escribir_etapas(aid, [])
        self.repo.escribir_contexto(aid, "simulado")
        self.repo.escribir_derivadas(aid, [])
        self.repo.escribir_embeddings(aid, [])
        self.repo.escribir_senales(aid, [])
        self.repo.escribir_scores_evidencia(aid, [])
        self.repo.escribir_etapas(aid, [])

        self.assertEqual([c.commits for c in self.conexiones], [1] * 7)
        self.assertTrue(any("on conflict" in sql.lower() for c in self.conexiones for sql, _ in c.cursor_falso.sentencias))

    def test_fallo_de_fase_hace_rollback_y_no_commit(self):
        with self.assertRaises(ValueError):
            self.repo.escribir_embeddings("analisis", [{"evidencia_id": "e", "modelo_id": "m", "embedding": [1]}])
        self.assertEqual(self.conexiones[0].commits, 0)
        self.assertEqual(self.conexiones[0].rollbacks, 1)

    def test_embeddings_delega_en_rpc_ca5_autoritativa(self):
        llamadas = []
        repo = PostgresRepositorio(
            "postgres://test", connect=lambda _url: ConexionFalsa(),
            fijar_embedding_ca5=lambda *args: llamadas.append(args),
        )
        vector = [1.0] + [0.0] * 767
        repo.escribir_embeddings(
            "analisis", [{"evidencia_id": "e", "modelo_id": "m",
                          "revision_modelo": "revision", "embedding": vector}], "perfil",
        )
        assert llamadas == [("e", "m", "perfil", "revision", vector)]

    def test_confirmacion_contexto_geotemporal_invalida_bloquea_la_fase(self):
        repo = PostgresRepositorio(
            "postgres://test",
            connect=lambda _url: ConexionFalsa(),
            persistir_contexto_geotemporal_reporte=lambda *_args: None,
        )
        with self.assertRaisesRegex(ValueError, "contexto_geotemporal_reporte_confirmacion_invalida"):
            repo.escribir_contexto(
                "analisis", "real", {"pipeline_version": "contexto-geotemporal.v1"}
            )

    def test_confirmacion_contexto_geotemporal_valida_se_acepta(self):
        repo = PostgresRepositorio(
            "postgres://test",
            persistir_contexto_geotemporal_reporte=lambda *_args: {"estado": "insertado", "reporte_id": "reporte"},
        )
        self.assertEqual(
            repo.escribir_contexto(
                "analisis", "real", {"pipeline_version": "contexto-geotemporal.v1"}
            ),
            "contexto",
        )

    def test_parcial_escribe_solo_fases_por_evidencia_validas(self):
        trabajo = {"analisis_id": "analisis", "reporte_id": "reporte"}
        resultado = {
            "evidencias": [
                {"evidencia_id": "buena", "senales": [{"familia": "metadatos",
                 "clave": "exif_consistente"}], "score_bruto": 1,
                 "score": 1, "decision_umbral": "aceptar"},
                {"evidencia_id": "mala", "senales": [], "score_bruto": 2,
                 "score": 2, "decision_umbral": "aceptar"},
            ],
            "embeddings": [
                {"evidencia_id": "buena", "modelo_id": "modelo", "embedding": [0] * 768},
                {"evidencia_id": "mala", "modelo_id": "modelo", "embedding": [0] * 768},
            ],
        }

        self.repo.persistir_parcial(resultado, trabajo, object(), ["buena"])
        sql = [sql.lower() for c in self.conexiones for sql, _ in c.cursor_falso.sentencias]
        self.assertEqual(len(self.conexiones), 3)
        self.assertTrue(any("senales_antifraude" in statement for statement in sql))
        self.assertTrue(any("scores_evidencia" in statement for statement in sql))
        self.assertTrue(any("fijar_embedding_ca5" in statement for statement in sql))
        self.assertFalse(any("insert into antifraude.scores " in statement for statement in sql))
        self.assertFalse(any("contexto_reporte" in statement for statement in sql))

    def test_parcial_reaplicada_es_idempotente_por_conflicto(self):
        resultado = {"evidencias": [{"evidencia_id": "e", "senales": [],
                                     "score_bruto": 1, "score": 1,
                                     "decision_umbral": "aceptar"}], "embeddings": []}
        trabajo = {"analisis_id": "a", "reporte_id": "r"}
        self.repo.persistir_parcial(resultado, trabajo, object(), ["e"])
        self.repo.persistir_parcial(resultado, trabajo, object(), ["e"])
        self.assertEqual([c.commits for c in self.conexiones], [1] * 6)
        self.assertTrue(all("on conflict" in sql.lower() or "select 1" in sql.lower()
                            for c in self.conexiones for sql, _ in c.cursor_falso.sentencias))

    def test_senales_shadow_conservan_valor_y_confianza_y_pesos_en_cero(self):
        """La frontera SQL conserva el valor raw de shadow; score/pesos siguen nulos."""
        evidencias = [{
            "evidencia_id": "e1",
            "senales": [{
                "familia": "ia_generada", "clave": "ia_generada_prob",
                "estado_evaluacion": "shadow", "motivo_omision": None,
                "valor": 0.87, "valor_bool": None, "puntaje": None, "confianza": 0.8,
                "peso_nominal": 0.0, "peso": 0.0, "umbral_aplicado": None,
                "modelo_id": "innti-dev", "explicacion": "indicios",
                "detalle": {"estado_detector": "evaluada"},
            }],
        }]
        self.repo.escribir_senales("analisis", evidencias)
        sentencias = [s for c in self.conexiones for s in c.cursor_falso.sentencias]
        sql, params = next(s for s in sentencias if "senales_antifraude" in s[0])
        self.assertIn("insert into antifraude.senales_antifraude", sql)
        self.assertEqual(params[6], 0.87)      # valor
        self.assertIsNone(params[7])           # valor_bool
        self.assertIsNone(params[8])           # puntaje
        self.assertEqual(params[9], 0.8)       # confianza
        self.assertEqual(params[10], 0.0)      # peso_nominal
        self.assertEqual(params[11], 0.0)      # peso


    def test_insertar_muestra_dataset_persiste_y_conserva_la_anotacion(self):
        """El INSERT lleva la columna y la reincorporación nunca des-anota."""
        fila = {
            "nombre_archivo": "e.jpg", "categoria": "editada",
            "licencia": "CC-BY-4.0", "dataset_version": "ds-2026-09-v1",
            "split": "test", "sha256": "a" * 64, "ruta_storage": "a" * 64,
            "etiquetas_splicing": {"tipo": "splicing"},
        }
        self.repo.insertar_muestra_dataset(fila)
        sentencias = [s for c in self.conexiones for s in c.cursor_falso.sentencias]
        sql, params = next(
            s for s in sentencias if "insert into public.dataset_muestras" in s[0]
        )
        self.assertIn("etiquetas_splicing", sql)
        self.assertIn("coalesce(excluded.etiquetas_splicing", sql)
        self.assertNotIn("do nothing", sql.lower())
        self.assertIn('"tipo":"splicing"', params[-1])

    def test_insertar_muestra_dataset_sin_anotacion_manda_null(self):
        fila = {
            "nombre_archivo": "a.jpg", "categoria": "autentica",
            "licencia": "CC-BY-4.0", "dataset_version": "ds-2026-09-v1",
            "split": "test", "sha256": "b" * 64, "ruta_storage": "b" * 64,
        }
        self.repo.insertar_muestra_dataset(fila)
        sentencias = [s for c in self.conexiones for s in c.cursor_falso.sentencias]
        _, params = next(
            s for s in sentencias if "insert into public.dataset_muestras" in s[0]
        )
        self.assertIsNone(params[-1])


if __name__ == "__main__":
    unittest.main()
