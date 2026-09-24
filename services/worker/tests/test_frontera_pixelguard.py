"""Tests worker frontera PixelGuard (CA-pixelguard-frontera-contractual, T4–T5).

Estilo unittest (convención del repo): `pytest` o `python3 -m unittest`.
Worker con base local/arnés en memoria (MemoriaRepositorio + AlmacenDerivadas):
sin Postgres ni red. Fixtures sintéticas del lado PixelGuard reutilizadas.
"""

import os
import re
import sys
import unittest

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))

from test_frontera_contractual import (  # noqa: E402
    EV1,
    EV2,
    PERFIL_ID,
    mediciones_evidencia,
)
from qtpillo_pixelguard.pipeline import construir_resultado  # noqa: E402
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from qtpillo_pixelguard.contratos import HechosInspeccion  # noqa: E402
from qtpillo_pixelguard.pipeline import ejecutar_pipeline  # noqa: E402
from qtpillo_pixelguard.score import calcular_evidencia  # noqa: E402
from qtpillo_worker.adaptadores.persistencia import (  # noqa: E402
    ORDEN_FASES,
    MemoriaRepositorio,
)
from qtpillo_worker.adaptadores.storage import (  # noqa: E402
    AccesoNoAuditado,
    AlmacenDerivadas,
    ReferenciaNoRegistrada,
)
from qtpillo_worker.orquestacion.analisis import (  # noqa: E402
    ResultadoRechazado,
    backoff_para_intento,
    decidir_tratamiento,
    origen_dato_corrida,
    procesar_corrida,
    validar_resultado,
)
from qtpillo_worker.adaptadores.fuentes.integridad import (  # noqa: E402
    AccesoTransitorio,
    inspeccionar_evidencias,
)
from qtpillo_pixelguard.senales import MAX_BYTES, mediciones_compatibles_con_perfil  # noqa: E402

ANALISIS_ID = "55555555-5555-4555-8555-555555555555"
REPORTE_ID = "66666666-6666-4666-8666-666666666666"


def perfil():
    from test_frontera_contractual import perfil_valido

    # CA-pixelguard-runtime-productores-fallos: las etapas con señales
    # esperadas requieren productor. `perfil_valido()` ya inyecta un
    # productor por etapa del pipeline para tests heredados.
    return cargar_perfil(perfil_valido())


def resultado_valido(p, evidencias_ids=(EV1, EV2), omitir=None, sobreescribir=None):
    calc = [
        calcular_evidencia(
            eid, mediciones_evidencia(omitir=omitir, sobreescribir=sobreescribir), p
        )
        for eid in evidencias_ids
    ]
    etapas = ejecutar_pipeline(p, {e: (lambda: {}) for e in p.pipeline_etapas})
    return construir_resultado(p, calc, etapas)


def trabajo_base(intento=0):
    return {
        "analisis_id": ANALISIS_ID,
        "reporte_id": REPORTE_ID,
        "perfil_ejecucion_id": PERFIL_ID,
        "intento": intento,
        "evidencia_ids": [EV1, EV2],
    }


class TestValidacion(unittest.TestCase):
    def test_validacion_happy(self):
        p = perfil()
        res = resultado_valido(p)
        validar_resultado(res, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)

    def test_validacion_rechaza_version(self):
        p = perfil()
        repo = MemoriaRepositorio()
        res = resultado_valido(p)
        res["version"] = 2
        with self.assertRaises(ResultadoRechazado) as ctx:
            validar_resultado(res, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)
        self.assertEqual(repo.tablas["scores"], [])
        repo.registrar_fallo(ANALISIS_ID, REPORTE_ID, ctx.exception.codigo,
                             ctx.exception.mensaje)
        fallo = repo.fallos[-1]
        self.assertEqual(fallo["analisis_id"], ANALISIS_ID)
        self.assertEqual(fallo["reporte_id"], REPORTE_ID)

    def test_validacion_rechaza_metodo(self):
        p = perfil()
        res = resultado_valido(p)
        res["agregacion"] = dict(res["agregacion"], metodo="promedio")
        with self.assertRaises(ResultadoRechazado):
            validar_resultado(res, p)


