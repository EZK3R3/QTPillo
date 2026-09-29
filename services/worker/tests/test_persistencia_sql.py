import json
import unittest

from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio
from qtpillo_worker.errores import ErrorClasificado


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


class ErrorFaseFalsa(Exception):
    """Excepción de fase con SQLSTATE, sin psycopg real."""

    def __init__(self, mensaje="fallo simulado", *, sqlstate="42703"):
        super().__init__(mensaje)
        self.sqlstate = sqlstate


class CursorQueFalla(CursorFalso):
    def __init__(self, error):
        super().__init__()
        self.error = error

    def execute(self, sql, params):
        raise self.error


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
        # Señales + scores por evidencia comparten fase (D3): seis fases, no siete.
        self.repo.escribir_senales_y_scores_evidencia(aid, [])
        self.repo.escribir_etapas(aid, [])

        self.assertEqual([c.commits for c in self.conexiones], [1] * 6)
        self.assertTrue(all(c.rollbacks == 0 for c in self.conexiones))

    def test_fallo_de_fase_hace_rollback_y_no_commit(self):
        with self.assertRaises(ValueError):
            self.repo.escribir_embeddings("analisis", [{"evidencia_id": "e", "modelo_id": "m", "embedding": [1]}])
        self.assertEqual(self.conexiones[0].commits, 0)
        self.assertEqual(self.conexiones[0].rollbacks, 1)

    def _repo_con_cursor_que_falla(self, error):
        conexiones = []

        def connect(_url):
            conexion = ConexionFalsa()
            conexion.cursor_falso = CursorQueFalla(error)
            conexiones.append(conexion)
            return conexion

        return PostgresRepositorio("postgres://test", connect=connect), conexiones

    def test_fase_fallida_loguea_clase_y_sqlstate(self):
        repo, conexiones = self._repo_con_cursor_que_falla(ErrorFaseFalsa())
        with self.assertLogs("qtpillo_worker.adaptadores.persistencia.postgres", level="WARNING") as captura:
            with self.assertRaises(ErrorClasificado):
                repo.escribir_etapas("analisis", [])
        self.assertEqual(len(captura.records), 1)
        linea = captura.output[0]
        self.assertIn("persistencia_fase_fallida", linea)
        self.assertIn("fase=analisis_etapas", linea)
        self.assertIn("clase=ErrorFaseFalsa", linea)
        self.assertIn("sqlstate=42703", linea)
        self.assertEqual(conexiones[0].rollbacks, 1)
        self.assertEqual(conexiones[0].commits, 0)

    def test_fase_fallida_no_loguea_el_mensaje_crudo(self):
        señuelo = "SEÑUELO-/Users/x/vector-sk-abc"
        repo, _ = self._repo_con_cursor_que_falla(ErrorFaseFalsa(señuelo))
        with self.assertLogs("qtpillo_worker.adaptadores.persistencia.postgres", level="WARNING") as captura:
            with self.assertRaises(ErrorClasificado):
                repo.escribir_etapas("analisis", [])
        registrado = "\n".join(captura.output)
        self.assertNotIn(señuelo, registrado)
        self.assertNotIn("/Users/x", registrado)
        self.assertNotIn("sk-abc", registrado)

    def test_value_error_se_sigue_propagando_sin_traducir(self):
        with self.assertLogs("qtpillo_worker.adaptadores.persistencia.postgres", level="WARNING") as captura:
            with self.assertRaises(ValueError) as capturado:
                self.repo.escribir_embeddings(
                    "analisis", [{"evidencia_id": "e", "modelo_id": "m", "embedding": [1]}]
                )
        self.assertNotIsInstance(capturado.exception, ErrorClasificado)
        self.assertTrue(any("persistencia_fase_fallida" in linea for linea in captura.output))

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
        # Señales + `scores_evidencia` van en una sola transacción vía RPC (D3); embeddings aparte.
        self.assertEqual(len(self.conexiones), 2)
        self.assertTrue(any("reconciliar_senales_score" in statement for statement in sql))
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
        # Dos persistencia × dos fases cada una (señales+scores juntas, embeddings).
        self.assertEqual([c.commits for c in self.conexiones], [1] * 4)
        self.assertTrue(all(
            "reconciliar_senales_score" in sql.lower()
            or "fijar_embedding_ca5" in sql.lower()
            or "select 1" in sql.lower()
            for c in self.conexiones for sql, _ in c.cursor_falso.sentencias
        ))

    def test_senales_shadow_conservan_valor_y_confianza_y_pesos_en_cero(self):
        """El payload de la RPC omite valor/valor_bool de shadow; confianza y pesos 0.

        El contrato de la base (`senales_antifraude_coherente`) prohíbe valor en
        señales no evaluadas, incluida shadow; el indicador crudo viaja en
        `detalle`. La frontera debe cumplir ese contrato para no romper el cierre.
        """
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
            "score_bruto": 0, "score": 0, "decision_umbral": "descartar",
            "senales_evaluadas": 0,
        }]
        self.repo.escribir_senales_y_scores_evidencia("analisis", evidencias)
        _, params = next(
            (s, p) for c in self.conexiones for s, p in c.cursor_falso.sentencias
            if "reconciliar_senales_score" in s
        )
        senal, = json.loads(params[2])
        self.assertIsNone(senal["valor"])        # valor (shadow: la base lo prohíbe)
        self.assertIsNone(senal["valor_bool"])
        self.assertIsNone(senal["puntaje"])
        self.assertEqual(senal["confianza"], 0.8)
        self.assertEqual(senal["peso_nominal"], 0.0)
        self.assertEqual(senal["peso"], 0.0)
        self.assertEqual(senal["detalle"], {"estado_detector": "evaluada"})

    def test_senales_y_scores_se_reconcilian_en_una_sola_transaccion(self):
        """D3: señales + scores del mismo payload comparten fase; una RPC por par (D1/D2)."""
        evidencias = [{
            "evidencia_id": "e1",
            "senales": [
                {"familia": "metadatos", "clave": "exif_consistente", "valor_bool": True,
                 "puntaje": 20, "peso_nominal": 0.5, "peso": 0.5},
                {"familia": "hash_cliente", "clave": "hash_coincide", "valor_bool": True,
                 "puntaje": 80, "peso_nominal": 0.5, "peso": 0.5},
            ],
            "score_bruto": 50, "score": 50, "decision_umbral": "revisar",
            "senales_evaluadas": 2,
        }]

        self.repo.escribir_senales_y_scores_evidencia("analisis", evidencias)

        self.assertEqual(len(self.conexiones), 1)
        conexion = self.conexiones[0]
        self.assertEqual(conexion.commits, 1)
        llamadas = [(s, p) for s, p in conexion.cursor_falso.sentencias
                    if "reconciliar_senales_score" in s]
        self.assertEqual(len(llamadas), 1)
        _, params = llamadas[0]
        self.assertEqual(params[0], "analisis")
        self.assertEqual(params[1], "e1")
        self.assertEqual([s["clave"] for s in json.loads(params[2])],
                         ["exif_consistente", "hash_coincide"])
        self.assertEqual(json.loads(params[3])["senales_evaluadas"], 2)

    def test_reconciliacion_envia_solo_las_claves_del_intento(self):
        evidencias = [{
            "evidencia_id": "e1",
            "senales": [{"familia": "metadatos", "clave": "exif_consistente",
                         "valor_bool": True, "puntaje": 1, "peso": 1.0}],
            "score_bruto": 1, "score": 1, "decision_umbral": "descartar",
            "senales_evaluadas": 1,
        }]

        self.repo.escribir_senales_y_scores_evidencia("analisis", evidencias)

        _, params = next(
            (s, p) for c in self.conexiones for s, p in c.cursor_falso.sentencias
            if "reconciliar_senales_score" in s
        )
        self.assertEqual(params[0], "analisis")
        self.assertEqual(params[1], "e1")
        # El par viaja con la clave del intento actual; la RPC borra las ausentes.
        self.assertEqual([s["clave"] for s in json.loads(params[2])], ["exif_consistente"])

    def test_reintento_divergente_reenvia_el_conteo_del_intento(self):
        """Regresión: intento 1 con N señales, intento 2 con N-1 no queda first-write-wins.

        Antes el segundo intento conservaba las señales del primero
        (`on conflict do nothing`) y el BEFORE INSERT de
        `scores_evidencia_coherente` comparaba el conteo recalculado contra ese
        estado congelado. El adaptador reenvía el set completo del intento actual y
        la RPC reconcilia el conteo persistido (verificado contra Postgres real).
        """
        intento_1 = [{
            "evidencia_id": "e1",
            "senales": [self._senal("exif_consistente", "metadatos"),
                        self._senal("hash_coincide", "hash_cliente")],
            "score_bruto": 50, "score": 50, "decision_umbral": "revisar",
            "senales_evaluadas": 2,
        }]
        intento_2 = [{
            "evidencia_id": "e1",
            "senales": [self._senal("exif_consistente", "metadatos")],
            "score_bruto": 10, "score": 10, "decision_umbral": "descartar",
            "senales_evaluadas": 1,
        }]

        self.repo.escribir_senales_y_scores_evidencia("analisis", intento_1)
        self.repo.escribir_senales_y_scores_evidencia("analisis", intento_2)

        segunda = self.conexiones[1]
        _, params = next(
            (s, p) for s, p in segunda.cursor_falso.sentencias
            if "reconciliar_senales_score" in s
        )
        self.assertEqual([s["clave"] for s in json.loads(params[2])], ["exif_consistente"])
        self.assertEqual(json.loads(params[3])["senales_evaluadas"], 1)

    @staticmethod
    def _senal(clave: str, familia: str) -> dict:
        return {"familia": familia, "clave": clave, "valor_bool": True,
                "puntaje": 50, "peso_nominal": 0.5, "peso": 0.5}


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


