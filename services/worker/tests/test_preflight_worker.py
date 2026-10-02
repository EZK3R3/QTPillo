"""Readiness de la redacción y modo `--preflight` del worker.

Sin red, sin base y sin pesos reales: runtime, JIT y manifiesto son sintéticos en
un directorio temporal. El preflight nunca toma trabajo de la cola.
"""

import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
import uuid
from contextlib import contextmanager, redirect_stdout
from unittest import mock

import qtpillo_worker.__main__ as entrypoint
from qtpillo_worker.adaptadores.inferencia.neurocnt_vlm import PROMPT_VERSION_NEUROCNT_VLM
from qtpillo_worker.adaptadores.inferencia.neuralmask_disponibilidad import (
    NeuralMaskNoDisponible,
    comprobar_neuralmask,
)

_CLAVES_NEURALMASK = (
    "EGOBLUR_RUNTIME_DIR", "EGOBLUR_RUNTIME_PYTHON", "MODELOS_DIR",
    "NEURALMASK_EGOBLUR_ROSTRO_JIT", "NEURALMASK_EGOBLUR_PLACA_JIT",
    "NEURALMASK_EGOBLUR_FACE_PESOS", "NEURALMASK_EGOBLUR_PLATE_PESOS",
    "NEURALMASK_EGOBLUR_MANIFIESTO", "NEURALMASK_EGOBLUR_VERSION",
    "NEURALMASK_EGOBLUR_BACKEND", "NEURALMASK_BACKEND",
    "NEURALMASK_EGOBLUR_TIMEOUT_MS", "NEURALMASK_TIMEOUT_MS",
)


@contextmanager
def _entorno(**valores):
    anterior = dict(os.environ)
    for clave in _CLAVES_NEURALMASK:
        os.environ.pop(clave, None)
    os.environ.update(valores)
    try:
        yield
    finally:
        os.environ.clear()
        os.environ.update(anterior)


def _manifiesto(sha_r, tam_r, sha_p, tam_p):
    def artefacto(funcion, sha, tam):
        return {
            "funcion": funcion, "version": "gen2", "formato": "jit",
            "origen": {"tipo": "oficial", "fuente": "prueba", "evidencia": "acta sintetica",
                       "verificada": True},
            "url_directa": f"file:///tmp/{funcion}.jit",
            "tamano_bytes": tam, "sha256": sha,
            "licencia": {"spdx": "Apache-2.0", "evidencia_url": "LICENSE", "verificada": True},
            "runtime": {"nombre": "egoblur-jit"},
        }

    return {"version_conjunto": "gen2",
            "artefactos": [artefacto("rostro", sha_r, tam_r), artefacto("placa", sha_p, tam_p)]}


class _Instalacion:
    """Runtime, par JIT y manifiesto sintéticos en un directorio temporal."""

    def __init__(self, *, pesos=True, manifiesto_apto=True, sha_alterado=False):
        self._tmp = tempfile.TemporaryDirectory()
        base = self._tmp.name
        self.runtime_dir = os.path.join(base, "runtime")
        os.makedirs(self.runtime_dir)
        for nombre in ("infer.py", "check.py"):
            with open(os.path.join(self.runtime_dir, nombre), "w", encoding="utf-8") as fh:
                fh.write("# entrypoint sintetico\n")
        self.rostro = os.path.join(base, "egoblur-gen2-rostro.jit")
        self.placa = os.path.join(base, "egoblur-gen2-placa.jit")
        contenidos = {self.rostro: b"jit-rostro-sintetico", self.placa: b"jit-placa-sintetico"}
        if pesos:
            for ruta, contenido in contenidos.items():
                with open(ruta, "wb") as fh:
                    fh.write(contenido)
        sha = {ruta: hashlib.sha256(c).hexdigest() for ruta, c in contenidos.items()}
        if sha_alterado:
            sha[self.rostro] = "0" * 64
        documento = (_manifiesto(sha[self.rostro], len(contenidos[self.rostro]),
                                 sha[self.placa], len(contenidos[self.placa]))
                     if manifiesto_apto else
                     _manifiesto(None, None, None, None))
        self.manifiesto = os.path.join(base, "MANIFIESTO.local.json")
        with open(self.manifiesto, "w", encoding="utf-8") as fh:
            json.dump(documento, fh)

    def entorno(self, **extra):
        valores = {
            "EGOBLUR_RUNTIME_DIR": self.runtime_dir,
            "EGOBLUR_RUNTIME_PYTHON": sys.executable,
            "NEURALMASK_EGOBLUR_ROSTRO_JIT": self.rostro,
            "NEURALMASK_EGOBLUR_PLACA_JIT": self.placa,
            "NEURALMASK_EGOBLUR_MANIFIESTO": self.manifiesto,
        }
        valores.update(extra)
        return _entorno(**valores)

    def cerrar(self):
        self._tmp.cleanup()


