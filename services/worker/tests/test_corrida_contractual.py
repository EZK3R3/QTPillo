"""Contrato mínimo de la corrida NeuralMask -> PixelGuard.

La prueba usa únicamente puertos falsos: no requiere Supabase, Docker, red ni
un servicio OCR. El objetivo es fijar la orquestación y el linaje, no probar
los motores en sí mismos.
"""

from __future__ import annotations

import os
import sys
import io
import unittest
from unittest import mock


AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.abspath(os.path.join(AQUI, "..", "..", ".."))
sys.path.insert(0, os.path.join(RAIZ, "services", "worker", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "src"))
sys.path.insert(0, os.path.join(RAIZ, "packages", "pixelguard", "tests"))

from qtpillo_worker.orquestacion.analisis import procesar_corrida  # noqa: E402
from qtpillo_worker.orquestacion.redaccion import coordinar_redaccion  # noqa: E402
from qtpillo_pixelguard.perfil import cargar_perfil  # noqa: E402
from test_frontera_contractual import perfil_valido  # noqa: E402
from qtpillo_pixelguard.contratos import OutcomeCorrida  # noqa: E402


MODELO_PERFIL = "11111111-1111-4111-8111-111111111111"
MODELO_FALLBACK = "22222222-2222-4222-8222-222222222222"


def perfil_e2e():
    bruto = perfil_valido(minimo_senales=1, familias_obligatorias=["metadatos"])
    # CA-pixelguard-runtime-productores-fallos: las etapas del pipeline con
    # señales esperadas en umbrales deben tener productor declarado.
    # Mantener para los tests existentes el modelo de `redaccion` legado.
    bruto["modelos"] = [
        {"etapa": etapa, "modelo_id": MODELO_PERFIL}
        for etapa in bruto["pipeline"]["etapas"]
    ]
    bruto["modelos"].append({"etapa": "redaccion", "modelo_id": MODELO_PERFIL})
    return cargar_perfil(bruto)


class FalloPersistenciaFalso(Exception):
    """Fallo de persistencia con envelope mínimo, sin psycopg real."""

    def __init__(self, mensaje):
        super().__init__(mensaje)
        self.fase = "persistencia"
        self.codigo = "postgres_io"


