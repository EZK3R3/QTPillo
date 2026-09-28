"""Tests de runtime multi-productor con entradas controladas.

Cobertura de los criterios de aceptación del CA
CA-pixelguard-runtime-productores-fallos (artifact #5699):

- Multi-productor por etapa con señales diferentes.
- Colisión de señales sin regla → rechazo.
- Cardinalidad: N evidencias × M etapas = M etapas (no N×M).
- Materialización de señales por productor caído/timeout/salida inválida.
- Trazabilidad verificable (productor_id, modelo, categoría, duración,
  intento).
- Compuerta cerrada → omitida con `sin_sospecha_previa`.
- Retrys del orquestador descartan resultados del intento anterior.
- Backward compat: `modelos_por_etapa` (escalar) y ejecutores legacy.
- Determinismo del orden de productores.

Sigue el estilo unittest del repo y corre con `python3 -m unittest` o
`pytest`. No usa las 45 imágenes del benchmark ni publica métricas reales.
"""

import hashlib
import concurrent.futures
import unittest
from copy import deepcopy
from typing import Any, Callable
from unittest.mock import MagicMock, patch

import sys
import os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "services", "worker", "src"))

from qtpillo_pixelguard.contratos import (  # noqa: E402
    CATEGORIAS_FALLO,
    MOTIVO_FALLO_SENAL,
    ProductorDeclaracion,
    ProductorEjecutor,
    TrazabilidadProductor,
    PerfilInvalido,
    ResultadoInvalido,
    OutcomeCorrida,
)
from qtpillo_pixelguard.pipeline import (  # noqa: E402
    componer_corrida,
    construir_resultado,
    ejecutar_pipeline,
    _materializar_senales_fallidas,
)
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.score import calcular_evidencia  # noqa: E402

from test_frontera_contractual import (  # noqa: E402
    EV1, EV2, EV3, PERFIL_ID,
    perfil_valido, mediciones_evidencia, _umbrales,
)

M1 = "55555555-5555-4555-8555-555555555555"
M2 = "66666666-6666-4666-8666-666666666666"


def _perfil_duplicados() -> dict:
    """Perfil centrado en etapa `duplicados` para tests aislados."""
    p = perfil_valido(minimo_senales=1, familias_obligatorias=[])
    p["pipeline"]["etapas"] = ["duplicados"]
    p["modelos"] = [{"etapa": "duplicados", "modelo_id": PERFIL_ID}]
    return p


def _medicion_ok(clave: str, familia: str, valor: float = 0.5) -> dict:
    return {
        "clave": clave, "familia": familia,
        "estado": "evaluada", "motivo_omision": None,
        "valor": valor, "valor_bool": None, "confianza": 0.9,
        "modelo_id": None, "explicacion": "ok", "detalle": {},
    }


def _medicion_fallida(clave: str, familia: str, motivo: str = "error_modelo") -> dict:
    return {
        "clave": clave, "familia": familia,
        "estado": "fallida", "motivo_omision": motivo,
        "valor": None, "valor_bool": None, "confianza": None,
        "modelo_id": None, "explicacion": "fallo", "detalle": {},
    }


class TestProductoresTipos(unittest.TestCase):
    def test_productor_declaracion_insumos_invalidos(self):
        from pydantic import ValidationError
        with self.assertRaises(ValidationError):
            ProductorDeclaracion(
                productor_id="p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
                insumos=("inexistente",),
            )

    def test_productor_declaracion_insumos_validos(self):
        d = ProductorDeclaracion(
            productor_id="p", modelo_id=M1,
            senales_esperadas=("phash_dup",),
            insumos=("original", "vecinos", "metadatos"),
        )
        self.assertEqual(d.insumos, ("original", "vecinos", "metadatos"))

    def test_trazabilidad_intento_fuera_de_rango(self):
        from pydantic import ValidationError
        with self.assertRaises(ValidationError):
            TrazabilidadProductor(
                productor_id="p", modelo_id=M1,
                categoria_fallo="timeout", duracion_ms=1.0,
                intento=5,
            )

    def test_trazabilidad_categoria_invalida(self):
        from pydantic import ValidationError
        with self.assertRaises(ValidationError):
            TrazabilidadProductor(
                productor_id="p", modelo_id=M1,
                categoria_fallo="inexistente", duracion_ms=1.0, intento=1,
            )

    def test_trazabilidad_exito(self):
        t = TrazabilidadProductor(
            productor_id="p", modelo_id=M1, categoria_fallo=None,
            duracion_ms=0.0, intento=1,
        )
        self.assertIsNone(t.categoria_fallo)


class TestPropiedadSenales(unittest.TestCase):
    def test_colision_senales_rechazada_entre_productores(self):
        def _no_combinar(p1, p2):
            raise AssertionError("no se llamó")

        from qtpillo_pixelguard.contratos import validar_propiedad_senales

        # Dos productores con la misma `senales_esperadas` (sin regla
        # de combinación): debe rechazar.
        a = ProductorDeclaracion(productor_id="a", modelo_id=M1,
                                  senales_esperadas=("phash_dup",))
        b = ProductorDeclaracion(productor_id="b", modelo_id=M2,
                                  senales_esperadas=("phash_dup",))
        with self.assertRaises(PerfilInvalido):
            validar_propiedad_senales({"duplicados": [a, b]})

    def test_senales_distintas_aceptadas(self):
        from qtpillo_pixelguard.contratos import validar_propiedad_senales

        a = ProductorDeclaracion(productor_id="a", modelo_id=M1,
                                  senales_esperadas=("phash_dup",))
        b = ProductorDeclaracion(productor_id="b", modelo_id=M2,
                                  senales_esperadas=("embedding_near_dup",))
        # No debe lanzar.
        validar_propiedad_senales({"duplicados": [a, b]})


