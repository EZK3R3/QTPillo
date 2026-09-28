"""CA-origen-dato-metricas: la corrida declara su origen efectivo (real/simulado).

Cubre la declaración temprana fail-safe en `procesar_corrida`, el puerto worker
`declarar_origen_analisis` y el wiring opt-in de la composición. Los tests de
orquestación usan la ruta real de inspección (PNG en memoria, perfil real) con
dobles SOLO en los bordes (Storage/DB en memoria); no abren red ni base.
"""

from __future__ import annotations

import logging
import os
import sys
import unittest
from types import SimpleNamespace
from unittest import mock

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))

from qtpillo_worker.adaptadores.fuentes.integridad import (  # noqa: E402
    AccesoTransitorio,
    OriginalInvalido,
    inspeccionar_evidencias,
)
from qtpillo_worker.adaptadores.persistencia import MemoriaRepositorio  # noqa: E402
from qtpillo_worker.adaptadores.postgres import PostgresWorker  # noqa: E402
from qtpillo_worker.composicion import (  # noqa: E402
    componer_dependencias,
    construir_dependencias_corrida,
)
from qtpillo_worker.orquestacion.analisis import (  # noqa: E402
    _declarar_origen_corrida,
    procesar_corrida,
)
from qtpillo_pixelguard.pipeline import (  # noqa: E402
    construir_resultado,
    ejecutar_pipeline,
)
from qtpillo_pixelguard.score import calcular_evidencia  # noqa: E402
from qtpillo_pixelguard.senales import mediciones_compatibles_con_perfil  # noqa: E402

from test_frontera_contractual import EV1, EV2, mediciones_evidencia  # noqa: E402
from test_frontera_pixelguard import trabajo_base  # noqa: E402
from test_senales_integridad_worker import png  # noqa: E402

ANALISIS_ID = "55555555-5555-4555-8555-555555555555"
HASH_PNG = "2bccf83d988ac1eec92c1daed239ad9aefdc88171394de939598a81e66871ab4"


def _perfil():
    from test_frontera_pixelguard import perfil

    return perfil()


def _pixelguard_happy(originales, _vecinos, perfil_recibido, inspeccionadas, origen, **kwargs):
    del originales, kwargs
    base = {eid: mediciones_evidencia() for eid in (EV1, EV2)}
    for eid, nuevas in inspeccionadas.items():
        compatibles = mediciones_compatibles_con_perfil(nuevas, perfil_recibido)
        base[eid] = [m for m in base[eid] if m["clave"] != "exif_consistente"] + compatibles
    calc = [calcular_evidencia(eid, meds, perfil_recibido) for eid, meds in base.items()]
    etapas = ejecutar_pipeline(
        perfil_recibido, {e: (lambda: {}) for e in perfil_recibido.pipeline_etapas}
    )
    return construir_resultado(perfil_recibido, calc, etapas, origen_dato=origen)


def _boom(mensaje="fallo posterior"):
    def _raise(*_args, **_kwargs):
        raise RuntimeError(mensaje)

    return _raise


def _deps_corrida(
    *,
    declarar=None,
    pixelguard=None,
    inspeccionar=None,
    origenes=("real", "real"),
    incluir_inspeccion=True,
):
    """Deps reales con dobles en los bordes; observa la declaración y el orden.

    `declarar` (si se pasa) es el cuerpo del puerto de declaración; siempre que el
    puerto se inyecte, la llamada queda registrada en `observado["declaraciones"]`.
    """
    observado = {"declaraciones": [], "orden": []}

    def _declarar(analisis_id, origen):
        observado["declaraciones"].append((analisis_id, origen))
        observado["orden"].append("declarar")
        if declarar is not None:
            declarar(analisis_id, origen)

    cuerpo_pixelguard = pixelguard or _pixelguard_happy

    def _pixelguard(*args, **kwargs):
        observado["orden"].append("pixelguard")
        return cuerpo_pixelguard(*args, **kwargs)

    def _inspeccionar(originales, metadatos, **kwargs):
        if inspeccionar is not None:
            return inspeccionar(originales, metadatos, **kwargs)
        return inspeccionar_evidencias(originales, metadatos, **kwargs)

    repo = MemoriaRepositorio()
    deps = {
        "tomar_analisis": lambda: trabajo_base(),
        "perfil_por_id": lambda _pid: _perfil(),
        "registrar_acceso": lambda _eid, _mot: None,
        "descargar_origen": lambda ids: [png() for _ in ids],
        "metadatos_por_evidencia": lambda _ids: [
            {"coherentes": True, "hash_cliente": HASH_PNG, "hash_servidor": HASH_PNG},
            {"coherentes": True, "hash_cliente": HASH_PNG, "hash_servidor": HASH_PNG},
        ],
        "origenes_por_evidencia": lambda _ids: list(origenes),
        "buscar_vecinos": lambda _ids: [],
        "llamar_pixelguard": _pixelguard,
        "persistir": lambda res, trab, perf: repo.persistir_resultado(res, trab, perf),
        "completar": lambda aid: observado["orden"].append("completar"),
        "reintentar": lambda *_a: observado["orden"].append("reintentar"),
        "marcar_incompleto": lambda *_a: observado["orden"].append("incompleto"),
        "latir": lambda _aid: None,
    }
    if incluir_inspeccion:
        deps["inspeccionar_integridad"] = _inspeccionar
    if declarar is not None:
        deps["declarar_origen"] = _declarar
    return deps, observado