class ContratoCorrida(unittest.TestCase):
    def _deps(self, evidencias, *, perfil, coord, pixelguard=None, consultar=None):
        llamadas: dict[str, object] = {"linaje": [], "persistidos": [], "completados": 0}
        trabajo = {
            "analisis_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            "reporte_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            "perfil_ejecucion_id": "perfil-2026-09-v2",
            "modelo_id": MODELO_FALLBACK,
            "evidencia_ids": list(evidencias),
        }

        def coordinar(evidencia_id, original, **kwargs):
            resultado = {
                "evidencia_id": evidencia_id,
                "derivada_id": f"derivada-{evidencia_id}",
                "reutilizada": False,
                "artefactos": [{"evidencia_id": evidencia_id, "tipo": "redactada"}],
            }
            llamadas["linaje"].append((evidencia_id, resultado["derivada_id"], kwargs["modelo_id"]))
            return resultado

        def persistir(resultado, _trabajo, _perfil):
            llamadas["persistidos"].append(resultado)

        def completar(_analisis_id):
            llamadas["completados"] = int(llamadas["completados"]) + 1

        deps = {
            "tomar_analisis": lambda: trabajo,
            "perfil_por_id": lambda _pid: perfil,
            "registrar_acceso": lambda *_args: None,
            "descargar_origen": lambda ids: [b"original:" + eid.encode() for eid in ids],
            "buscar_vecinos": lambda _ids: [],
            "coordinar_redaccion": coordinar if coord is None else coord,
            "consultar_derivada": consultar or (lambda _eid, _modelo: None),
            "llamar_pixelguard": pixelguard or (
                lambda originales, _vecinos, _perfil, *_args, **_kw: {
                    "version": 1,
                    "evidencias": [
                        {"evidencia_id": eid, "linaje": "original->derivada->pixelguard"}
                        for eid in evidencias
                    ],
                    "score": 50.0,
                    "agregacion": {"metodo": "minimo_con_consenso"},
                    "origen_dato": "simulado",
                    # CA-pixelguard-runtime-productores-fallos: el contrato
                    # exige `etapas` con `senales_fallidas` y `trazabilidad`.
                    "etapas": [
                        {
                            "etapa": etapa,
                            "orden": i + 1,
                            "estado": "ok",
                            "iniciado_en": None,
                            "finalizado_en": None,
                            "motivo_omision": None,
                            "error": None,
                            "metricas": {},
                            "senales_omitidas": [],
                            "senales_fallidas": [],
                            "trazabilidad": [],
                        }
                        for i, etapa in enumerate(getattr(_perfil, "pipeline_etapas", []))
                    ],
                    "embeddings": [],
                    "artefactos": [],
                    "score_bruto": 50.0,
                    "decision_umbral": "revisar",
                    "revision_sugerida": False,
                    "evidencia_determinante_id": (
                        evidencias[0] if evidencias else None
                    ),
                    "probabilidad_plagio": None,
                    "probabilidad_fraude": None,
                    "perfil_id": _perfil.perfil_id,
                }
            ),
            "validar": lambda *_args, **_kwargs: None,
            "persistir": persistir,
            "completar": completar,
            "reintentar": lambda *_args: llamadas.update(accion="reintentar"),
            "marcar_incompleto": lambda *_args: llamadas.update(accion="incompleto"),
            "latir": lambda _aid: None,
        }
        return deps, llamadas

    def test_lotes_de_uno_a_tres_con_linaje_y_resumen(self):
        for cantidad in (1, 2, 3):
            evidencias = [f"evidencia-{i}" for i in range(cantidad)]
            perfil = perfil_e2e()
            deps, llamadas = self._deps(evidencias, perfil=perfil, coord=None)
            decision = procesar_corrida(deps)

            self.assertEqual(decision.accion, "completar")
            self.assertEqual(llamadas["completados"], 1)
            self.assertEqual(len(llamadas["persistidos"]), 1)
            self.assertEqual(len(llamadas["linaje"]), cantidad)
            self.assertEqual(
                {modelo for _eid, _derivada, modelo in llamadas["linaje"]},
                {MODELO_PERFIL},
            )
            self.assertEqual(
                [item["evidencia_id"] for item in llamadas["persistidos"][0]["evidencias"]],
                evidencias,
            )

    def test_objetivo_redaccion_puerto_entrega_bbox_por_evidencia(self):
        """El puerto resuelve la bbox y llega al coordinador por evidencia."""
        perfil = perfil_e2e()
        vistos = {}

        def coordinar(evidencia_id, _original, **kwargs):
            vistos[evidencia_id] = kwargs.get("placa_objetivo_bbox")
            return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id,
                    "artefactos": []}

        deps, _ = self._deps(["buena", "otra"], perfil=perfil, coord=coordinar)
        deps["objetivo_redaccion"] = lambda reporte_id, ids: {
            "placa_objetivo_por_evidencia": {"buena": [0.1, 0.1, 0.2, 0.2]}
        }

        self.assertEqual(procesar_corrida(deps).accion, "completar")
        # La evidencia con bbox conserva su zona; la que no la tiene queda oculta.
        self.assertEqual(vistos, {"buena": [0.1, 0.1, 0.2, 0.2], "otra": None})

    def test_objetivo_redaccion_bbox_invalida_no_pasa_clave(self):
        """Sin bbox utilizable el coordinador recibe None (fail-closed)."""
        perfil = perfil_e2e()
        vistos = {}

        def coordinar(evidencia_id, _original, **kwargs):
            vistos[evidencia_id] = kwargs.get("placa_objetivo_bbox")
            return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id,
                    "artefactos": []}

        deps, _ = self._deps(["evidencia-1"], perfil=perfil, coord=coordinar)
        deps["objetivo_redaccion"] = lambda *_a: {"placa_objetivo_por_evidencia": {}}

        self.assertEqual(procesar_corrida(deps).accion, "completar")
        self.assertEqual(vistos, {"evidencia-1": None})

    def test_objetivo_redaccion_puerto_que_falla_no_conserva_placas(self):
        """Un fallo de lectura no bloquea la corrida y oculta todas las placas."""
        perfil = perfil_e2e()
        vistos = {}

        def coordinar(evidencia_id, _original, **kwargs):
            vistos[evidencia_id] = kwargs.get("placa_objetivo_bbox")
            return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id,
                    "artefactos": []}

        def puerto_que_falla(*_a):
            raise RuntimeError("lectura no disponible")

        deps, _ = self._deps(["evidencia-1"], perfil=perfil, coord=coordinar)
        deps["objetivo_redaccion"] = puerto_que_falla

        with self.assertLogs("qtpillo_worker.orquestacion.analisis", level="WARNING") as captura:
            self.assertEqual(procesar_corrida(deps).accion, "completar")

        self.assertEqual(vistos, {"evidencia-1": None})
        self.assertTrue(any("objetivo_redaccion_fallido" in linea for linea in captura.output))
        # El log no filtra la bbox ni bytes: solo analisis y clase de error.
        self.assertNotIn("lectura no disponible", "\n".join(captura.output))

    def test_objetivo_redaccion_inyectado_gana_sobre_el_puerto(self):
        """Compat de arneses: el mapa inyectado evita tocar la base."""
        perfil = perfil_e2e()
        vistos = {}

        def coordinar(evidencia_id, _original, **kwargs):
            vistos[evidencia_id] = kwargs.get("placa_objetivo_bbox")
            return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id,
                    "artefactos": []}

        def puerto_no_llamado(*_a):
            raise AssertionError("el puerto no debe invocarse si el mapa viene inyectado")

        deps, _ = self._deps(["evidencia-1"], perfil=perfil, coord=coordinar)
        deps["placa_objetivo_por_evidencia"] = {"evidencia-1": [0.4, 0.4, 0.1, 0.1]}
        deps["objetivo_redaccion"] = puerto_no_llamado

        self.assertEqual(procesar_corrida(deps).accion, "completar")
        self.assertEqual(vistos, {"evidencia-1": [0.4, 0.4, 0.1, 0.1]})

    def test_perfil_sin_redaccion_preserva_fallback(self):
        bruto = perfil_valido(minimo_senales=1, familias_obligatorias=["metadatos"])
        # Sin redaccion pero con productores para las etapas del pipeline.
        bruto["modelos"] = [
            {"etapa": etapa, "modelo_id": MODELO_PERFIL}
            for etapa in bruto["pipeline"]["etapas"]
        ]
        perfil = cargar_perfil(bruto)
        observados = []

        def coordinar(_eid, _original, **kwargs):
            observados.append(kwargs["modelo_id"])
            return {"evidencia_id": _eid, "derivada_id": _eid, "artefactos": []}

        deps, _llamadas = self._deps(["evidencia-1"], perfil=perfil, coord=coordinar)
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "completar")
        self.assertEqual(observados, [MODELO_FALLBACK])

    def test_reutilizacion_por_evidencia_y_modelo_no_duplica_produccion(self):
        perfil = perfil_e2e()
        consultas = []
        producciones = []
        reutilizada = {"evidencia-1": None}

        def consultar(evidencia_id, modelo_id):
            consultas.append((evidencia_id, modelo_id))
            return reutilizada[evidencia_id]

        def coordinar(evidencia_id, _original, **kwargs):
            existente = consultar(evidencia_id, kwargs["modelo_id"])
            if existente is not None:
                return {"evidencia_id": evidencia_id, "derivada_id": existente, "reutilizada": True, "artefactos": []}
            producciones.append((evidencia_id, kwargs["modelo_id"]))
            reutilizada[evidencia_id] = f"derivada-{evidencia_id}"
            return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id, "artefactos": []}

        deps, first = self._deps(["evidencia-1"], perfil=perfil, coord=coordinar, consultar=consultar)
        self.assertEqual(procesar_corrida(deps).accion, "completar")
        # The second pass uses the same key and therefore takes only the query path.
        deps["tomar_analisis"] = lambda: {
            "analisis_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            "reporte_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            "perfil_ejecucion_id": "perfil-2026-09-v2",
            "modelo_id": MODELO_FALLBACK,
            "evidencia_ids": ["evidencia-1"],
        }
        second = {}
        deps["completar"] = lambda _aid: second.update(completado=True)
        self.assertEqual(procesar_corrida(deps).accion, "completar")
        self.assertEqual(len(producciones), 1)
        self.assertTrue(second["completado"])
        self.assertEqual(first["completados"], 1)

    def test_falla_una_evidencia_persiste_solo_la_parcial_valida_y_no_cierra(self):
        perfil = perfil_e2e()
        llamadas = {"pixelguard": 0, "persistir": 0, "reintentar": 0}

        def coordinar(evidencia_id, _original, **_kwargs):
            if evidencia_id == "mala":
                raise RuntimeError("fallo aislado")
            return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id, "artefactos": []}

        deps, _ = self._deps(["buena", "mala"], perfil=perfil, coord=coordinar)
        deps["llamar_pixelguard"] = lambda *_args: {
            "evidencias": [{"evidencia_id": "buena", "senales": [], "embeddings": []}]
        }
        parciales = []
        deps["persistir_parcial"] = lambda *args: parciales.append(args)
        deps["persistir"] = lambda *_args: llamadas.update(persistir=1)
        deps["reintentar"] = lambda *_args: llamadas.update(reintentar=1)
        decision = procesar_corrida(deps)
        self.assertEqual(decision.accion, "reintentar_analisis")
        self.assertEqual(llamadas, {"pixelguard": 0, "persistir": 0, "reintentar": 1})
        self.assertEqual(parciales[0][3], ["buena"])

    def test_corrida_fallida_loguea_fase_clase_y_codigo(self):
        perfil = perfil_e2e()
        señuelo = "SEÑUELO-/Users/x/vector-sk-abc"

        def coordinar(evidencia_id, _original, **_kwargs):
            if evidencia_id == "mala":
                raise RuntimeError("fallo aislado")
            return {"evidencia_id": evidencia_id, "derivada_id": evidencia_id, "artefactos": []}

        deps, llamadas = self._deps(["buena", "mala"], perfil=perfil, coord=coordinar)
        deps["llamar_pixelguard"] = lambda *_args: {
            "evidencias": [{"evidencia_id": "buena", "senales": [], "embeddings": []}]
        }

        def persistir_parcial_que_falla(*_args):
            raise FalloPersistenciaFalso(señuelo)

        deps["persistir_parcial"] = persistir_parcial_que_falla
        with self.assertLogs("qtpillo_worker.orquestacion.analisis", level="WARNING") as captura:
            decision = procesar_corrida(deps)

        self.assertEqual(decision.accion, "reintentar_analisis")
        lineas = [linea for linea in captura.output if "corrida_fallida" in linea]
        self.assertEqual(len(lineas), 1)
        self.assertIn("analisis=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", lineas[0])
        self.assertIn("fase=persistencia", lineas[0])
        self.assertIn("clase=FalloPersistenciaFalso", lineas[0])
        self.assertIn("codigo=postgres_io", lineas[0])
        self.assertNotIn(señuelo, "\n".join(captura.output))
        self.assertEqual(llamadas.get("accion"), "reintentar")

    def test_outcome_incompleta_no_se_trata_como_diccionario(self):
        perfil = perfil_e2e()
        deps, llamadas = self._deps(["evidencia-1"], perfil=perfil, coord=None)
        parciales = []
        deps["llamar_pixelguard"] = lambda *_args: OutcomeCorrida.incompleta({
            "codigo": "corrida_incompleta", "mensaje": "falta una señal",
        })
        deps["persistir_parcial"] = lambda *args: parciales.append(args)
        decision = procesar_corrida(deps)

        self.assertEqual(decision.accion, "marcar_analisis_incompleto")
        self.assertEqual(llamadas.get("completados"), 0)
        self.assertEqual(len(parciales), 0)

    def test_composicion_productiva_dos_pasadas_reutiliza_sin_publicar(self):
        """Ejecuta la cadena real y falsifica únicamente Storage/DB."""
        from PIL import Image

        original = io.BytesIO()
        Image.new("RGB", (32, 24), (20, 30, 40)).save(original, format="JPEG")
        evidencia = "00000000-0000-4000-8000-000000000002"
        perfil = perfil_e2e()
        estado = {}
        publicaciones = []
        marcadas = []

        def consultar(eid, modelo):
            return estado.get((eid, modelo))

        def escribir(eid, tipo, contenido, *, ancho_px, alto_px, modelo_id,
                     regiones_redactadas=None):
            artefacto = {
                "id": f"derivada-{tipo}", "evidencia_id": eid, "tipo": tipo,
                "ruta_storage": f"{eid}/{tipo}.jpg", "mime": "image/jpeg",
                "tamano_bytes": len(contenido), "ancho_px": ancho_px,
                "alto_px": alto_px,
                "sha256": __import__("hashlib").sha256(contenido).hexdigest(),
                "modelo_id": modelo_id, "derivada_de": eid,
                "regiones_redactadas": regiones_redactadas,
            }
            publicaciones.append(artefacto)
            if tipo == "redactada":
                estado[(eid, modelo_id)] = artefacto["id"]
            return artefacto

        def confirmar(artefacto):
            return artefacto

        deps, llamadas = self._deps([evidencia], perfil=perfil,
                                    coord=coordinar_redaccion,
                                    consultar=consultar)
        deps["descargar_origen"] = lambda _ids: [original.getvalue()]
        deps["detecciones_por_evidencia"] = {
            evidencia: [{"clase": "placa", "bbox": [0.25, 0.25, 0.25, 0.2], "confianza": 0.9}]
        }
        deps["escribir_derivada"] = escribir
        deps["confirmar_registro"] = confirmar
        deps["marcar_derivada_verificada"] = marcadas.append

        self.assertEqual(procesar_corrida(deps).accion, "completar")
        self.assertEqual(len(publicaciones), 2)
        self.assertEqual(procesar_corrida(deps).accion, "completar")
        self.assertEqual(len(publicaciones), 2)
        self.assertEqual(llamadas["completados"], 2)
        self.assertEqual(set(estado), {(evidencia, MODELO_PERFIL)})
        # HF-neurocnt-derivada-integridad: la primera pasada marca la redactada
        # recien reconciliada; la segunda reutiliza y debe volver a marcarla, de
        # modo que una derivada historica sin integridad tambien quede procesable.
        self.assertEqual(marcadas, ["derivada-redactada", "derivada-redactada"])