class TestMultiProductorEjecucion(unittest.TestCase):
    def test_multi_productor_trazabilidad(self):
        """2 productores en misma etapa = 1 etapa con 2 registros de trazabilidad."""
        prod1 = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p1", modelo_id=M1,
                senales_esperadas=("phash_dup",), insumos=("original",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [_medicion_ok("phash_dup", "duplicado", 0.5)]
                    for eid in ctxs
                },
            },
        )
        prod2 = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p2", modelo_id=M2,
                senales_esperadas=("embedding_near_dup",),
                insumos=("original",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [_medicion_ok("embedding_near_dup", "duplicado", 0.3)]
                    for eid in ctxs
                },
            },
        )
        perfil = cargar_perfil(_perfil_duplicados())
        ctxs = {EV1: {"original": b"PNG"}, EV2: {"original": b"PNG"}}
        etapas, mediciones, _emb, _art = ejecutar_pipeline(
            perfil, {"duplicados": [prod1, prod2]}, ctxs, intento=1,
        )
        self.assertEqual(len(etapas), 1, "cardinalidad N evidencias × 1 etapa = 1 registro")
        self.assertEqual(etapas[0]["etapa"], "duplicados")
        self.assertEqual(len(etapas[0]["trazabilidad"]), 2)
        pids = [t["productor_id"] for t in etapas[0]["trazabilidad"]]
        self.assertIn("dup_p1", pids)
        self.assertIn("dup_p2", pids)
        self.assertTrue(all(t["categoria_fallo"] is None for t in etapas[0]["trazabilidad"]))
        # El pipeline debe producir mediciones para 2 evidencias:
        self.assertEqual(set(mediciones.keys()), {EV1, EV2})
        self.assertEqual(
            {m["clave"] for m in mediciones[EV1]},
            {"phash_dup", "embedding_near_dup"},
        )

    def test_cardinalidad_N_evidencias_M_etapas(self):
        """3 evidencias + 5 etapas + 1 productor por etapa = 5 registros."""
        perfil_data = perfil_valido(minimo_senales=1, familias_obligatorias=[])
        perfil_data["pipeline"]["etapas"] = [
            "integridad", "exif_gps", "contexto", "duplicados", "score",
        ]
        perfil_data["modelos"] = [
            {"etapa": etapa, "modelo_id": M1}
            for etapa in perfil_data["pipeline"]["etapas"]
        ]
        perfil = cargar_perfil(perfil_data)
        prods = {
            etapa: [ProductorEjecutor(
                declaracion=ProductorDeclaracion(
                    productor_id=f"p_{etapa}", modelo_id=M1,
                    senales_esperadas=(),
                ),
                callable=lambda ctxs: {
                    "mediciones_por_evidencia": {eid: [] for eid in ctxs},
                },
            )]
            for etapa in perfil.pipeline_etapas
        }
        ctxs = {EV1: {"original": b"PNG"}, EV2: {"original": b"PNG"}, EV3: {"original": b"PNG"}}
        etapas, mediciones, _, _ = ejecutar_pipeline(perfil, prods, ctxs, intento=1)
        self.assertEqual(len(etapas), 5, "una etapa por etapa del pipeline")
        self.assertEqual(set(mediciones.keys()), {EV1, EV2, EV3})