def _deps_con_declaracion(**kwargs):
    """Igual que `_deps_corrida` pero siempre inyecta el puerto de declaración."""
    deps, observado = _deps_corrida(**kwargs)
    if "declarar_origen" not in deps:
        def _record(analisis_id, origen):
            observado["declaraciones"].append((analisis_id, origen))
            observado["orden"].append("declarar")

        deps["declarar_origen"] = _record
    return deps, observado


class TestDeclaracionDirecta(unittest.TestCase):
    """Contrato de `_declarar_origen_corrida` (fail-safe, solo real)."""

    def test_real_llama_con_el_analisis(self):
        llamadas = []
        _declarar_origen_corrida(
            {"declarar_origen": lambda aid, origen: llamadas.append((aid, origen))},
            ANALISIS_ID, "real",
        )
        self.assertEqual(llamadas, [(ANALISIS_ID, "real")])

    def test_simulado_no_llama(self):
        llamadas = []
        _declarar_origen_corrida(
            {"declarar_origen": lambda *a: llamadas.append(a)}, ANALISIS_ID, "simulado",
        )
        self.assertEqual(llamadas, [])

    def test_sin_puerto_no_rompe(self):
        _declarar_origen_corrida({}, ANALISIS_ID, "real")

    def test_fallo_del_puerto_no_propaga_y_loguea_saneado(self):
        señuelo = "SEÑUELO-/Users/x/sk-abc"

        def _falla(*_a):
            raise RuntimeError(señuelo)

        with self.assertLogs(
            "qtpillo_worker.orquestacion.analisis", level="WARNING"
        ) as captura:
            _declarar_origen_corrida({"declarar_origen": _falla}, ANALISIS_ID, "real")

        assert any("declarar_origen_fallido" in linea for linea in captura.output)
        self.assertNotIn(señuelo, "\n".join(captura.output))