_VERSIONES = {"python": "3.12.14", "egoblur": "2.0.1", "torch": "2.9.1+cpu",
              "torchvision": "0.24.1"}


class TestComprobarNeuralMask(unittest.TestCase):
    def _fase(self, **kwargs):
        with self.assertRaises(NeuralMaskNoDisponible) as ctx:
            comprobar_neuralmask(**kwargs)
        return ctx.exception

    def test_sin_runtime(self):
        with _entorno():
            exc = self._fase()
        self.assertEqual((exc.fase, exc.codigo), ("runtime", "neuralmask_runtime_no_disponible"))
        self.assertEqual(str(exc), exc.codigo)

    def test_backend_distinto_es_configuracion(self):
        instalacion = _Instalacion()
        try:
            with instalacion.entorno(NEURALMASK_BACKEND="otro"):
                exc = self._fase()
        finally:
            instalacion.cerrar()
        self.assertEqual(exc.codigo, "neuralmask_configuracion_invalida")

    def test_sin_pesos(self):
        instalacion = _Instalacion(pesos=False)
        try:
            with instalacion.entorno():
                exc = self._fase()
        finally:
            instalacion.cerrar()
        self.assertEqual((exc.fase, exc.codigo), ("pesos", "neuralmask_pesos_ausentes"))

    def test_manifiesto_no_apto(self):
        instalacion = _Instalacion(manifiesto_apto=False)
        try:
            with instalacion.entorno():
                exc = self._fase()
        finally:
            instalacion.cerrar()
        self.assertEqual((exc.fase, exc.codigo), ("manifiesto", "neuralmask_manifiesto_no_apto"))

    def test_barata_lista_sin_ejecutar_el_runtime(self):
        instalacion = _Instalacion()
        try:
            with instalacion.entorno(), mock.patch(
                    "neuralmask.egoblur_frontera_aislada.verificar_runtime",
                    side_effect=AssertionError("la sonda barata no ejecuta check.py")):
                informe = comprobar_neuralmask()
        finally:
            instalacion.cerrar()
        self.assertEqual(informe, {"ok": True, "fase": "lista", "profundo": False})

    def test_profunda_verifica_versiones_e_identidad(self):
        instalacion = _Instalacion()
        try:
            with instalacion.entorno(), mock.patch(
                    "neuralmask.egoblur_frontera_aislada.verificar_runtime",
                    return_value=dict(_VERSIONES)) as verificar:
                informe = comprobar_neuralmask(profundo=True)
        finally:
            instalacion.cerrar()
        self.assertTrue(informe["ok"])
        self.assertEqual(informe["runtime"], _VERSIONES)
        self.assertEqual(verificar.call_args.args[1], 15000)

    def test_profunda_detecta_pesos_que_no_verifican(self):
        instalacion = _Instalacion(sha_alterado=True)
        try:
            with instalacion.entorno(), mock.patch(
                    "neuralmask.egoblur_frontera_aislada.verificar_runtime",
                    return_value=dict(_VERSIONES)):
                exc = self._fase(profundo=True)
        finally:
            instalacion.cerrar()
        self.assertEqual((exc.fase, exc.codigo), ("identidad", "neuralmask_pesos_no_verifican"))

    def test_profunda_timeout_y_runtime_incompatible(self):
        from neuralmask.redaccion import NeuralMaskError

        casos = (("TIMEOUT", "neuralmask_timeout"),
                 ("MODELO_NO_DISPONIBLE", "neuralmask_runtime_incompatible"))
        for codigo_frontera, esperado in casos:
            with self.subTest(codigo=codigo_frontera):
                instalacion = _Instalacion()
                try:
                    with instalacion.entorno(), mock.patch(
                            "neuralmask.egoblur_frontera_aislada.verificar_runtime",
                            side_effect=NeuralMaskError(codigo_frontera, True, "ref")):
                        exc = self._fase(profundo=True)
                finally:
                    instalacion.cerrar()
                self.assertEqual((exc.fase, exc.codigo), ("versiones", esperado))