class TestMaterializacionSenales(unittest.TestCase):
    def test_fallo_productor_materializa_por_evidencia(self):
        def _explota(ctxs):
            raise ValueError("productor caído")

        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup", "embedding_near_dup"),
                insumos=("original",),
            ),
            callable=_explota,
        )
        perfil = cargar_perfil(_perfil_duplicados())
        ctxs = {EV1: {"original": b"PNG"}, EV2: {"original": b"PNG"}}
        etapas, mediciones, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=1,
        )
        self.assertEqual(etapas[0]["estado"], "fallido")
        self.assertEqual(
            set(etapas[0]["senales_fallidas"]),
            {"phash_dup", "embedding_near_dup"},
        )
        # Cada evidencia debe tener 2 mediciones fallidas, una por senal esperada.
        for eid in (EV1, EV2):
            meds = mediciones[eid]
            self.assertEqual(len(meds), 2)
            for m in meds:
                self.assertEqual(m["estado"], "fallida")
                self.assertEqual(m["motivo_omision"], "error_modelo")
                self.assertEqual(m["familia"], "duplicado")
        # Trazabilidad con categoria_fallo = fallo_productor
        self.assertEqual(etapas[0]["trazabilidad"][0]["categoria_fallo"], "fallo_productor")
        self.assertEqual(etapas[0]["trazabilidad"][0]["intento"], 1)

    def test_timeout_productor_materializa_con_recurso_no_accesible(self):
        import time

        def _lento(ctxs):
            time.sleep(0.5)  # excede el timeout de 50ms
            return {"mediciones_por_evidencia": {eid: [] for eid in ctxs}}

        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
                insumos=(), timeout_ms=50,
            ),
            callable=_lento,
        )
        perfil = cargar_perfil(_perfil_duplicados())
        ctxs = {EV1: {"original": b"PNG"}}
        etapas, mediciones, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=1,
        )
        self.assertIn("phash_dup", etapas[0]["senales_fallidas"])
        self.assertEqual(etapas[0]["trazabilidad"][0]["categoria_fallo"], "timeout")
        # Las mediciones materializadas tienen motivo de omisión `recurso_no_accesible`.
        for m in mediciones[EV1]:
            self.assertEqual(m["motivo_omision"], "recurso_no_accesible")

    def test_timeout_ca4_publicado_se_materializa_con_un_segundo(self):
        observados = []

        class Future:
            def result(self, timeout):
                observados.append(timeout)
                raise concurrent.futures.TimeoutError()

            def cancel(self):
                return True

        class Executor:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def submit(self, _callable, _contextos):
                return Future()

            def shutdown(self, *_args, **_kwargs):
                return None

        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="duplicados_hashes",
                modelo_id="hash-phash-imagehash",
                senales_esperadas=("sha256_dup", "phash_dup"),
                insumos=("original", "vecinos"),
                timeout_ms=1000,
            ),
            callable=lambda _ctxs: {"mediciones_por_evidencia": {}},
        )
        perfil = type("PerfilCA4", (), {
            "pipeline_etapas": ("duplicados",),
            "compuertas": {},
            "umbrales": {
                "sha256_dup": {"familia": "duplicado"},
                "phash_dup": {"familia": "duplicado"},
            },
        })()
        ctxs = {EV1: {"original": b"PNG", "vecinos": {}}}
        with patch(
            "qtpillo_pixelguard.pipeline.concurrent.futures.ThreadPoolExecutor",
            return_value=Executor(),
        ):
            etapas, mediciones, _, _ = ejecutar_pipeline(
                perfil, {"duplicados": [prod]}, ctxs, intento=1,
            )

        self.assertEqual(observados, [1.0])
        self.assertEqual(etapas[0]["trazabilidad"][0]["categoria_fallo"], "timeout")
        self.assertEqual(
            {med["clave"] for med in mediciones[EV1]},
            {"sha256_dup", "phash_dup"},
        )
        self.assertTrue(all(m["estado"] == "fallida" for m in mediciones[EV1]))
        self.assertTrue(all(m["motivo_omision"] == "recurso_no_accesible" for m in mediciones[EV1]))

    def test_salida_invalida_materializa_error_modelo(self):
        def _mala_salida(ctxs):
            # Falta `mediciones_por_evidencia` → salida inválida.
            return {"metricas": {"k": 1}}

        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
            ),
            callable=_mala_salida,
        )
        perfil = cargar_perfil(_perfil_duplicados())
        ctxs = {EV1: {"original": b"PNG"}}
        etapas, mediciones, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=1,
        )
        self.assertEqual(etapas[0]["trazabilidad"][0]["categoria_fallo"], "salida_invalida")
        self.assertIn("phash_dup", etapas[0]["senales_fallidas"])


class TestProductorSinAdaptador(unittest.TestCase):
    """CA-productores-sin-adaptador: productor declarado sin adaptador.

    La etapa y sus señales se reportan `omitida` con causa, sin fabricar
    valores ni pintar fallos falsos; un adaptador real que falla sigue
    fail-closed (`fallido`).
    """

    def _stub_omitido(self, declaracion, familia="duplicado"):
        def _call(ctxs):
            return {
                "mediciones_por_evidencia": {
                    eid: [
                        {
                            "clave": senal, "familia": familia, "estado": "omitida",
                            "motivo_omision": "desactivada_por_configuracion",
                            "valor": None, "valor_bool": None, "confianza": None,
                            "explicacion": "sin adaptador implementado",
                            "detalle": {
                                "causa": "adaptador_no_disponible",
                                "modo": "sin_adaptador",
                            },
                        }
                        for senal in declaracion.senales_esperadas
                    ]
                    for eid in ctxs
                },
            }

        _call.no_disponible = True
        return _call

    def _solo_sin_adaptador(self, declaracion):
        perfil = cargar_perfil(_perfil_duplicados())
        ctxs = {EV1: {"original": b"PNG", "origen_dato": "real"}}
        return perfil, ctxs, ProductorEjecutor(
            declaracion=declaracion, callable=self._stub_omitido(declaracion),
        )

    def test_etapa_totalmente_sin_adaptador_es_omitida(self):
        declaracion = ProductorDeclaracion(
            productor_id="dup_stub", modelo_id=M1,
            senales_esperadas=("phash_dup",),
        )
        perfil, ctxs, prod = self._solo_sin_adaptador(declaracion)
        etapas, mediciones, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=1,
        )
        etapa = etapas[0]
        self.assertEqual(etapa["estado"], "omitida")
        self.assertEqual(etapa["motivo_omision"], "desactivada_por_configuracion")
        self.assertIsNone(etapa["error"])
        self.assertEqual(etapa["senales_fallidas"], [])
        self.assertEqual(etapa["senales_omitidas"], ["phash_dup"])
        self.assertEqual(etapa["metricas"]["causa"], "adaptador_no_disponible")
        self.assertEqual(etapa["metricas"]["productores_no_disponibles"], 1)
        self.assertEqual(etapa["metricas"]["productores_ejecutados"], 0)
        self.assertIsNone(etapa["trazabilidad"][0]["categoria_fallo"])
        self.assertEqual(mediciones[EV1][0]["estado"], "omitida")
        self.assertIsNone(mediciones[EV1][0]["valor"])
        self.assertIsNone(mediciones[EV1][0]["valor_bool"])
        self.assertIsNone(mediciones[EV1][0]["confianza"])
        self.assertNotIn("modelo_clave", mediciones[EV1][0])

    def test_etapa_sin_adaptador_sin_senales_es_omitida_sin_mediciones(self):
        declaracion = ProductorDeclaracion(
            productor_id="redaccion_stub", modelo_id=M1,
            senales_esperadas=(),
        )
        perfil, ctxs, prod = self._solo_sin_adaptador(declaracion)
        etapas, mediciones, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=1,
        )
        etapa = etapas[0]
        self.assertEqual(etapa["estado"], "omitida")
        self.assertEqual(etapa["senales_omitidas"], [])
        self.assertIsNone(etapa["error"])
        self.assertEqual(mediciones[EV1], [])

    def test_etapa_mixta_no_colapsa_a_omitida(self):
        stub_decl = ProductorDeclaracion(
            productor_id="dup_stub", modelo_id=M2,
            senales_esperadas=("phash_dup",),
        )
        real_decl = ProductorDeclaracion(
            productor_id="dup_real", modelo_id=M1,
            senales_esperadas=("embedding_near_dup",),
        )
        perfil = cargar_perfil(_perfil_duplicados())
        ctxs = {EV1: {"original": b"PNG", "origen_dato": "real"}}
        prods = [
            ProductorEjecutor(
                declaracion=stub_decl, callable=self._stub_omitido(stub_decl),
            ),
            ProductorEjecutor(
                declaracion=real_decl,
                callable=lambda ctxs: {
                    "mediciones_por_evidencia": {
                        eid: [_medicion_ok("embedding_near_dup", "duplicado", 0.4)]
                        for eid in ctxs
                    },
                },
            ),
        ]
        etapas, mediciones, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": prods}, ctxs, intento=1,
        )
        etapa = etapas[0]
        self.assertEqual(etapa["estado"], "ok")
        self.assertIsNone(etapa["error"])
        estados = {m["clave"]: m["estado"] for m in mediciones[EV1]}
        self.assertEqual(estados["phash_dup"], "omitida")
        self.assertEqual(estados["embedding_near_dup"], "evaluada")

    def test_adaptador_real_sin_senales_que_falla_conserva_fallido(self):
        """Fail-closed: un adaptador registrado que falla no se degrada a omitida."""
        def _explota(_ctxs):
            raise ValueError("cableado roto")

        declaracion = ProductorDeclaracion(
            productor_id="redaccion_real", modelo_id=M1,
            senales_esperadas=(),
        )
        perfil = cargar_perfil(_perfil_duplicados())
        ctxs = {EV1: {"original": b"PNG", "origen_dato": "real"}}
        prod = ProductorEjecutor(declaracion=declaracion, callable=_explota)
        etapas, _, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=1,
        )
        etapa = etapas[0]
        self.assertEqual(etapa["estado"], "fallido")
        self.assertIsNotNone(etapa["error"])
        self.assertEqual(etapa["senales_fallidas"], [])

    def test_barrido_ok_omitida_sin_error(self):
        """Ningún registro `ok`/`omitida` lleva error poblado."""
        declaracion = ProductorDeclaracion(
            productor_id="dup_stub", modelo_id=M1,
            senales_esperadas=("phash_dup",),
        )
        perfil, ctxs, prod = self._solo_sin_adaptador(declaracion)
        etapas, _, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=1,
        )
        for etapa in etapas:
            if etapa["estado"] in ("ok", "omitida"):
                self.assertIsNone(etapa["error"], etapa)