class TestDeclaracionEnCorrida(unittest.TestCase):
    """Integración: declara antes de cualquier rama que pueda fallar."""

    def test_real_declara_antes_del_fallo_posterior(self):
        deps, observado = _deps_con_declaracion(pixelguard=_boom())
        decision = procesar_corrida(deps)

        self.assertEqual(observado["declaraciones"], [(ANALISIS_ID, "real")])
        # La declaración ocurrió antes del motor que falló después.
        self.assertEqual(observado["orden"][0], "declarar")
        self.assertIn("pixelguard", observado["orden"])
        self.assertNotEqual(decision.accion, "completar")

    def test_real_feliz_declara_y_completa(self):
        deps, observado = _deps_con_declaracion(pixelguard=_pixelguard_happy)
        decision = procesar_corrida(deps)

        self.assertEqual(decision.accion, "completar")
        self.assertEqual(observado["declaraciones"], [(ANALISIS_ID, "real")])
        self.assertIn("completar", observado["orden"])

    def test_mixta_no_declara(self):
        deps, observado = _deps_con_declaracion(
            pixelguard=_boom(), origenes=("real", "simulado"),
        )
        procesar_corrida(deps)
        self.assertEqual(observado["declaraciones"], [])

    def test_sin_puerto_inyectado_no_rompe(self):
        deps, observado = _deps_corrida(pixelguard=_boom())
        deps.pop("declarar_origen", None)
        decision = procesar_corrida(deps)
        self.assertNotEqual(decision.accion, "completar")
        self.assertEqual(observado["orden"][0], "pixelguard")
        self.assertNotIn("declarar", observado["orden"])

    def test_falla_temprana_de_inspeccion_no_declara(self):
        def _inspeccionar(*_a, **_kw):
            raise OriginalInvalido("original no válido para la corrida")

        deps, observado = _deps_con_declaracion(inspeccionar=_inspeccionar)
        decision = procesar_corrida(deps)
        self.assertEqual(observado["declaraciones"], [])
        self.assertNotEqual(decision.accion, "completar")

    def test_acceso_transitorio_no_declara(self):
        def _inspeccionar(*_a, **_kw):
            raise AccesoTransitorio("temporal")

        deps, observado = _deps_con_declaracion(inspeccionar=_inspeccionar)
        decision = procesar_corrida(deps)
        self.assertEqual(observado["declaraciones"], [])
        self.assertNotEqual(decision.accion, "completar")

    def test_legacy_sin_inspeccion_no_declara(self):
        deps, observado = _deps_con_declaracion(
            pixelguard=_boom("legacy"), incluir_inspeccion=False,
        )
        procesar_corrida(deps)
        self.assertEqual(observado["declaraciones"], [])

    def test_declaracion_fallida_no_tumba_la_corrida(self):
        def _falla(*_a):
            raise RuntimeError("rpc caido")

        deps, observado = _deps_con_declaracion(
            declarar=_falla, pixelguard=_boom(),
        )
        with self.assertLogs(
            "qtpillo_worker.orquestacion.analisis", level="WARNING"
        ) as captura:
            decision = procesar_corrida(deps)

        self.assertIn("declarar_origen_fallido", "\n".join(captura.output))
        self.assertNotEqual(decision.accion, "completar")
        # La corrida cierra por su vía normal, no por la declaración fallida.
        self.assertEqual(decision.codigo, "error_ejecucion")

    def test_simulador_rechazado_no_aborta(self):
        def _rechaza(*_a):
            raise RuntimeError("analisis_simulada_no_real: corrida reservada")

        deps, observado = _deps_con_declaracion(
            declarar=_rechaza, pixelguard=_boom(),
        )
        with self.assertLogs(
            "qtpillo_worker.orquestacion.analisis", level="WARNING"
        ) as captura:
            decision = procesar_corrida(deps)

        self.assertIn("declarar_origen_fallido", "\n".join(captura.output))
        self.assertEqual(observado["declaraciones"], [(ANALISIS_ID, "real")])
        self.assertNotEqual(decision.accion, "completar")


class _CursorEspia:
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


class _ConexionEspia:
    def __init__(self, registro):
        self.registro = registro

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def cursor(self):
        return _CursorEspia(self.registro)

    def commit(self):
        pass


class TestPuertoPostgres(unittest.TestCase):
    def test_emite_el_rpc_exacto(self):
        registro: list = []
        worker = PostgresWorker(
            "postgres://test", connect=lambda _url: _ConexionEspia(registro)
        )
        worker.declarar_origen_analisis("aid-1", "real")
        self.assertEqual(
            registro,
            [("select public.declarar_origen_analisis(%s,%s)", ("aid-1", "real"))],
        )


def _config(**extra):
    base = dict(
        worker_id="worker-test", max_run_seconds=540, entorno="desarrollo",
        dinov2_modelo_dir=None, heartbeat_interval_s=30, cierre_detalle="detallado",
        catnet_runtime_dir="", catnet_runtime_python="", catnet_source_dir="",
        catnet_pesos="", catnet_manifiesto="", catnet_timeout_ms=450000,
        catnet_num_threads=4,
    )
    base.update(extra)
    return SimpleNamespace(**base)