class TestReadinessNeuralMask(unittest.TestCase):
    def test_coordinador_de_arnes_no_exige_egoblur(self):
        with _entorno():
            self.assertTrue(entrypoint.comprobar_neuralmask_listo(lambda *a, **k: {}))

    def test_coordinador_productivo_sin_egoblur_no_esta_listo(self):
        with _entorno(), self.assertRaises(NeuralMaskNoDisponible):
            entrypoint.comprobar_neuralmask_listo()

    def test_coordinador_no_invocable(self):
        self.assertFalse(entrypoint.comprobar_neuralmask_listo(object()))

    def test_runtime_no_toma_trabajo_sin_redaccion(self):
        from qtpillo_worker.config import ConfiguracionWorker
        from qtpillo_worker.runtime import WorkerRuntime

        tomados = []
        runtime = WorkerRuntime(ConfiguracionWorker("w", "db", "url", "key", poll_interval_s=0.001), {
            "comprobar_neuralmask": entrypoint.comprobar_neuralmask_listo,
            "tomar_analisis": lambda: tomados.append(1),
        })
        with _entorno(), self.assertLogs("qtpillo_worker.runtime", level="WARNING") as captura:
            self.assertIsNone(runtime.run_once())
        self.assertEqual(tomados, [])
        self.assertFalse(runtime.readiness())
        self.assertIn("neuralmask_runtime_no_disponible", captura.records[0].getMessage())


class TestDinoV2Readiness(unittest.TestCase):
    def test_valida_el_snapshot_una_vez_por_directorio(self):
        config = type("Config", (), {"dinov2_modelo_dir": f"/srv/dinov2-{uuid.uuid4()}"})()
        with mock.patch.object(entrypoint, "validar_snapshot", return_value={"revision": "ok"}) as validar:
            self.assertTrue(entrypoint.comprobar_dinov2_listo(config, lambda _ctx: {}))
            self.assertTrue(entrypoint.comprobar_dinov2_listo(config, lambda _ctx: {}))
        self.assertEqual(validar.call_count, 1)

    def test_sin_adaptador_no_valida(self):
        config = type("Config", (), {"dinov2_modelo_dir": f"/srv/dinov2-{uuid.uuid4()}"})()
        with mock.patch.object(entrypoint, "validar_snapshot") as validar:
            self.assertFalse(entrypoint.comprobar_dinov2_listo(config, None))
        validar.assert_not_called()