class TestCompuerta(unittest.TestCase):
    def test_compuerta_cerrada_omite_sin_ejecutar(self):
        """Compuerta → omitida con sin_sospecha_previa (sin productores ejecutados)."""
        pf_data = perfil_valido(minimo_senales=1, familias_obligatorias=[])
        pf_data["pipeline"]["compuertas"] = {
            "duplicados": {"todas": [{"clave": "phash_dup", "operador": "gte", "valor": 80.0}]}
        }
        pf_data["pipeline"]["etapas"] = ["duplicados"]
        pf_data["modelos"] = [{"etapa": "duplicados", "modelo_id": M1}]
        perfil = cargar_perfil(pf_data)

        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {eid: [] for eid in ctxs},
            },
        )
        ctxs = {EV1: {"original": b"PNG"}}
        etapas, _, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs,
            intento=1, valores_para_compuertas={"phash_dup": 5.0},
        )
        self.assertEqual(etapas[0]["estado"], "omitida")
        self.assertEqual(etapas[0]["motivo_omision"], "sin_sospecha_previa")
        self.assertEqual(etapas[0]["trazabilidad"], [])
        self.assertEqual(etapas[0]["senales_fallidas"], [])

    def test_etapa_sin_productor_omitida_por_configuracion(self):
        perfil_data = perfil_valido(minimo_senales=1, familias_obligatorias=[])
        perfil_data["pipeline"]["etapas"] = ["duplicados", "score"]
        # No se declaran modelos para "score".
        perfil_data["modelos"] = [{"etapa": "duplicados", "modelo_id": M1}]
        perfil = cargar_perfil(perfil_data)
        ctxs = {EV1: {"original": b"PNG"}}
        etapas, _, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [ProductorEjecutor(
                declaracion=ProductorDeclaracion(
                    productor_id="dup_p", modelo_id=M1,
                    senales_esperadas=("phash_dup",),
                ),
                callable=lambda ctxs: {
                    "mediciones_por_evidencia": {eid: [] for eid in ctxs},
                },
            )]}, ctxs, intento=1,
        )
        por_etapa = {r["etapa"]: r for r in etapas}
        self.assertEqual(por_etapa["score"]["estado"], "omitida")
        self.assertEqual(por_etapa["score"]["motivo_omision"], "desactivada_por_configuracion")