class TestOwnershipStorage(unittest.TestCase):
    def test_ownership_storage_auditado(self):
        almacen = AlmacenDerivadas()
        with self.assertRaises(AccesoNoAuditado):
            almacen.descargar_origen(EV1)
        almacen.registrar_acceso(EV1, "analisis")
        contenido = almacen.descargar_origen(EV1, b"\x89PNG" + bytes(16))
        self.assertTrue(contenido.startswith(b"\x89PNG"))
        arte = almacen.escribir_derivada(EV1, "miniatura", b"\x89PNG" + bytes(16))
        # DTO contractual: sin campo interno `derivada_de`.
        self.assertNotIn("derivada_de", arte)
        self.assertEqual(arte["evidencia_id"], EV1)
        # Referencia no persistida hasta el registro.
        self.assertFalse(almacen.esta_persistida(arte["ruta_storage"]))
        with self.assertRaises(ReferenciaNoRegistrada):
            almacen.exigir_persistida(arte["ruta_storage"])
        almacen.confirmar_registro(arte["ruta_storage"])
        self.assertTrue(almacen.esta_persistida(arte["ruta_storage"]))
        # La fila interna sí porta `derivada_de`.
        from qtpillo_worker.adaptadores.storage import a_fila_derivada

        fila = a_fila_derivada(arte)
        self.assertEqual(fila["derivada_de"], EV1)


class TestPersistencia(unittest.TestCase):
    def _persistir_happy(self):
        p = perfil()
        repo = MemoriaRepositorio()
        almacen = AlmacenDerivadas()
        res = resultado_valido(p)
        artes = []
        for eid in (EV1, EV2):
            almacen.registrar_acceso(eid, "analisis")
            a = almacen.escribir_derivada(eid, "miniatura", b"\x89PNG" + bytes(32))
            almacen.confirmar_registro(a["ruta_storage"])
            artes.append(a)
        res["artefactos"] = artes
        # Revalidar después de incorporar artefactos: el contrato manda.
        validar_resultado(res, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)
        fila = repo.persistir_resultado(res, trabajo_base(), p)
        return p, repo, res, fila

    def test_persistencia_orden_conteos(self):
        p, repo, res, fila = self._persistir_happy()
        self.assertEqual(repo.fases_escritas, list(ORDEN_FASES))
        self.assertEqual(fila["score"], min(e["score"] for e in res["evidencias"]))
        self.assertEqual(len(repo.tablas["scores_evidencia"]), 2)
        self.assertEqual(len(repo.tablas["senales"]), 34)
        for emb in repo.tablas["embeddings"]:
            self.assertEqual(len(emb["embedding"]), 768)
        for arte in repo.tablas["derivadas"]:
            self.assertEqual(arte["derivada_de"], arte["evidencia_id"])

    def test_persistencia_happy(self):
        p, repo, res, fila = self._persistir_happy()
        self.assertEqual(repo.estados_analisis[ANALISIS_ID], "completado")
        cadena = repo.trazar(fila["id"])
        self.assertEqual(cadena["perfil_ejecucion_id"], PERFIL_ID)
        self.assertEqual(cadena["analisis_id"], ANALISIS_ID)
        self.assertEqual(set(cadena["evidencias"]), {EV1, EV2})
        self.assertEqual(cadena["estado"], "completado")

    def test_rechazo_invalido(self):
        p = perfil()
        repo = MemoriaRepositorio()
        res = resultado_valido(p)
        # Manipulado: score != min y pesos que sumarían 0.85.
        res["evidencias"][0]["score"] = 99.0
        res["score"] = 99.0
        with self.assertRaises(ResultadoRechazado) as ctx:
            validar_resultado(res, p)
        self.assertIn(ctx.exception.codigo,
                      ("resultado_invalido", "senales_insuficientes"))
        self.assertEqual(repo.tablas["scores"], [])
        # Pesos no renormalizados: retocar una evidencia válida.
        res2 = resultado_valido(p)
        for s in res2["evidencias"][0]["senales"]:
            if s["estado_evaluacion"] == "evaluada":
                s["peso"] = round(s["peso"] * 0.85, 4)
        with self.assertRaises(ResultadoRechazado):
            validar_resultado(res2, p)
        self.assertEqual(repo.tablas["scores"], [])