class TestNeuroCNTReadiness(unittest.TestCase):
    _VLM = "ca65cb1e-a3bd-423d-9aee-73aca761d3b4"
    _EVALUADOR = "c7391f19-1bb5-4590-b4db-9fe7596a5e9f"

    def _configs(self, *, vlm=True, evaluador=True, vlm_id=None, evaluador_id=None):
        from types import SimpleNamespace

        return (SimpleNamespace(habilitado=vlm, modelo_id=vlm_id or self._VLM),
                SimpleNamespace(habilitado=evaluador, modelo_id=evaluador_id or self._EVALUADOR))

    def _repositorio(self, **cambios):
        identidades = {
            entrypoint.CLAVE_MODELO_NEUROCNT_VLM: {
                "id": uuid.UUID(self._VLM), "activo": True, "tipo": "vlm",
                "prompt_version": PROMPT_VERSION_NEUROCNT_VLM},
            entrypoint.CLAVE_MODELO_NEUROCNT_EVALUADOR: {
                "id": uuid.UUID(self._EVALUADOR), "activo": True, "tipo": "llm",
                "prompt_version": entrypoint.PROMPT_VERSION_NEUROCNT_EVALUADOR},
        }
        for clave, campos in cambios.items():
            identidades[clave] = dict(identidades[clave], **campos)
        return mock.Mock(identidad_modelo=mock.Mock(side_effect=identidades.get))

    def test_fronteras_habilitadas_con_identidad_coherente(self):
        repositorio = self._repositorio()
        self.assertTrue(entrypoint.comprobar_neurocnt_listo(repositorio, *self._configs()))
        self.assertEqual(repositorio.identidad_modelo.call_count, 2)

    def test_uuid_configurado_de_otra_base_no_esta_listo(self):
        for configs in (self._configs(vlm_id=str(uuid.uuid4())),
                        self._configs(evaluador_id=str(uuid.uuid4()))):
            with self.subTest():
                self.assertFalse(entrypoint.comprobar_neurocnt_listo(self._repositorio(), *configs))

    def test_uuid_en_mayusculas_es_el_mismo(self):
        configs = self._configs(vlm_id=self._VLM.upper())
        self.assertTrue(entrypoint.comprobar_neurocnt_listo(self._repositorio(), *configs))

    def test_identidad_inactiva_o_de_otra_version(self):
        clave = entrypoint.CLAVE_MODELO_NEUROCNT_EVALUADOR
        for cambios in ({"activo": False}, {"prompt_version": "otra.v9"}, {"tipo": "vlm"}):
            with self.subTest(**{k: str(v) for k, v in cambios.items()}):
                repositorio = self._repositorio(**{clave: cambios})
                self.assertFalse(entrypoint.comprobar_neurocnt_listo(repositorio, *self._configs()))

    def test_fronteras_apagadas_no_consultan_la_base(self):
        repositorio = self._repositorio()
        self.assertTrue(entrypoint.comprobar_neurocnt_listo(
            repositorio, *self._configs(vlm=False, evaluador=False)))
        repositorio.identidad_modelo.assert_not_called()

    def test_base_caida_no_esta_listo(self):
        repositorio = mock.Mock(identidad_modelo=mock.Mock(side_effect=RuntimeError("sin base")))
        self.assertFalse(entrypoint.comprobar_neurocnt_listo(repositorio, *self._configs()))


_PROVEEDORES_IA = {"api_key": "clave-ia", "version_dataset": "ds-2026-09-v3",
                   "hosts_aprobados": frozenset({"litellm.quipux.com"})}