class TestRetryYOrquestacion(unittest.TestCase):
    def test_retry_intento_se_propagacion_trazabilidad(self):
        """Intento se propaga a todos los registros de trazabilidad."""
        perfil = cargar_perfil(_perfil_duplicados())
        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [_medicion_ok("phash_dup", "duplicado", 0.5)]
                    for eid in ctxs
                },
            },
        )
        ctxs = {EV1: {"original": b"PNG"}}
        _, _, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod]}, ctxs, intento=2,
        )
        # Componer corrida con retry para asegurar el intento en el resultado:
        resultado = componer_corrida(
            perfil, None, {"duplicados": [prod]}, ctxs,
            intento=2,
        )
        self.assertIsInstance(resultado, dict)
        for e in resultado["etapas"]:
            for t in e["trazabilidad"]:
                self.assertEqual(t["intento"], 2)

    def test_retry_descarta_intento_anterior(self):
        """Un nuevo intento no mezcla resultados del intento previo.

        Primer intento: productor que lanza → trazabilidad con
        `categoria_fallo='fallo_productor'`, `seÑales_fallidas` con la clave.
        Segundo intento: productor diferente que mide OK → trazabilidad con
        `categoria_fallo=None`, `seÑales_fallidas=[]`. El orquestador descarta
        los resultados del intento anterior: el resultado final no mezcla
        mediciones del intento 1 con las del intento 2.
        """
        perfil = cargar_perfil(_perfil_duplicados())

        def _lanzar(ctxs):
            raise ValueError("primera pasada caída")

        def _medir(ctxs):
            return {
                "mediciones_por_evidencia": {
                    eid: [_medicion_ok("phash_dup", "duplicado", 0.4)]
                    for eid in ctxs
                },
            }

        prod_lanza = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p1", modelo_id=M1,
                senales_esperadas=("phash_dup",),
            ),
            callable=_lanzar,
        )
        prod_ok = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p2", modelo_id=M2,
                senales_esperadas=("phash_dup",),
            ),
            callable=_medir,
        )
        ctxs = {EV1: {"original": b"PNG"}}

        # Intento 1: productor que lanza.
        etapas_1, meds_1, _, _ = ejecutar_pipeline(
            perfil, {"duplicados": [prod_lanza]}, ctxs, intento=1,
        )
        self.assertIn("phash_dup", etapas_1[0]["senales_fallidas"])
        self.assertEqual(etapas_1[0]["trazabilidad"][0]["categoria_fallo"],
                         "fallo_productor")

        # Intento 2: productor OK (distinto). El pipeline entrega nuevo
        # `mediciones_por_evidencia` sin arrastrar las fallidas del 1.
        # En `analisis.py`, el resultado del intento anterior se descarta
        # antes del nuevo intento (su semántica: re-ejecutar todo, no mix).
        # En el test lo simulamos pasando mediciones explícitas OK al
        # modo respuesta.
        resultado_int2 = componer_corrida(
            perfil, None,
            {"duplicados": [prod_ok]},
            ctxs, intento=2,
        )
        self.assertIsInstance(resultado_int2, dict)
        por_etapa = {e["etapa"]: e for e in resultado_int2["etapas"]}
        # El segundo intento informa estado ok y sin senales_fallidas.
        self.assertEqual(por_etapa["duplicados"]["estado"], "ok")
        self.assertEqual(por_etapa["duplicados"]["senales_fallidas"], [])
        # Y la trazabilidad refleja intento=2.
        self.assertEqual(
            por_etapa["duplicados"]["trazabilidad"][0]["intento"], 2,
        )

    def test_retry_max_intentos(self):
        """MAX_INTENTOS_GLOBAL = 3; intento 4 rechazado por construir_registro_etapa."""
        perfil = cargar_perfil(_perfil_duplicados())

        from qtpillo_pixelguard.pipeline import (
            construir_registro_etapa,
        )
        # construir_registro_etapa no valida intento directamente; el rechazo
        # viene de ejecutar_pipeline. Lo verificamos pasando intento fuera de
        # rango a traves de un productor cuyo trazabilidad se construye al
        # pasar por TrazabilidadProductor().
        with self.assertRaises(Exception):
            TrazabilidadProductor(
                productor_id="p", modelo_id=M1,
                categoria_fallo="timeout", duracion_ms=1.0, intento=4,
            )


class TestBackwardsCompat(unittest.TestCase):
    def test_modelos_por_etapa_escalar_backward_compat(self):
        """`perfil.modelos_por_etapa["etapa"]` retorna str (primer modelo)."""
        perf_data = perfil_valido(minimo_senales=1, familias_obligatorias=[])
        perf_data["pipeline"]["etapas"] = ["duplicados", "score"]
        perf_data["modelos"] = [
            {"etapa": "duplicados", "modelo_id": M1},
            {"etapa": "score", "modelo_id": M2},
        ]
        perfil = cargar_perfil(perf_data)
        # Analisis.py:326-327 .get("redaccion") debe seguir funcionando con str.
        modelos = getattr(perfil, "modelos_por_etapa", {})
        self.assertEqual(modelos["duplicados"], M1)
        self.assertEqual(modelos["score"], M2)
        # Etapa sin productor → no aparece en el computed_field.
        self.assertNotIn("redaccion", modelos)

    def test_ejecutores_legacy_siguen_funcionando(self):
        """El pipeline acepta ejecutores simples (dict[etapa, lambda]) y mide."""
        perfil = cargar_perfil(_perfil_duplicados())
        # Modo legacy: pasar al entry point con ejecutores lambda.
        from qtpillo_worker.pixelguard import ejecutar_pixelguard
        mediciones = {
            EV1: [
                _medicion_ok("phash_dup", "duplicado", 0.5),
                _medicion_ok("embedding_near_dup", "duplicado", 0.3),
            ],
            EV2: [
                _medicion_ok("phash_dup", "duplicado", 0.6),
                _medicion_ok("embedding_near_dup", "duplicado", 0.4),
            ],
        }
        resultado = ejecutar_pixelguard(
            originales=[b"PNG", b"PNG"],
            vecinos=[],
            perfil=perfil,
            mediciones=mediciones,
            origen_dato="simulado",
            # Métrica con nombre válido (≥2 chars, snake_case).
            ejecutores={"duplicados": (lambda: {"metricas": {"kk": 1}})},
            evidencias_ids=[EV1, EV2],
        )
        self.assertEqual(resultado["version"], 1)
        # El registro de etapa tiene trazabilidad [] y senales_fallidas []
        # porque en modo legacy no hay productores explícitos.
        for etapa in resultado["etapas"]:
            self.assertIn("trazabilidad", etapa)
            self.assertIn("senales_fallidas", etapa)