class TestOperativo(unittest.TestCase):
    def _deps(self, resultado_o_error, llamadas, intento=1):
        # `tomar_analisis` devuelve el intento en curso contado desde 1.
        p = perfil()
        almacen = AlmacenDerivadas()
        repo = MemoriaRepositorio()

        def llamar(_originales, _vecinos, _perfil):
            if isinstance(resultado_o_error, Exception):
                raise resultado_o_error
            return resultado_o_error

        return {
            "tomar_analisis": lambda: trabajo_base(intento),
            "perfil_por_id": lambda _pid: p,
            "registrar_acceso": almacen.registrar_acceso,
            "descargar_origen": lambda ids: [b"\x89PNG" + bytes(8) for _ in ids],
            "buscar_vecinos": lambda _ids: [],
            "llamar_pixelguard": llamar,
            "persistir": lambda res, trab, perf: (
                validar_resultado(res, perf),
                repo.persistir_resultado(res, trab, perf),
            )[1],
            "completar": lambda aid: llamadas.setdefault("completado", aid),
            "reintentar": lambda aid, cod, msg: llamadas.update(
                accion="reintentar_analisis", codigo=cod, mensaje=msg),
            "marcar_incompleto": lambda aid, cod, msg: llamadas.update(
                accion="marcar_analisis_incompleto", codigo=cod, mensaje=msg),
            "latir": lambda _aid: None,
        }, p, repo

    def test_backoff_igual_al_de_reintentar_analisis(self):
        """60·2^intento con el intento de la toma: 120 s tras el 1º, 240 s tras el 2º."""
        for intento, esperado in ((1, 120), (2, 240)):
            llamadas: dict = {}
            deps, _p, _repo = self._deps(RuntimeError("crash"), llamadas, intento)
            self.assertEqual(procesar_corrida(deps).backoff_s, esperado)

    def test_reintento_vs_incompleto(self):
        llamadas: dict = {}
        deps, _p, _repo = self._deps(RuntimeError("crash del modelo"), llamadas)
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "reintentar_analisis")
        self.assertEqual(llamadas["accion"], "reintentar_analisis")
        self.assertEqual(decision.backoff_s, 120)

        from qtpillo_pixelguard.contratos import SenalesInsuficientes

        llamadas2: dict = {}
        bloq = SenalesInsuficientes(
            "senales_insuficientes: bloqueante no calculable"
        )
        bloq.codigo = "senal_bloqueante_no_calculable"  # type: ignore[attr-defined]
        deps2, _p2, _repo2 = self._deps(bloq, llamadas2)
        decision2 = procesar_corrida(deps2)
        self.assertEqual(decision2.accion, "marcar_analisis_incompleto")
        self.assertEqual(llamadas2["accion"], "marcar_analisis_incompleto")
        self.assertNotEqual(decision.accion, decision2.accion)

    def test_backoff_base(self):
        self.assertEqual(backoff_para_intento(0), 60)
        self.assertEqual(backoff_para_intento(1), 120)
        self.assertEqual(backoff_para_intento(2), 240)

    def test_operativo_happy(self):
        p = perfil()
        res = resultado_valido(p, omitir=["osm_coherente"])
        llamadas: dict = {}
        deps, _p, repo = self._deps(res, llamadas)
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "completar")
        omitidas = res["evidencias"][0]["senales_omitidas"]
        self.assertTrue(any(o["clave"] == "osm_coherente" for o in omitidas))
        evaluadas = [s for s in res["evidencias"][0]["senales"]
                     if s["estado_evaluacion"] == "evaluada"]
        self.assertTrue(all(s["puntaje"] is not None for s in evaluadas))

    def test_bloqueante_detalle(self):
        from qtpillo_pixelguard.contratos import SenalesInsuficientes

        llamadas: dict = {}
        error = SenalesInsuficientes(
            "senal_bloqueante_no_calculable DNI 12345678 /Users/x/foto.jpg sk-abc123"
        )
        error.codigo = "senal_bloqueante_no_calculable"  # type: ignore[attr-defined]
        deps, _p, _repo = self._deps(error, llamadas)
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "marcar_analisis_incompleto")
        for prohibido in ("12345678", "/Users/x/foto.jpg", "sk-abc123"):
            self.assertNotIn(prohibido, decision.mensaje)
            self.assertNotIn(prohibido, llamadas["mensaje"])

    def test_origen_dato(self):
        self.assertEqual(origen_dato_corrida(["real", "real"]), "real")
        self.assertEqual(origen_dato_corrida(["real", "simulado"]), "simulado")
        self.assertEqual(origen_dato_corrida(["simulado", "simulado"]), "simulado")
        self.assertEqual(origen_dato_corrida([]), "simulado")

    def test_decidir_tratamiento(self):
        self.assertEqual(decidir_tratamiento(RuntimeError("boom")), "reintentar_analisis")
        err = ResultadoRechazado("senales_insuficientes", "piso")
        self.assertEqual(decidir_tratamiento(err), "marcar_analisis_incompleto")

    def test_embedding_inmutable_no_reintenta_ni_busca(self):
        err = RuntimeError("embedding_inmutable")
        err.codigo = "embedding_inmutable"
        err.reintentable = True
        self.assertEqual(decidir_tratamiento(err), "marcar_analisis_incompleto")

    def test_ruta_inspector_composicion_motor_con_procedencia_real(self):
        """La inspección se integra sin enviar señales fuera del perfil."""
        p = perfil()
        repo = MemoriaRepositorio()
        llamadas: dict = {}
        from test_senales_integridad_worker import png  # noqa: PLC0415

        def llamar(originales, _vecinos, perfil_recibido, inspeccionadas, origen, **kwargs):
            llamadas["origen"] = origen
            base = {eid: mediciones_evidencia() for eid in (EV1, EV2)}
            for eid, nuevas in inspeccionadas.items():
                compatibles = mediciones_compatibles_con_perfil(nuevas, perfil_recibido)
                base[eid] = [m for m in base[eid] if m["clave"] != "exif_consistente"] + compatibles
            calc = [calcular_evidencia(eid, meds, perfil_recibido) for eid, meds in base.items()]
            etapas = ejecutar_pipeline(perfil_recibido, {e: (lambda: {}) for e in perfil_recibido.pipeline_etapas})
            return construir_resultado(perfil_recibido, calc, etapas, origen_dato=origen)

        # Proporcionar metadatos completos con hashes para el gate fijo
        # Hash SHA-256 de los bytes generados por png()
        hash_png = "2bccf83d988ac1eec92c1daed239ad9aefdc88171394de939598a81e66871ab4"
        deps = {
            "tomar_analisis": lambda: trabajo_base(),
            "perfil_por_id": lambda _pid: p,
            "registrar_acceso": lambda _eid, _mot: None,
            "descargar_origen": lambda ids: [png() for _ in ids],
            "metadatos_por_evidencia": lambda _ids: [
                {"coherentes": True, "hash_cliente": hash_png, "hash_servidor": hash_png},
                {"coherentes": True, "hash_cliente": hash_png, "hash_servidor": hash_png},
            ],
            "origenes_por_evidencia": lambda _ids: ["real", "real"],
            "inspeccionar_integridad": lambda originales, metadatos, **kw: inspeccionar_evidencias(
                originales, metadatos, **kw
            ),
            "buscar_vecinos": lambda _ids: [],
            "llamar_pixelguard": llamar,
            "persistir": lambda res, trab, perf: repo.persistir_resultado(res, trab, perf),
            "completar": lambda aid: llamadas.setdefault("completado", aid),
            "reintentar": lambda aid, cod, msg: llamadas.update(accion="reintentar_analisis"),
            "marcar_incompleto": lambda aid, cod, msg: llamadas.update(accion="marcar_analisis_incompleto"),
            "latir": lambda _aid: None,
        }
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "completar")
        self.assertEqual(llamadas["completado"], ANALISIS_ID)
        self.assertEqual(llamadas["origen"], "real")

    def test_inspector_bloqueante_no_persiste_y_transitorio_reintenta(self):
        p = perfil()
        llamadas: dict = {"incompleto": 0, "motor": 0, "persistir": 0, "completado": 0}
        from test_senales_integridad_worker import webp_vp8x_only  # noqa: PLC0415

        def deps_con(inspector):
            return {
                "tomar_analisis": lambda: trabajo_base(),
                "perfil_por_id": lambda _pid: p,
                "registrar_acceso": lambda _eid, _mot: None,
                "descargar_origen": lambda ids: [webp_vp8x_only() for _ in ids],
                "metadatos_por_evidencia": lambda _ids: [],
                "inspeccionar_integridad": inspector,
                "buscar_vecinos": lambda _ids: [],
                "llamar_pixelguard": lambda *_args: (llamadas.update(motor=llamadas["motor"] + 1), (_ for _ in ()).throw(AssertionError("no debe llegar al motor")))[1],
                "persistir": lambda *_args: (llamadas.update(persistir=llamadas["persistir"] + 1), (_ for _ in ()).throw(AssertionError("no debe persistir")))[1],
                "completar": lambda *_args: (llamadas.update(completado=llamadas["completado"] + 1), (_ for _ in ()).throw(AssertionError("no debe completar")))[1],
                "reintentar": lambda aid, cod, msg: llamadas.update(accion="reintentar_analisis"),
                "marcar_incompleto": lambda aid, cod, msg: llamadas.update(
                    accion="marcar_analisis_incompleto", incompleto=llamadas["incompleto"] + 1),
                "latir": lambda _aid: None,
            }

        bloqueante = procesar_corrida(deps_con(inspeccionar_evidencias))
        self.assertEqual(bloqueante.accion, "marcar_analisis_incompleto")
        self.assertEqual(llamadas["incompleto"], 1)
        self.assertEqual({llamadas[k] for k in ("motor", "persistir", "completado")}, {0})
        transitorio = procesar_corrida(deps_con(lambda *_args, **_kwargs: (_ for _ in ()).throw(AccesoTransitorio("temporal"))))
        self.assertEqual(transitorio.accion, "reintentar_analisis")
        self.assertEqual(llamadas["incompleto"], 1)
        self.assertEqual({llamadas[k] for k in ("motor", "persistir", "completado")}, {0})

    def test_limite_fijo_bloquea_aunque_el_perfil_no_lo_configure(self):
        p = perfil()
        llamadas: dict = {}
        hechos = [HechosInspeccion(
            estado="valida", formato="png", tamano_bytes=MAX_BYTES + 1,
            ancho_px=8, alto_px=6, legible=True, origen_dato="real",
        ) for _ in trabajo_base()["evidencia_ids"]]
        deps = {
            "tomar_analisis": lambda: trabajo_base(),
            "perfil_por_id": lambda _pid: p,
            "registrar_acceso": lambda _eid, _mot: None,
            "descargar_origen": lambda ids: [b"fixture" for _ in ids],
            "metadatos_por_evidencia": lambda _ids: [],
            "inspeccionar_integridad": lambda *_args, **_kwargs: hechos,
            "buscar_vecinos": lambda _ids: [],
            "llamar_pixelguard": lambda *_args: (_ for _ in ()).throw(AssertionError("no debe llegar al motor")),
            "persistir": lambda *_args: (_ for _ in ()).throw(AssertionError("no debe persistir")),
            "completar": lambda *_args: (_ for _ in ()).throw(AssertionError("no debe completar")),
            "reintentar": lambda *_args: llamadas.update(accion="reintentar_analisis"),
            "marcar_incompleto": lambda *_args: llamadas.update(accion="marcar_analisis_incompleto"),
        }
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "marcar_analisis_incompleto")
        self.assertEqual(llamadas["accion"], "marcar_analisis_incompleto")