class TestDiagnosticarIAGenerada(unittest.TestCase):
    """Preflight informativo del productor shadow: solo lectura y sin secretos."""

    def _postgres(self, *, modo="shadow", autorizado=True,
                  destino="https://litellm.quipux.com/v1", aceptada=True, falla=False):
        from types import SimpleNamespace

        postgres = mock.Mock()
        postgres.perfil_vigente.return_value = SimpleNamespace(ia_generada={
            "modo": modo, "servicio": "innti-dev",
            "revision_autorizada": "innti-dev+prompt:ia-generada.v2",
            "prompt_version": "ia-generada.v2",
        })
        if falla:
            postgres.consultar_autorizacion_proveedor_ia_generada.side_effect = RuntimeError(
                "postgresql://usuario:secreto@db.ejemplo/postgres")
        else:
            postgres.consultar_autorizacion_proveedor_ia_generada.return_value = {
                "autorizado": autorizado, "destino_base_url": destino}
        postgres.consultar_aceptacion_proveedor_ia_generada.return_value = aceptada
        return postgres

    def test_activo_con_gobierno_completo(self):
        postgres = self._postgres()
        informe = entrypoint.diagnosticar_ia_generada(postgres, _PROVEEDORES_IA)
        self.assertTrue(informe["activo"])
        self.assertEqual(informe["modo"], "shadow")
        self.assertEqual(informe["revision"], "innti-dev+prompt:ia-generada.v2")
        postgres.consultar_aceptacion_proveedor_ia_generada.assert_called_once_with(
            "innti-dev", "innti-dev", "innti-dev+prompt:ia-generada.v2", "ia-generada.v2")
        serializado = json.dumps(informe)
        for secreto in ("clave-ia", "litellm.quipux.com"):
            self.assertNotIn(secreto, serializado)

    def test_destino_fuera_de_la_allowlist_no_esta_activo(self):
        for destino in ("https://api.innti.dev", "https://opencode.ai/zen/go/v1"):
            with self.subTest(destino=destino):
                informe = entrypoint.diagnosticar_ia_generada(
                    self._postgres(destino=destino), _PROVEEDORES_IA)
                self.assertFalse(informe["activo"])
                self.assertFalse(informe["destino_aprobado"])
                self.assertTrue(informe["autorizado"])

    def test_cada_requisito_faltante_desactiva(self):
        casos = (
            (self._postgres(autorizado=False), _PROVEEDORES_IA, "autorizado"),
            (self._postgres(aceptada=False), _PROVEEDORES_IA, "aceptacion_vigente"),
            (self._postgres(), dict(_PROVEEDORES_IA, api_key=""), "clave_configurada"),
            (self._postgres(), dict(_PROVEEDORES_IA, version_dataset=None),
             "version_dataset_configurada"),
        )
        for postgres, proveedores, requisito in casos:
            with self.subTest(requisito=requisito):
                informe = entrypoint.diagnosticar_ia_generada(postgres, proveedores)
                self.assertFalse(informe["activo"])
                self.assertFalse(informe[requisito])

    def test_modo_desactivado_no_consulta_el_gobierno(self):
        postgres = self._postgres(modo="desactivado")
        informe = entrypoint.diagnosticar_ia_generada(postgres, _PROVEEDORES_IA)
        self.assertEqual(informe, {"activo": False, "modo": "desactivado"})
        postgres.consultar_autorizacion_proveedor_ia_generada.assert_not_called()

    def test_error_de_base_sin_mensaje_crudo(self):
        informe = entrypoint.diagnosticar_ia_generada(self._postgres(falla=True), _PROVEEDORES_IA)
        self.assertFalse(informe["activo"])
        self.assertIn("clase=RuntimeError", informe["causa"])
        self.assertNotIn("secreto", json.dumps(informe))


class TestDiagnosticarSondas(unittest.TestCase):
    def test_informe_sin_mensajes_crudos(self):
        def caida():
            raise RuntimeError("postgresql://usuario:secreto@db.ejemplo/postgres")

        informe = entrypoint.diagnosticar_sondas({
            "comprobar_postgres": lambda: True,
            "comprobar_storage": caida,
            "comprobar_dinov2": lambda: False,
            "comprobar_neuralmask": lambda: {"ok": True, "fase": "lista",
                                             "runtime": {"torch": "2.9.1+cpu"}, "ruta": object()},
        })
        self.assertFalse(informe["listo"])
        self.assertEqual(informe["sondas"]["postgres"], {"ok": True})
        self.assertEqual(informe["sondas"]["dinov2"], {"ok": False})
        self.assertEqual(informe["sondas"]["storage"]["ok"], False)
        self.assertIn("clase=RuntimeError", informe["sondas"]["storage"]["causa"])
        self.assertNotIn("ruta", informe["sondas"]["neuralmask"]["detalle"])
        self.assertNotIn("secreto", json.dumps(informe))

    def test_fase_de_neuralmask(self):
        def sin_pesos():
            raise NeuralMaskNoDisponible("pesos")

        informe = entrypoint.diagnosticar_sondas({"comprobar_neuralmask": sin_pesos})
        self.assertEqual(informe["sondas"]["neuralmask"]["fase"], "pesos")
        self.assertIn("codigo=neuralmask_pesos_ausentes", informe["sondas"]["neuralmask"]["causa"])