class FronteraOCR(unittest.TestCase):
    def test_coordinador_entrega_solo_derivada_al_consumidor_ocr(self):
        llamada = {}
        salida = {"redactada": b"DERIVADA", "miniatura": b"MINIATURA", "meta": {}, "ref_ejecucion": "ref"}

        with mock.patch("qtpillo_worker.orquestacion.redaccion.procesar_imagen", return_value=dict(salida)), \
             mock.patch("neuralmask.ocr_placas.procesar_ocr_objetivo", return_value={"ocr_entrega": {}}) as ocr:
            coordinar_redaccion(
                "evidencia-1", b"ORIGINAL", modelo_id=MODELO_PERFIL,
                consultar_derivada=lambda *_args: None,
                ocr_consumidor={"transport": lambda *_args: None},
            )
            llamada["bytes"] = ocr.call_args.args[0]

        self.assertEqual(llamada["bytes"], b"DERIVADA")
        self.assertNotEqual(llamada["bytes"], b"ORIGINAL")

    def test_coordinador_y_pipeline_reales_publican_reconcilian_y_entregan_crop(self):
        """El arnés finge Storage/DB/transporte, no NeuralMask ni OCR."""
        from PIL import Image

        evidencia = "00000000-0000-4000-8000-000000000001"
        original = io.BytesIO()
        Image.new("RGB", (32, 24), (20, 30, 40)).save(original, format="JPEG")
        publicaciones = []
        confirmaciones = []
        ocr_bytes = []

        def escribir(eid, tipo, contenido, *, ancho_px, alto_px, modelo_id,
                     regiones_redactadas=None):
            artefacto = {
                "id": f"derivada-{tipo}", "evidencia_id": eid, "tipo": tipo,
                "ruta_storage": f"{evidencia}/{evidencia}/{evidencia}_{tipo}.jpg",
                "sha256": __import__("hashlib").sha256(contenido).hexdigest(),
                "mime": "image/jpeg", "tamano_bytes": len(contenido),
                "ancho_px": ancho_px, "alto_px": alto_px,
                "modelo_id": MODELO_PERFIL, "regiones_redactadas": regiones_redactadas,
                "derivada_de": evidencia,
            }
            publicaciones.append((tipo, contenido))
            return artefacto

        def confirmar(artefacto):
            confirmaciones.append(artefacto["id"])
            return artefacto

        def transporte(crop, _timeout):
            ocr_bytes.append(crop)
            return {"results": [{"plate": "ABC123", "score": 0.95}]}

        salida = coordinar_redaccion(
            evidencia, original.getvalue(), modelo_id=MODELO_PERFIL,
            detecciones=[{"clase": "placa", "bbox": [0.25, 0.25, 0.25, 0.2], "confianza": 0.9}],
            consultar_derivada=lambda *_args: None,
            escribir_derivada=escribir, confirmar_registro=confirmar,
            placa_objetivo_bbox=[0.25, 0.25, 0.25, 0.2],
            ocr_consumidor={"transport": transporte, "umbral": 0.8, "timeout_ms": 10000},
        )

        self.assertEqual([tipo for tipo, _ in publicaciones], ["redactada", "miniatura"])
        self.assertEqual(confirmaciones, ["derivada-redactada", "derivada-miniatura"])
        self.assertEqual(salida["derivada_id"], "derivada-redactada")
        self.assertEqual(len(ocr_bytes), 1)
        self.assertTrue(ocr_bytes[0][:2] == b"\xff\xd8")

    def test_transporte_ocr_multiparta_crop_jpeg(self):
        from neuralmask.ocr_placas import transport_cloud_default

        respuesta = mock.MagicMock()
        respuesta.__enter__.return_value.read.return_value = b'{"results": []}'
        with mock.patch.dict(os.environ, {
            "NEURALMASK_PLATE_RECOGNIZER_URL": "https://api.platerecognizer.com/v1/plate-reader/",
            "NEURALMASK_PLATE_RECOGNIZER_TOKEN": "token-test",
        }), mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones", return_value=respuesta) as urlopen:
            transport_cloud_default(b"\xff\xd8JPEG\xff\xd9", 1000)

        request = urlopen.call_args.args[0]
        self.assertIn(b'filename="crop.jpg"', request.data)
        self.assertIn(b"Content-Type: image/jpeg", request.data)


if __name__ == "__main__":
    unittest.main()