class TestDetalleTrazabilidadVersion(unittest.TestCase):
    def test_detalle_seguro_saneado(self):
        patrones = [r"sk-[A-Za-z0-9]", r"/home/", r"/Users/", r"BEGIN PRIVATE"]
        raices = [
            os.path.join(RAIZ, "packages", "pixelguard", "src"),
            os.path.join(RAIZ, "services", "worker", "src", "qtpillo_worker"),
        ]
        hallazgos = []
        for raiz in raices:
            for base, _dirs, ficheros in os.walk(raiz):
                for nombre in ficheros:
                    if not nombre.endswith(".py"):
                        continue
                    ruta = os.path.join(base, nombre)
                    with open(ruta, encoding="utf-8") as fh:
                        contenido = fh.read()
                    for patron in patrones:
                        if re.search(patron, contenido):
                            hallazgos.append(f"{ruta}:{patron}")
        self.assertEqual(hallazgos, [])

    def test_trazabilidad_cadena(self):
        p = perfil()
        repo = MemoriaRepositorio()
        res = resultado_valido(p)
        fila = repo.persistir_resultado(res, trabajo_base(), p)
        cadena = repo.trazar(fila["id"])
        for clave in ("perfil_ejecucion_id", "analisis_id", "reporte_id",
                      "evidencias", "agregacion", "estado"):
            self.assertIsNotNone(cadena[clave], f"trazabilidad: {clave} nulo")

    def test_version_sin_bump(self):
        import tomllib

        for rel in (os.path.join("packages", "pixelguard", "pyproject.toml"),
                    os.path.join("services", "worker", "pyproject.toml")):
            with open(os.path.join(RAIZ, rel), "rb") as fh:
                datos = tomllib.load(fh)
            self.assertEqual(datos["project"]["version"], "0.0.0",
                             f"{rel}: sin bump en este CA (scaffolding)")