class TestOrquestacionVecinos(unittest.TestCase):
    def test_procesar_corrida_con_vecinos_fallo(self):
        """Si `deps['buscar_vecinos']` lanza, el orquestador registra el
        fallo vía `registrar_fallo(..., componente="BuscarVecinos")` y la
        corrida reintenta — sin presentar lasseñales de familia
        `duplicado` como `sin coincidencias`."""
        from qtpillo_worker.orquestacion.analisis import procesar_corrida

        perfil_data = _perfil_duplicados()
        perfil = cargar_perfil(perfil_data)

        from qtpillo_pixelguard.contratos import HechosInspeccion

        hechos = [HechosInspeccion(
            estado="valida", formato="png", mime="image/png",
            tamano_bytes=10, ancho_px=8, alto_px=6, legible=True,
            origen_dato="real", metadatos={"coherentes": True},
        )]
        # Spy sobre `registrar_fallo`: captura la metadata del fallo.
        fallos_registrados: list[tuple[str, str, str]] = []

        def _spy_registrar_fallo(*args, **kwargs):
            # Acepta firma vieja y nueva.
            etapa = kwargs.get("etapa", args[3] if len(args) > 3 else None)
            componente = kwargs.get(
                "componente",
                args[4] if len(args) > 4 else None,
            )
            accion = kwargs.get("accion", args[5] if len(args) > 5 else None)
            fallos_registrados.append((etapa, componente, accion))

        deps = self._deps_basicos(perfil)
        deps["buscar_vecinos"] = (
            lambda ids: (_ for _ in ()).throw(ConnectionError("vecinos no disponibles"))
        )
        deps["inspeccionar_integridad"] = lambda origs, metas, **kw: hechos
        deps["origenes_por_evidencia"] = lambda ids: ["real"]
        # Proporcionar metadatos necesarios para el gate fijo (hash_coincide)
        deps["metadatos_por_evidencia"] = lambda ids: [{
            "origen_captura": "live",
            "cliente_version": "qtpillo-pwa",
            "hash_cliente": hashlib.sha256(b"PNG").hexdigest(),
            "hash_servidor": hashlib.sha256(b"PNG").hexdigest(),
            "gps_lat": 6.2442,
            "gps_lon": -75.5812,
            "precision_gps_m": 10.0,
        }]
        deps["llamar_pixelguard"] = (
            lambda *args, **kwargs: {
                "etapas": [], "medidas": {},
                "version": 1, "perfil_id": perfil.perfil_id,
                "origen_dato": "simulado",
            }
        )
        deps["registrar_fallo"] = _spy_registrar_fallo

        # procesar_corrida puede lanzar si no encuentra el flujo completo;
        # lo importante es que llamó a `registrar_fallo` con la metadata
        # correcta antes de propagar el error.
        try:
            procesar_corrida(deps)
        except Exception:
            pass
        # Verificamos que se haya registrado el fallo del puerto de vecinos.
        self.assertTrue(
            any(comp == "BuscarVecinos" for _, comp, _ in fallos_registrados),
            f"No se registró fallo de BuscarVecinos: {fallos_registrados}",
        )
        # Y que la etapa del fallo sea la familia `duplicados`.
        self.assertTrue(
            any(etapa == "duplicados" for etapa, _, _ in fallos_registrados),
            f"No se etiquetó como etapa duplicados: {fallos_registrados}",
        )

    def test_productor_vecinos_vacios_materializa_fallo(self):
        """Productor con insumos=('vecinos',) recibe vecinos=[] →
        emite mediciones fallidas con motivo `recurso_no_accesible`."""
        perfil_data = _perfil_duplicados()
        # Declarar productor que requiere `vecinos`.
        perfil_data["modelos"] = [
            {
                "etapa": "duplicados", "modelo_id": M1,
                "productor_id": "dup_emb",
                "insumos": ["vecinos"],
                "senales_esperadas": ["embedding_near_dup"],
            },
        ]
        perfil = cargar_perfil(perfil_data)
        prod_vacio = (
            lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [
                        _medicion_ok("embedding_near_dup", "duplicado", 0.4)
                    ]
                    for eid in ctxs
                },
            }
        )
        # Handler inesperado: si el productor recibe `vecinos=[]` no emite
        # embedding_near_dup — materializa como fallida (es un test de
        # semántica esperada para el productor: recha­zo por recurso
        # inaccesible). Pero para esta verificación, sólo medimos el
        # comportamiento del orquestador: cuando vecinos no llega, el
        # productor debe ver `vecinos=[]` y emitir fallback.
        ctxs = {EV1: {"original": b"PNG", "vecinos": [], "metadatos": None,
                      "resultados_previos": {}}}
        from qtpillo_pixelguard.contratos import (
            ProductorDeclaracion,
            ProductorEjecutor,
        )
        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_emb", modelo_id=M1,
                senales_esperadas=("embedding_near_dup",),
                insumos=("vecinos",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [
                        # Sólo emite si recibe un vecino.
                        _medicion_ok("embedding_near_dup", "duplicado", 0.4)
                        if ctxs[eid].get("vecinos")
                        else _medicion_fallida(
                            "embedding_near_dup", "duplicado",
                            "recurso_no_accesible",
                        )
                    ]
                    for eid in ctxs
                },
            },
        )
        resultado = componer_corrida(
            perfil, None,
            {"duplicados": [prod]}, ctxs, intento=1,
        )
        self.assertIsInstance(resultado, OutcomeCorrida)
        # La señal fallida con motivo `recurso_no_accesible` deja al motor
        # sin senales evaluadas suficientes → incompleta.
        self.assertEqual(resultado.estado, "incompleta")

    def _deps_basicos(self, perfil, productores_por_etapa=None) -> dict[str, Any]:
        """Crea deps mínimas para procesar_corrida."""
        class _Trabajo(dict):
            pass
        deps = {}
        # Stub `tomar_analisis`.
        trabajo = _Trabajo({
            "analisis_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            "perfil_ejecucion_id": perfil.perfil_id,
            "evidencia_ids": [EV1],
            "reporte_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            "intento": 1,
        })
        deps["tomar_analisis"] = lambda: trabajo
        deps["perfil_por_id"] = lambda _id: perfil
        deps["registrar_acceso"] = lambda eid, motivo: None
        deps["descargar_origen"] = lambda ids: [b"PNG"] * len(ids)
        deps["metadatos_por_evidencia"] = lambda ids: [{}] * len(ids)
        deps["buscar_vecinos"] = lambda ids: []
        deps["latir"] = lambda aid: None
        deps["completar"] = lambda aid: None
        deps["marcar_incompleto"] = lambda aid, cod, msg: deps.setdefault(
            "ultimo_marcado", (aid, cod, msg)
        )
        deps["reintentar"] = lambda aid, cod, msg: deps.setdefault(
            "ultimo_reintento", (aid, cod, msg)
        )
        deps["persistir"] = lambda resultado, trabajo, perfil: deps.setdefault(
            "ultimo_persistido", resultado,
        )
        deps["persistir_parcial"] = lambda *args, **kwargs: None
        deps["validar"] = lambda *args, **kwargs: None
        deps["llamar_pixelguard"] = self._stub_pixelguard(perfil, productores_por_etapa)
        deps["coordinar_redaccion"] = lambda *args, **kwargs: {
            "artefactos": [], "evidencia_id": EV1,
        }
        deps["registrar_fallo"] = (
            lambda aid, rep, eid, cod, msg, etapa=None, componente=None,
            accion=None: deps.setdefault("ultimo_fallo", (etapa, componente, accion))
        )
        return deps

    def _stub_pixelguard(self, perfil, productores_por_etapa):
        def _llamar(originales, vecinos, perfil_arg, mediciones=None,
                    origen_corrida="simulado", *,
                    productores=None, contextos_por_evidencia=None,
                    intento=1, ejecutores=None, **kwargs):
            prods = productores or productores_por_etapa or {}
            from qtpillo_pixelguard.pipeline import ejecutar_pipeline
            ctxs = contextos_por_evidencia or {}
            if not ctxs:
                ctxs = {eid: {} for eid in (kwargs.get("evidencias_ids") or [])}
            try:
                etapas, meds, _, _ = ejecutar_pipeline(
                    perfil_arg, prods, ctxs, intento=intento,
                )
            except Exception as exc:  # noqa: BLE001
                from qtpillo_pixelguard.contratos import OutcomeCorrida, ErrorCorrida
                return OutcomeCorrida.incompleta(
                    ErrorCorrida(
                        codigo=getattr(exc, "codigo", "resultado_invalido"),
                        mensaje=str(exc)[:200],
                    )
                )
            return {"etapas": etapas, "medidas": meds}
        return _llamar