def _postgres_fake(**extra):
    """Doble del adaptador Postgres con todos los puertos que expone la raíz."""
    atributos = dict(
        registrar_acceso=lambda *_a: {"bucket": "b", "ruta_storage": "r"},
        tomar_analisis=lambda *_a: None,
        perfil_por_id=lambda *_a: None,
        metadatos_por_evidencia=lambda *_a: [],
        origenes_por_evidencia=lambda *_a: [],
        buscar_vecinos=lambda *_a: [],
        latir_analisis=lambda *_a: None,
        fijar_phash=lambda *_a: None,
        buscar_vecinos_estructurado=lambda *_a: [],
        completar_analisis=lambda *_a: None,
        reintentar_analisis=lambda *_a: None,
        marcar_analisis_incompleto_definitivo=lambda *_a: None,
        obtener_embedding_ca5=lambda *_a: None,
        fijar_embedding_ca5=lambda *_a: None,
        buscar_near_duplicates_ca5=lambda *_a: [],
        obtener_contexto_geotemporal_reporte=lambda *_a: None,
        persistir_contexto_geotemporal_reporte=lambda *_a: None,
    )
    atributos.update(extra)
    return SimpleNamespace(**atributos)


def _repositorio_fake():
    return SimpleNamespace(
        persistir_resultado=lambda *_a, **_k: None,
        persistir_parcial=lambda *_a, **_k: None,
        persistir_senales_deterministicas=lambda *_a: None,
        registrar_derivada=lambda *_a: None,
        consultar_derivada=lambda *_a: None,
        escribir_etapas=lambda *_a, **_k: None,
        objetivo_redaccion=lambda *_a: {"placa_objetivo_por_evidencia": {}},
        marcar_derivada_verificada=lambda *_a: None,
    )


class TestWiringComposicion(unittest.TestCase):
    def test_componer_registra_declarar_origen_solo_si_callable(self):
        sentinel = lambda *_a: None
        comun = dict(
            tomar_analisis=lambda: None,
            perfil_por_id=lambda _p: None,
            almacen=SimpleNamespace(
                registrar_acceso=lambda *_a: None,
                descargar_origen=lambda *_a: b"",
            ),
            repositorio=SimpleNamespace(persistir_resultado=lambda *_a: None),
            llamar_pixelguard=lambda *_a: None,
            completar=lambda *_a: None,
            reintentar=lambda *_a: None,
            marcar_incompleto=lambda *_a: None,
        )
        con = componer_dependencias(**comun, declarar_origen=sentinel)
        sin = componer_dependencias(**comun)
        self.assertIs(con["declarar_origen"], sentinel)
        self.assertNotIn("declarar_origen", sin)

    def test_raiz_cablea_el_puerto_del_postgres(self):
        sentinel = lambda *_a: None
        postgres = _postgres_fake(declarar_origen_analisis=sentinel)
        repositorio = _repositorio_fake()
        deps = construir_dependencias_corrida(
            config=_config(),
            postgres=postgres,
            repositorio=repositorio,
            storage=SimpleNamespace(
                descargar_origen=lambda *_a: b"",
                subir_derivada=lambda *_a: None,
                borrar_derivada=lambda *_a: None,
            ),
            coordinador_contexto=SimpleNamespace(preparar=lambda datos: datos),
            incluir_neurocnt=False,
        )
        self.assertIs(deps["declarar_origen"], sentinel)

    def test_raiz_sin_puerto_no_expone_la_clave(self):
        postgres = _postgres_fake()  # arnés legacy sin el adaptador RPC
        repositorio = _repositorio_fake()
        deps = construir_dependencias_corrida(
            config=_config(),
            postgres=postgres,
            repositorio=repositorio,
            storage=SimpleNamespace(
                descargar_origen=lambda *_a: b"",
                subir_derivada=lambda *_a: None,
                borrar_derivada=lambda *_a: None,
            ),
            coordinador_contexto=SimpleNamespace(preparar=lambda datos: datos),
            incluir_neurocnt=False,
        )
        self.assertNotIn("declarar_origen", deps)

    def test_raiz_con_postgres_real_bindea_el_metodo(self):
        from qtpillo_worker.adaptadores.persistencia.postgres import PostgresRepositorio

        postgres = PostgresWorker("postgres://test")
        deps = construir_dependencias_corrida(
            config=_config(),
            postgres=postgres,
            repositorio=PostgresRepositorio("postgres://test"),
            storage=SimpleNamespace(
                descargar_origen=lambda *_a: b"",
                subir_derivada=lambda *_a: None,
                borrar_derivada=lambda *_a: None,
            ),
            coordinador_contexto=SimpleNamespace(preparar=lambda datos: datos),
            incluir_neurocnt=False,
        )
        self.assertEqual(deps["declarar_origen"], postgres.declarar_origen_analisis)


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    unittest.main()