class TestFronteraNegativosWorker(unittest.TestCase):
    def test_validacion_rechaza_campo_extra(self):
        p = perfil()
        res = resultado_valido(p)
        res["campo_fantasma"] = "x"
        with self.assertRaises(ResultadoRechazado):
            validar_resultado(res, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)

    def test_validacion_rechaza_artefacto_invalido(self):
        p = perfil()
        res = resultado_valido(p)
        res["artefactos"] = [dict(
            evidencia_id=EV1, tipo="miniatura", ruta_storage="no/valida.jpg",
            sha256="z" * 64, mime="image/jpeg", tamano_bytes=10,
            ancho_px=8, alto_px=8, modelo_id=None, regiones_redactadas=None,
        )]
        with self.assertRaises(ResultadoRechazado):
            validar_resultado(res, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)
        # Derivada con campo interno tampoco es contractual.
        res2 = resultado_valido(p)
        almacen = AlmacenDerivadas()
        almacen.registrar_acceso(EV1, "analisis")
        arte = almacen.escribir_derivada(EV1, "miniatura", b"\x89PNG" + bytes(16))
        arte_interno = dict(arte, derivada_de=EV1)
        res2["artefactos"] = [arte_interno]
        with self.assertRaises(ResultadoRechazado):
            validar_resultado(res2, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)

    def test_invalido_no_invoca_persistencia(self):
        p = perfil()
        res = resultado_valido(p)
        res["version"] = 2
        llamadas: dict = {}

        def _persistir_no_debe_correr(_res, _trab, _perf):
            llamadas["persistio"] = True
            raise AssertionError("persistencia invocada con resultado inválido")

        deps = {
            "tomar_analisis": lambda: trabajo_base(),
            "perfil_por_id": lambda _pid: p,
            "registrar_acceso": lambda _eid, _mot: None,
            "descargar_origen": lambda ids: [b"\x89PNG" + bytes(8) for _ in ids],
            "buscar_vecinos": lambda _ids: [],
            "llamar_pixelguard": lambda _o, _v, _pf: res,
            "persistir": _persistir_no_debe_correr,
            "completar": lambda aid: llamadas.setdefault("completado", aid),
            "reintentar": lambda aid, cod, msg: llamadas.update(
                accion="reintentar_analisis", codigo=cod, mensaje=msg),
            "marcar_incompleto": lambda aid, cod, msg: llamadas.update(
                accion="marcar_analisis_incompleto", codigo=cod, mensaje=msg),
            "latir": lambda _aid: None,
        }
        decision = procesar_corrida(deps)
        self.assertNotIn("persistio", llamadas)
        self.assertEqual(llamadas.get("accion"), "reintentar_analisis")
        self.assertNotEqual(decision.accion, "completar")

    def test_persistir_directo_rechaza_invalido(self):
        from qtpillo_worker.adaptadores.persistencia import (
            validar_previo_a_escribir,
        )

        p = perfil()
        repo = MemoriaRepositorio()
        res = resultado_valido(p)
        res["agregacion"] = dict(res["agregacion"], metodo="promedio")
        with self.assertRaises(Exception):
            validar_previo_a_escribir(res)
        with self.assertRaises(Exception):
            repo.persistir_resultado(res, trabajo_base(), p)
        self.assertEqual(repo.tablas["scores"], [])

    def test_perfil_incompleto_rechazado(self):
        from test_frontera_contractual import perfil_valido

        from qtpillo_pixelguard.perfil import PerfilInvalido, cargar_perfil

        for mutar in (
            lambda d: d["pipeline"].pop("compuertas"),
            lambda d: d["pipeline"].pop("familias_obligatorias"),
            lambda d: d.pop("modelos"),
            lambda d: d.pop("calibrado"),
        ):
            bruto = perfil_valido()
            mutar(bruto)
            with self.assertRaises(PerfilInvalido):
                cargar_perfil(bruto)