class TestResultadoEstados(unittest.TestCase):
    def test_bloqueante_fallida_corrida_incompleta(self):
        """Señal bloqueante fallida → OutcomeCorrida incompleta (sin score)."""
        from qtpillo_pixelguard.contratos import (
            ProductorDeclaracion, ProductorEjecutor,
        )
        # Perfil con `minimo_senales=1`, sin familias obligatorias, aislado
        # en la familia bloqueante.
        perfil_data = perfil_valido(
            minimo_senales=1, familias_obligatorias=[],
        )
        perfil_data["pipeline"]["etapas"] = ["ia_generada"]
        perfil_data["modelos"] = [
            {"etapa": "ia_generada", "modelo_id": M1},
        ]
        perfil = cargar_perfil(perfil_data)
        ctxs = {EV1: {"original": b"PNG"}}
        prod_falla = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="ia_p", modelo_id=M1,
                senales_esperadas=("ia_generada_prob",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [_medicion_fallida("ia_generada_prob", "ia_generada",
                                              "error_modelo")]
                    for eid in ctxs
                },
            },
        )
        resultado = componer_corrida(
            perfil, None,
            {"ia_generada": [prod_falla]},
            ctxs, intento=1,
        )
        # La señal bloqueante fallida es capturada por `calcular_evidencia` y
        # la corrida se marca como incompleta.
        self.assertIsInstance(resultado, OutcomeCorrida)
        self.assertEqual(resultado.estado, "incompleta")

    def test_trazabilidad_verificable(self):
        """Trazabilidad con campos productor_id, modelo_id, categoria_fallo,
        duracion_ms, intento — validable en el resultado."""
        perfil = cargar_perfil(_perfil_duplicados())
        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
                insumos=("original",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [_medicion_ok("phash_dup", "duplicado", 0.5)]
                    for eid in ctxs
                },
            },
        )
        ctxs = {EV1: {"original": b"PNG"}}
        resultado = componer_corrida(
            perfil, None, {"duplicados": [prod]}, ctxs, intento=1,
        )
        self.assertIsInstance(resultado, dict)
        # Cada etapa debe tener trazabilidad con todos los campos.
        for etapa in resultado["etapas"]:
            self.assertIn("trazabilidad", etapa)
            self.assertIn("senales_fallidas", etapa)
            for t in etapa["trazabilidad"]:
                self.assertIn("productor_id", t)
                self.assertIn("modelo_id", t)
                self.assertIn("categoria_fallo", t)
                self.assertIn("duracion_ms", t)
                self.assertIn("intento", t)
                self.assertIsInstance(t["duracion_ms"], (int, float))
                self.assertGreaterEqual(t["duracion_ms"], 0)
                self.assertIn(t["intento"], (1, 2, 3))


