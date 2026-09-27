import io
import unittest
from contextlib import redirect_stderr, redirect_stdout

from qtpillo_worker.config import ConfiguracionInvalida, cargar_configuracion
from qtpillo_worker.adaptadores.postgres import PostgresWorker
from qtpillo_worker.__main__ import comprobar_dinov2_listo


class TestConfig(unittest.TestCase):
    def setUp(self):
        self.env = {"QTPILLO_WORKER_ID": "worker-1", "QTPILLO_DATABASE_URL": "postgres://db",
                    "SUPABASE_URL": "https://storage.test", "SUPABASE_SERVICE_ROLE_KEY": "secret",
                    "DINOV2_MODELO_DIR": "/var/lib/qtpillo/dinov2-base-f9e44c8"}

    def test_config_no_expone_secretos(self):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(out):
            cfg = cargar_configuracion(self.env)
        self.assertNotIn("secret", repr(cfg))

    def test_rechaza_faltante_y_limite(self):
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion({k: v for k, v in self.env.items() if k != "QTPILLO_DATABASE_URL"})
        self.env["WORKER_HEARTBEAT_INTERVAL_S"] = "600"
        with self.assertRaises(ConfiguracionInvalida):
            cargar_configuracion(self.env)

    def test_produccion_exige_snapshot_dinov2(self):
        env = {k: v for k, v in self.env.items() if k != "DINOV2_MODELO_DIR"}
        with self.assertRaisesRegex(ConfiguracionInvalida, "DINOV2_MODELO_DIR"):
            cargar_configuracion(env)

    def test_readiness_usa_directorio_dinov2_de_configuracion(self):
        config = type("Config", (), {"dinov2_modelo_dir": "/srv/dinov2"})()
        observado = []

        import qtpillo_worker.__main__ as entrypoint
        original = entrypoint.validar_snapshot
        try:
            entrypoint.validar_snapshot = lambda path: observado.append(path) or {"revision": "ok"}
            self.assertTrue(comprobar_dinov2_listo(config, lambda _ctx: {}))
        finally:
            entrypoint.validar_snapshot = original
        self.assertEqual(observado, ["/srv/dinov2"])

    def test_config_expone_version_dataset(self):
        cfg = cargar_configuracion(dict(self.env, DATASET_VERSION_INICIAL="ds-2026-09-v1"))
        self.assertEqual(cfg.dataset_version_inicial, "ds-2026-09-v1")

    def test_config_sin_version_dataset_queda_vacia(self):
        # Fail-closed: sin DATASET_VERSION_INICIAL no se inventa una versión.
        self.assertEqual(cargar_configuracion(self.env).dataset_version_inicial, "")


class _Cursor:
    description = [("analisis_id",), ("intento",)]
    def __init__(self): self.executed = None
    def execute(self, sql, params): self.executed = (sql, params)
    def fetchone(self): return ("id", 1)
    def __enter__(self): return self
    def __exit__(self, *args): pass


class _Connection:
    def __init__(self): self.cursor_obj = _Cursor()
    def cursor(self): return self.cursor_obj
    def commit(self): pass
    def __enter__(self): return self
    def __exit__(self, *args): pass


class TestPostgres(unittest.TestCase):
    def test_rpc_parametrizada(self):
        connection = _Connection()
        pg = PostgresWorker("postgres://ignored", connect=lambda _url: connection)
        self.assertEqual(pg.tomar_analisis("worker"), {"analisis_id": "id", "intento": 1})
        sql, params = connection.cursor_obj.executed
        self.assertIn("%s", sql)
        self.assertEqual(params, ("worker",))

    def test_rpcs_de_splicing_parametrizadas(self):
        """CA9: el worker solo invoca las RPCs de gobierno por nombre."""
        connection = _Connection()
        pg = PostgresWorker("postgres://ignored", connect=lambda _url: connection)
        reserva = pg.reservar_transferencia_splicing(
            "ds-2026-09-v1", "turbolens", "benchmark", None, "turbolens",
            "model", "rev", "prompt", 0.0, ["imagen_original"],
        )
        self.assertEqual(reserva, "id")
        sql, params = connection.cursor_obj.executed
        self.assertIn("public.reservar_transferencia_splicing", sql)
        self.assertEqual(params[1], "turbolens")
        self.assertTrue(pg.transferencias_splicing_abiertas("ds-2026-09-v1"))
        self.assertIn("public.transferencias_splicing_abiertas",
                      connection.cursor_obj.executed[0])
        self.assertTrue(pg.consultar_aceptacion_proveedor_splicing(
            "turbolens", "model", "rev", "prompt"))
        pg.cerrar_transferencia_splicing("id", "exito", 10, 0.0, True)
        self.assertIn("public.cerrar_transferencia_splicing",
                      connection.cursor_obj.executed[0])