class TestFallidaMotivo(unittest.TestCase):
    def _resultado_con_fallida(self, p, motivo="error_modelo"):
        from qtpillo_pixelguard.pipeline import ejecutar_pipeline
        from qtpillo_pixelguard.score import calcular_evidencia

        meds = mediciones_evidencia()
        for med in meds:
            if med["clave"] == "osm_coherente":
                med["estado"] = "fallida"
                med["motivo_omision"] = motivo
                med["valor"] = None
                med["valor_bool"] = None
                med["confianza"] = None
        calc = [calcular_evidencia(EV1, meds, p)]
        etapas = ejecutar_pipeline(p, {e: (lambda: {}) for e in p.pipeline_etapas})
        return construir_resultado(p, calc, etapas)

    def test_fallida_valida_con_motivo_aceptada(self):
        p = perfil()
        res = self._resultado_con_fallida(p, motivo="error_modelo")
        validar_resultado(res, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)

    def test_fallida_motivo_nulo_rechazada_validacion(self):
        p = perfil()
        res = resultado_valido(p)
        for s in res["evidencias"][0]["senales"]:
            if s["clave"] == "osm_coherente":
                s["estado_evaluacion"] = "fallida"
                s["motivo_omision"] = None
                s["puntaje"] = None
                s["valor"] = None
                s["valor_bool"] = None
                s["peso"] = 0.0
                s["contribucion"] = 0.0
                s["penalizacion"] = 0.0
        with self.assertRaises(ResultadoRechazado):
            validar_resultado(res, p, analisis_id=ANALISIS_ID, reporte_id=REPORTE_ID)

    def test_fallida_motivo_nulo_rechazada_persistencia_directa_sin_scores(self):
        p = perfil()
        repo = MemoriaRepositorio()
        res = resultado_valido(p)
        for s in res["evidencias"][0]["senales"]:
            if s["clave"] == "osm_coherente":
                s["estado_evaluacion"] = "fallida"
                s["motivo_omision"] = None
                s["puntaje"] = None
                s["valor"] = None
                s["valor_bool"] = None
                s["peso"] = 0.0
                s["contribucion"] = 0.0
                s["penalizacion"] = 0.0
        with self.assertRaises(Exception):
            repo.persistir_resultado(res, trabajo_base(), p)
        self.assertEqual(repo.tablas["scores"], [])


if __name__ == "__main__":
    unittest.main()