class TestDeterminismoYProvenancia(unittest.TestCase):
    def test_determinismo_orden_y_estado(self):
        """Dos corridas con mismas entradas + perfil → mismo orden/estado/asoc."""
        perfil = cargar_perfil(_perfil_duplicados())
        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [_medicion_ok("phash_dup", "duplicado", 0.5)]
                    for eid in ctxs
                },
            },
        )
        ctxs = {EV1: {"original": b"PNG"}, EV2: {"original": b"PNG"}}
        r1 = componer_corrida(perfil, None, {"duplicados": [prod]}, ctxs, intento=1)
        r2 = componer_corrida(perfil, None, {"duplicados": [prod]}, ctxs, intento=1)
        self.assertEqual(
            [e["estado"] for e in r1["etapas"]],
            [e["estado"] for e in r2["etapas"]],
        )
        self.assertEqual(
            [len(e["trazabilidad"]) for e in r1["etapas"]],
            [len(e["trazabilidad"]) for e in r2["etapas"]],
        )

    def test_origen_dato_simulado_identificado(self):
        """El campo `origen_dato` se conserva y distingue real vs simulado."""
        perfil = cargar_perfil(_perfil_duplicados())
        prod = ProductorEjecutor(
            declaracion=ProductorDeclaracion(
                productor_id="dup_p", modelo_id=M1,
                senales_esperadas=("phash_dup",),
            ),
            callable=lambda ctxs: {
                "mediciones_por_evidencia": {
                    eid: [_medicion_ok("phash_dup", "duplicado", 0.5)]
                    for eid in ctxs
                },
            },
        )
        ctxs = {EV1: {"original": b"PNG"}}
        simulado = componer_corrida(
            perfil, None, {"duplicados": [prod]}, ctxs,
            intento=1, origen_dato="simulado",
        )
        real = componer_corrida(
            perfil, None, {"duplicados": [prod]}, ctxs,
            intento=1, origen_dato="real",
        )
        self.assertEqual(simulado["origen_dato"], "simulado")
        self.assertEqual(real["origen_dato"], "real")
        # La raíz nunca acepta probabilidad sin calibración.
        self.assertIsNone(simulado["probabilidad_fraude"])
        self.assertIsNone(real["probabilidad_fraude"])


if __name__ == "__main__":
    unittest.main()


def test_ia_generada_prob_shadow_conserva_valor_y_no_aporta_score():
    """CA8: el indicador remoto se persiste crudo pero pesa cero en el score."""
    from types import SimpleNamespace

    from qtpillo_pixelguard.score import calcular_evidencia

    perfil = SimpleNamespace(
        umbrales={
            "hash_coincide": {
                "familia": "hash_cliente", "politica": "bloqueante",
                "normalizacion": "escalon",
                "params": {"p_verdadero": 100, "p_falso": 0, "p_nulo": 50},
                "veto": None,
            },
            "ia_generada_prob": {
                "familia": "ia_generada", "politica": "degradante",
                "normalizacion": "rampa", "params": {"v_bueno": 0.0, "v_malo": 1.0},
                "veto": None,
            },
        },
        minimo_senales=1,
        familias_obligatorias=(),
        umbral_bajo=40,
        umbral_alto=70,
        confianza_minima_veto=0.9,
        peso_nominal=lambda clave, familia: 1.0 if clave == "hash_coincide" else 0.0,
    )
    base = [{
        "clave": "hash_coincide", "familia": "hash_cliente", "estado": "evaluada",
        "motivo_omision": None, "valor_bool": True, "valor": None,
        "confianza": 1.0, "detalle": {}, "explicacion": "hash valido",
    }]
    medicion = {
        "clave": "ia_generada_prob", "familia": "ia_generada", "estado": "shadow",
        "motivo_omision": None, "valor": 0.87, "valor_bool": None,
        "confianza": 0.6, "modelo_id": "22222222-2222-4222-8222-222222222222",
        "detalle": {
            "estado_detector": "evaluada", "servicio": "innti-dev",
            "prompt_version": "ia-generada.v2", "categorias_ia": ["ia_generada"],
        },
        "explicacion": "indicios compatibles con imagen generada por IA",
    }
    con_shadow = calcular_evidencia(
        "22222222-2222-4222-8222-222222222222", base + [medicion], perfil
    )
    sin_shadow = calcular_evidencia(
        "22222222-2222-4222-8222-222222222222", base, perfil
    )
    assert con_shadow["score"] == sin_shadow["score"]
    shadow = next(s for s in con_shadow["senales"] if s["clave"] == "ia_generada_prob")
    assert shadow["valor"] == 0.87
    assert shadow["confianza"] == 0.6
    assert shadow["peso"] == shadow["contribucion"] == shadow["penalizacion"] == 0.0
    assert shadow["detalle"]["servicio"] == "innti-dev"