class _Cursor:
    def __init__(self, fila):
        self.fila, self.sql = fila, None

    def execute(self, sql, params=()):
        self.sql = sql

    def fetchone(self):
        return self.fila

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class _Conexion:
    def __init__(self, fila):
        self.cursor_obj = _Cursor(fila)

    def cursor(self):
        return self.cursor_obj

    def commit(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class TestPerfilVigente(unittest.TestCase):
    _FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "perfil_v10_produccion.json")

    def _postgres(self, fila):
        conexion = _Conexion(fila)
        return entrypoint.PostgresWorker("postgres://ignorada", connect=lambda _url: conexion), conexion

    def _fila_v10(self):
        with open(self._FIXTURE, encoding="utf-8") as fh:
            return dict(json.load(fh)["perfil"])

    def test_sin_perfil_vigente(self):
        postgres, conexion = self._postgres(None)
        self.assertIsNone(postgres.perfil_vigente())
        self.assertIn("antifraude.perfil_vigente()", conexion.cursor_obj.sql)

    def test_carga_el_perfil_con_pixelguard(self):
        postgres, _ = self._postgres(self._fila_v10())
        self.assertEqual(postgres.perfil_vigente().clave, "perfil-2026-09-v10")

    def test_clon_con_senal_shadow_bloqueante_se_rechaza(self):
        from qtpillo_pixelguard.contratos import PerfilInvalido

        fila = self._fila_v10()
        fila["clave"] = "perfil-2026-09-v11"
        senales = dict(fila["umbrales"]["senales"])
        senales["trufor_prob"] = dict(senales["trufor_prob"], politica="bloqueante")
        fila["umbrales"] = dict(fila["umbrales"], senales=senales)
        postgres, _ = self._postgres(fila)
        with self.assertRaises(PerfilInvalido):
            postgres.perfil_vigente()
        with self.assertRaises(entrypoint.PerfilVigenteNoUtilizable) as ctx:
            entrypoint.comprobar_perfil_vigente(postgres)
        self.assertEqual(ctx.exception.codigo, "perfil_vigente_invalido")
        self.assertIn("trufor_prob", ctx.exception.motivo)


_ENV_PREFLIGHT = {
    "QTPILLO_WORKER_ID": "worker-preflight-prueba",
    "QTPILLO_DATABASE_URL": "postgresql://qtpillo_worker:clave-db-prueba@127.0.0.1:1/postgres",
    "SUPABASE_URL": "http://127.0.0.1:1",
    "SUPABASE_SERVICE_ROLE_KEY": "clave-servicio-prueba",
    "QTPILLO_ENTORNO": "desarrollo",
}