class CursorContexto(CursorFalso):
    """Cursor que responde la sonda de existencia del contexto del reporte."""

    def __init__(self, *, contexto_persistido: bool):
        super().__init__()
        self.contexto_persistido = contexto_persistido

    def fetchone(self):
        # En `persistir_resultado` la única lectura con `fetchone` es la sonda
        # de existencia; las demás fases solo escriben.
        return (1,) if self.contexto_persistido else None


class RpcContextoEspia:
    """RPC de contexto que rechaza por frescura y registra su invocación."""

    def __init__(self):
        self.llamadas = []

    def __call__(self, analisis_id, payload):
        self.llamadas.append((analisis_id, payload))
        raise RuntimeError("contexto_calculado_fuera_de_presupuesto")


def _repo_contexto(contexto_persistido, rpc):
    conexiones = []

    def connect(_url):
        conexion = ConexionFalsa()
        conexion.cursor_falso = CursorContexto(contexto_persistido=contexto_persistido)
        conexiones.append(conexion)
        return conexion

    return PostgresRepositorio(
        "postgres://test", connect=connect,
        persistir_contexto_geotemporal_reporte=rpc,
    ), conexiones


class TestRePersistenciaContexto(unittest.TestCase):
    def _contexto(self):
        from qtpillo_worker.contexto import construir_contexto_geotemporal_reporte

        return construir_contexto_geotemporal_reporte({})

    def _resultado_perfil_trabajo(self):
        from test_frontera_pixelguard import perfil, resultado_valido, trabajo_base

        p = perfil()
        return resultado_valido(p), p, trabajo_base()

    def test_contexto_ya_persistido_no_invoca_rpc_ni_falla(self):
        """Reproduce el fallo live: la precondición ya persistió el contexto.

        El RPC rechaza por frescura (`contexto_calculado_fuera_de_presupuesto`);
        con la fila ya presente el re-persist tardío no debe invocarlo.
        """
        resultado, p, trabajo = self._resultado_perfil_trabajo()
        rpc = RpcContextoEspia()
        repo, conexiones = _repo_contexto(True, rpc)

        fila = repo.persistir_resultado(resultado, trabajo, p, self._contexto())

        self.assertEqual(fila["estado"], "completado")
        self.assertEqual(rpc.llamadas, [])
        sql = [s.lower() for c in conexiones for s, _ in c.cursor_falso.sentencias]
        self.assertTrue(any("from public.contexto_reporte" in s for s in sql))
        self.assertFalse(any("persistir_contexto_geotemporal_reporte" in s for s in sql))

    def test_contexto_ausente_invoca_rpc_y_persiste(self):
        """Sin fila previa el re-persist tardío sigue siendo la red de seguridad."""
        resultado, p, trabajo = self._resultado_perfil_trabajo()
        llamadas = []

        def rpc(analisis_id, payload):
            llamadas.append((analisis_id, payload))
            return {"estado": "insertado", "reporte_id": trabajo["reporte_id"]}

        repo, _ = _repo_contexto(False, rpc)

        fila = repo.persistir_resultado(resultado, trabajo, p, self._contexto())

        self.assertEqual(fila["estado"], "completado")
        self.assertEqual(len(llamadas), 1)
        self.assertEqual(llamadas[0][0], trabajo["analisis_id"])


if __name__ == "__main__":
    unittest.main()