class TestProductorIAGeneradaConfigurado(unittest.TestCase):
    """CA8: la fábrica resuelve el productor remoto sin abrir red por omisión."""

    def _perfil(self, modo: str):
        from types import SimpleNamespace
        from qtpillo_pixelguard.contratos import ProductorDeclaracion

        declaracion = ProductorDeclaracion(
            productor_id="ia_generada_remota_shadow",
            modelo_id="22222222-2222-4222-8222-222222222222",
            modelo_clave="innti-dev",
            senales_esperadas=("ia_generada_prob",),
            timeout_ms=30000,
            insumos=("original",),
        )
        return SimpleNamespace(
            recaptura=None,
            ia_generada={
                "modo": modo, "servicio": "innti-dev",
                "revision_autorizada": "innti-dev+prompt:ia-generada.v2",
                "prompt_version": "ia-generada.v2",
                "timeout_ms_por_evidencia": 10000, "timeout_ms_corrida": 30000,
            },
            productores_por_etapa={"ia_generada": (declaracion,)},
        )

    def test_sin_gobierno_inyectado_queda_desactivado(self):
        from qtpillo_worker.adaptadores.inferencia.productores import (
            construir_productores_por_etapa,
        )

        ejecutores = construir_productores_por_etapa(self._perfil("shadow"))
        callable_ = ejecutores["ia_generada"][0].callable
        salida = callable_({"e1": {"original": b"PNG"}})
        medicion = salida["mediciones_por_evidencia"]["e1"][0]
        self.assertEqual(medicion["estado"], "omitida")

    def test_con_gobierno_emite_senal_shadow(self):
        from io import BytesIO

        from PIL import Image

        from qtpillo_worker.adaptadores.inferencia.productores import (
            construir_productores_por_etapa,
        )
        from qtpillo_worker.adaptadores.inferencia.ia_generada import GobiernoIA

        buffer = BytesIO()
        Image.new("RGB", (8, 8), (1, 2, 3)).save(buffer, format="PNG")
        gobierno = GobiernoIA(
            autorizacion=lambda: {
                "autorizado": True, "destino_base_url": "https://litellm.quipux.com/v1",
                "retencion_modo": "zdr_contrato", "retencion_dias": 0,
                "retencion_vigencia": "2026-12-31"},
            aceptacion=lambda *_a: True,
            reservar=lambda **_k: "tx-1",
            cerrar=lambda *_a: None,
            consultar_cache=lambda *_a: None,
            fijar_cache=lambda *_a: None,
        )
        ejecutores = construir_productores_por_etapa(
            self._perfil("shadow"),
            proveedores_ia={"gobierno": gobierno, "api_key": "k"},
        )
        callable_ = ejecutores["ia_generada"][0].callable
        self.assertIsNotNone(callable_)

    def test_modo_desactivado_publica_omitida(self):
        from qtpillo_worker.adaptadores.inferencia.productores import (
            construir_productores_por_etapa,
        )

        ejecutores = construir_productores_por_etapa(self._perfil("desactivado"))
        salida = ejecutores["ia_generada"][0].callable({"e1": {}})
        self.assertEqual(
            salida["mediciones_por_evidencia"]["e1"][0]["estado"], "omitida")

    def test_runtime_wiring_resuelve_adaptador_remoto(self):
        """El entrypoint productivo pasa `proveedores_ia`: no queda desactivado."""
        from qtpillo_worker.config import ConfiguracionProveedoresRemotos
        from qtpillo_worker.composicion import construir_productores_configurados
        from qtpillo_worker.__main__ import construir_proveedores_ia
        from qtpillo_worker.adaptadores.inferencia.ia_generada import IAGeneradaRemota

        class _PostgresFalso:
            pass

        config = type("Config", (), {"dinov2_modelo_dir": None})()
        proveedores = construir_proveedores_ia(
            _PostgresFalso(), config,
            configuracion_remota=ConfiguracionProveedoresRemotos(innti_dev_api_key="k"),
        )
        ejecutores = construir_productores_configurados(
            self._perfil("shadow"), registro=None, configuracion_worker=config,
            proveedores_ia=proveedores,
        )
        self.assertIsInstance(
            ejecutores["ia_generada"][0].callable, IAGeneradaRemota)

    def test_runtime_wiring_ata_la_clave_de_innti_a_su_gateway(self):
        """La clave del runtime es la de innti-dev y solo viaja a los hosts de su gateway."""
        from qtpillo_worker.__main__ import construir_proveedores_ia
        from qtpillo_worker.composicion import construir_productores_configurados
        from qtpillo_worker.config import (
            HOSTS_APROBADOS_INNTI_DEV,
            ConfiguracionProveedoresRemotos,
        )

        class _PostgresFalso:
            pass

        config = type("Config", (), {"dinov2_modelo_dir": None})()
        proveedores = construir_proveedores_ia(
            _PostgresFalso(), config,
            configuracion_remota=ConfiguracionProveedoresRemotos(
                innti_dev_api_key="k", opencode_go_api_key="otra"),
        )
        self.assertEqual(proveedores["hosts_aprobados"], HOSTS_APROBADOS_INNTI_DEV)
        self.assertEqual(HOSTS_APROBADOS_INNTI_DEV, frozenset({"litellm.quipux.com"}))
        ejecutores = construir_productores_configurados(
            self._perfil("shadow"), registro=None, configuracion_worker=config,
            proveedores_ia=proveedores,
        )
        adaptador = ejecutores["ia_generada"][0].callable
        self.assertEqual(adaptador.hosts_aprobados, frozenset({"litellm.quipux.com"}))
        self.assertTrue(adaptador.destino_aprobado("https://litellm.quipux.com/v1"))
        self.assertFalse(adaptador.destino_aprobado("https://opencode.ai/zen/go/v1"))
        self.assertFalse(adaptador.destino_aprobado("https://api.innti.dev"))

    def test_runtime_wiring_sin_api_key_sigue_fail_closed(self):
        from qtpillo_worker.config import ConfiguracionProveedoresRemotos
        from qtpillo_worker.composicion import construir_productores_configurados
        from qtpillo_worker.__main__ import construir_proveedores_ia
        from qtpillo_worker.adaptadores.inferencia.ia_generada import IAGeneradaRemota

        class _PostgresFalso:
            pass

        config = type("Config", (), {"dinov2_modelo_dir": None})()
        proveedores = construir_proveedores_ia(
            _PostgresFalso(), config,
            configuracion_remota=ConfiguracionProveedoresRemotos(innti_dev_api_key=""),
        )
        ejecutores = construir_productores_configurados(
            self._perfil("shadow"), registro=None, configuracion_worker=config,
            proveedores_ia=proveedores,
        )
        # El adapter existe (no la función desactivada), pero sin clave el
        # productor no está configurado y no abre red.
        adaptador = ejecutores["ia_generada"][0].callable
        self.assertIsInstance(adaptador, IAGeneradaRemota)
        self.assertFalse(adaptador.configurado)

    def test_runtime_wiring_resuelve_version_dataset(self):
        """`DATASET_VERSION_INICIAL` llega al adapter como `version_dataset`."""
        from qtpillo_worker.config import ConfiguracionProveedoresRemotos
        from qtpillo_worker.composicion import construir_productores_configurados
        from qtpillo_worker.__main__ import construir_proveedores_ia

        class _PostgresFalso:
            pass

        config = type("Config", (), {
            "dinov2_modelo_dir": None,
            "dataset_version_inicial": "ds-2026-09-v1",
        })()
        proveedores = construir_proveedores_ia(
            _PostgresFalso(), config,
            configuracion_remota=ConfiguracionProveedoresRemotos(innti_dev_api_key="k"),
        )
        self.assertEqual(proveedores["version_dataset"], "ds-2026-09-v1")
        ejecutores = construir_productores_configurados(
            self._perfil("shadow"), registro=None, configuracion_worker=config,
            proveedores_ia=proveedores,
        )
        self.assertEqual(
            ejecutores["ia_generada"][0].callable.version_dataset, "ds-2026-09-v1")

    def test_runtime_wiring_sin_version_dataset_es_fail_closed(self):
        from qtpillo_worker.config import ConfiguracionProveedoresRemotos
        from qtpillo_worker.__main__ import construir_proveedores_ia

        class _PostgresFalso:
            pass

        # Sin el atributo (o vacío) la reserva no puede armar su `version_id`.
        config = type("Config", (), {"dinov2_modelo_dir": None})()
        proveedores = construir_proveedores_ia(
            _PostgresFalso(), config,
            configuracion_remota=ConfiguracionProveedoresRemotos(innti_dev_api_key="k"),
        )
        self.assertIsNone(proveedores["version_dataset"])