class TestPreflight(unittest.TestCase):
    def _correr(self, argv, perfil_vigente=None, **extra_env):
        salida = io.StringIO()
        if perfil_vigente is None:
            perfil_vigente = mock.Mock(return_value=mock.Mock(clave="perfil-prueba"))
        with _entorno(**_ENV_PREFLIGHT, **extra_env), \
                mock.patch.object(entrypoint.PostgresWorker, "comprobar_disponibilidad", return_value=True), \
                mock.patch.object(entrypoint.PostgresWorker, "perfil_vigente", perfil_vigente), \
                mock.patch.object(entrypoint.PostgresWorker, "tomar_analisis",
                                  side_effect=AssertionError("el preflight no toma trabajo")), \
                mock.patch.object(entrypoint.PostgresRepositorio, "comprobar_disponibilidad", return_value=True), \
                mock.patch.object(entrypoint.SupabaseStorage, "comprobar_disponibilidad", return_value=True), \
                mock.patch.object(entrypoint, "WorkerRuntime",
                                  side_effect=AssertionError("el preflight no arranca el bucle")), \
                redirect_stdout(salida):
            codigo = entrypoint.main(argv)
        return codigo, salida.getvalue()

    def test_no_listo_sin_redaccion_ni_dinov2(self):
        codigo, salida = self._correr(["--preflight"])
        self.assertEqual(codigo, 1)
        informe = json.loads(salida)
        self.assertEqual(informe["modo"], "preflight")
        self.assertFalse(informe["listo"])
        self.assertTrue(informe["sondas"]["postgres"]["ok"])
        self.assertFalse(informe["sondas"]["dinov2"]["ok"])
        self.assertEqual(informe["sondas"]["neuralmask"]["fase"], "runtime")
        for secreto in ("clave-db-prueba", "clave-servicio-prueba", "127.0.0.1"):
            self.assertNotIn(secreto, salida)

    def test_listo_con_todas_las_sondas(self):
        dinov2 = mock.MagicMock(name="DinoV2Inferencia")
        # ffmpeg/ffprobe no están en todos los entornos de prueba: la sonda se da por lista.
        with mock.patch.object(entrypoint, "DinoV2Inferencia", return_value=dinov2), \
                mock.patch.object(entrypoint, "validar_snapshot", return_value={"revision": "ok"}), \
                mock.patch.object(entrypoint, "comprobar_ffmpeg", return_value=True), \
                mock.patch.object(entrypoint, "comprobar_neuralmask",
                                  return_value={"ok": True, "fase": "lista", "profundo": True,
                                                "runtime": dict(_VERSIONES)}) as neuralmask, \
                mock.patch.object(entrypoint, "comprobar_ffmpeg", return_value=True):
            # ffmpeg/ffprobe son binarios del host: la prueba no depende de que el runner los tenga
            # (su ausencia la cubre test_worker_clips_despacho_automatico).
            codigo, salida = self._correr(["--preflight"], DINOV2_MODELO_DIR=f"/srv/dinov2-{uuid.uuid4()}")
        self.assertEqual(codigo, 0)
        informe = json.loads(salida)
        self.assertTrue(informe["listo"])
        self.assertEqual(informe["sondas"]["neuralmask"]["detalle"]["runtime"]["torch"], "2.9.1+cpu")
        self.assertEqual(informe["sondas"]["perfil_vigente"], {"ok": True, "detalle": {"clave": "perfil-prueba"}})
        neuralmask.assert_called_once_with(profundo=True)
        # IA generada es informativa: inactiva aquí (sin gobierno legible) y `listo` sigue verdadero.
        self.assertIn("ia_generada", informe)
        self.assertFalse(informe["ia_generada"]["activo"])
        self.assertNotIn("ia_generada", informe["sondas"])

    def test_perfil_vigente_que_pixelguard_rechaza(self):
        from qtpillo_pixelguard.contratos import PerfilInvalido

        rechazo = mock.Mock(side_effect=PerfilInvalido(
            "perfil.umbrales.trufor_prob: shadow v9 requiere política no bloqueante"))
        codigo, salida = self._correr(["--preflight"], perfil_vigente=rechazo)
        self.assertEqual(codigo, 1)
        perfil = json.loads(salida)["sondas"]["perfil_vigente"]
        self.assertFalse(perfil["ok"])
        self.assertIn("codigo=perfil_vigente_invalido", perfil["causa"])
        self.assertIn("trufor_prob", perfil["motivo"])

    def test_sin_perfil_vigente(self):
        codigo, salida = self._correr(["--preflight"], perfil_vigente=mock.Mock(return_value=None))
        self.assertEqual(codigo, 1)
        self.assertIn("codigo=perfil_vigente_ausente",
                      json.loads(salida)["sondas"]["perfil_vigente"]["causa"])

    def test_ayuda(self):
        with self.assertRaises(SystemExit) as ctx, redirect_stdout(io.StringIO()) as salida:
            entrypoint.main(["--help"])
        self.assertEqual(ctx.exception.code, 0)
        self.assertIn("--preflight", salida.getvalue())


if __name__ == "__main__":
    unittest.main()
