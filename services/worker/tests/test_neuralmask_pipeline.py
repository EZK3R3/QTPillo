"""Pipeline NeuralMask: arnes del orquestador fijo de 7 etapas.

Cubre orden fijo, observabilidad sin datos sensibles, politica cerrada,
pixeles, miniatura desde protegida, reutilizacion, reconciliacion,
continuidad multi-imagen y paridad dev/prod. Estilo unittest para correr
con `python3 -m unittest` (stdlib; sin dependencias obligatorias).

Fixtures solo sinteticos inline, nunca material real.
"""

import hashlib
import inspect
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from neuralmask.pipeline import (  # noqa: E402
    ORDEN_ETAPAS,
    procesar_imagen,
    procesar_lote,
)
from neuralmask.redaccion import (  # noqa: E402
    NeuralMaskError,
    aplicar_redaccion_rgb,
    decidir_regiones,
    generar_miniatura_rgb,
    redactar,
)

ORDEN_ESPERADO = [
    "confirmar_disponibilidad",
    "comprobar_reutilizacion",
    "determinar_regiones",
    "aplicar_blur",
    "generar_miniatura",
    "confirmar_salidas",
    "entregar_protegidas",
]


def imagen_sintetica(ancho=64, alto=48):
    buf = bytearray(ancho * alto * 3)
    for y in range(alto):
        for x in range(ancho):
            o = (y * ancho + x) * 3
            buf[o] = (x * 3 + y * 5) % 256
            buf[o + 1] = (x * 7 + y * 11) % 256
            buf[o + 2] = (x * 13 + y * 17) % 256
    return bytes(buf)


def _codificar(ancho, alto, rgb, formato, **opciones):
    """Imagen real con Pillow (el workspace la instala; la redacción decodifica con ella)."""
    import io

    from PIL import Image

    buffer = io.BytesIO()
    Image.frombytes("RGB", (ancho, alto), bytes(rgb)).save(buffer, format=formato, **opciones)
    return buffer.getvalue()


def hacer_original(ancho=64, alto=48):
    """Original real en PNG (sin pérdida): los píxeles de partida son exactos."""
    return _codificar(ancho, alto, imagen_sintetica(ancho, alto), "PNG")


def rgb_de(datos):
    """``(ancho, alto, rgb)`` de una imagen real (PNG, JPEG o WebP)."""
    import io

    from PIL import Image

    with Image.open(io.BytesIO(datos)) as imagen:
        rgb = imagen.convert("RGB")
        return rgb.width, rgb.height, rgb.tobytes()


def redactada_esperada(ancho, alto, rgb_redactado):
    """Codificación de la derivada que hace `redactar` (JPEG calidad 92)."""
    return _codificar(ancho, alto, rgb_redactado, "JPEG", quality=92)


def miniatura_esperada(ancho, alto, rgb_miniatura):
    """Codificación de la miniatura que hace `redactar` (WebP calidad 85)."""
    return _codificar(ancho, alto, rgb_miniatura, "WEBP", quality=85)


def objeto_reconciliado(original, detecciones, vehiculos):
    red_b, _, _, _ = redactar(original, detecciones, vehiculos)
    return {
        "tamano_bytes": len(red_b),
        "sha256": hashlib.sha256(red_b).hexdigest(),
    }


def procesar_ok(original, detecciones, vehiculos, oid="orig-1", mid="mod-1"):
    objeto = objeto_reconciliado(original, detecciones, vehiculos)

    def consultar(o, m):
        return None

    def verificar():
        return dict(objeto)

    return procesar_imagen(
        original, detecciones, vehiculos, consultar, verificar,
        original_id=oid, modelo_id=mid, ref_ejecucion="ref-test-1",
    )


def bytes_fuera_iguales(orig, red, ancho, alto, regiones):
    for y in range(alto):
        for x in range(ancho):
            dentro = False
            for r in regiones:
                bx, by, bw, bh = r["bbox"]
                x0, y0 = int(bx * ancho), int(by * alto)
                x1, y1 = int((bx + bw) * ancho), int((by + bh) * alto)
                if x0 <= x < x1 and y0 <= y < y1:
                    dentro = True
                    break
            if not dentro:
                o = (y * ancho + x) * 3
                if orig[o:o + 3] != red[o:o + 3]:
                    return False
    return True


def bytes_dentro_cambian(orig, red, ancho, alto, regiones):
    for r in regiones:
        bx, by, bw, bh = r["bbox"]
        x0, y0 = int(bx * ancho), int(by * alto)
        x1, y1 = int((bx + bw) * ancho), int((by + bh) * alto)
        for y in range(y0, min(y1, alto)):
            for x in range(x0, min(x1, ancho)):
                o = (y * ancho + x) * 3
                if orig[o:o + 3] != red[o:o + 3]:
                    return True
    return False


class TestOrdenFijo(unittest.TestCase):

    def test_orden_exact(self):
        self.assertEqual(list(ORDEN_ETAPAS), ORDEN_ESPERADO)
        self.assertIsInstance(ORDEN_ETAPAS, tuple)

    def test_meta_etapas_en_orden(self):
        original = hacer_original()
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        out = procesar_ok(original, det, None)
        nombres = [e["etapa"] for e in out["meta"]["etapas"]]
        self.assertEqual(nombres, ORDEN_ESPERADO)
        self.assertTrue(all(e["estado"] == "ok" for e in out["meta"]["etapas"]))

    def test_sin_via_reorden(self):
        for fn in (procesar_imagen, procesar_lote):
            params = set(inspect.signature(fn).parameters)
            self.assertTrue(
                params.isdisjoint(
                    {"orden", "etapas", "omitir", "saltar", "reordenar"}
                ),
                "parametro de reorden en %r" % (fn.__name__,),
            )


class TestObservabilidad(unittest.TestCase):

    def test_etapas_con_forma_y_duracion(self):
        original = hacer_original()
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        out = procesar_ok(original, det, None)
        for e in out["meta"]["etapas"]:
            self.assertEqual(set(e.keys()), {"etapa", "estado", "dur_ms"})
            self.assertIn(e["estado"], ("ok", "reutilizada", "fallida"))
            self.assertIsInstance(e["dur_ms"], (int, float))
            self.assertGreaterEqual(e["dur_ms"], 0)

    def test_sin_datos_sensibles(self):
        original = hacer_original()
        det = [
            {"clase": "rostro", "bbox": [0.4, 0.1, 0.15, 0.2],
             "confianza": 0.97},
            {"clase": "placa", "bbox": [0.6, 0.7, 0.25, 0.12],
             "confianza": 0.88, "vehiculo_id": "veh-9"},
        ]
        out = procesar_ok(
            original, det, [{"id": "veh-1", "es_objetivo": True}])
        texto = str(out["meta"])
        for token in ("placa ", "base64", "http", "eyJh", "nombre"):
            self.assertNotIn(token, texto)
        with self.assertRaises(NeuralMaskError) as ctx:
            procesar_imagen(
                b"", det, None, lambda o, m: None, False,
                original_id="orig-x", modelo_id="mod-x",
                ref_ejecucion="ref-test-2",
            )
        self.assertEqual(
            set(ctx.exception.envelope().keys()),
            {"codigo", "reintentable", "ref_ejecucion"},
        )


class TestPoliticaVisual(unittest.TestCase):

    def test_rostro_conductor_incluido(self):
        det = [
            {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
             "confianza": 0.98},
            {"clase": "rostro", "bbox": [0.6, 0.1, 0.18, 0.22],
             "confianza": 0.95},
        ]
        out = procesar_ok(hacer_original(), det, None)
        self.assertEqual(len(out["regiones"]), 2)
        self.assertTrue(all(r["tipo"] == "rostro" for r in out["regiones"]))

    def test_objetivo_unico_vinculado_visible(self):
        det = [
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
             "confianza": 0.9, "vehiculo_id": "veh-1"},
            {"clase": "placa", "bbox": [0.6, 0.7, 0.25, 0.12],
             "confianza": 0.88, "vehiculo_id": "veh-9"},
            {"clase": "rostro", "bbox": [0.4, 0.1, 0.15, 0.2],
             "confianza": 0.97},
        ]
        out = procesar_ok(hacer_original(), det,
                          [{"id": "veh-1", "es_objetivo": True}])
        tipos = sorted(r["tipo"] for r in out["regiones"])
        self.assertEqual(tipos, ["placa", "rostro"])
        placas = [r for r in out["regiones"] if r["tipo"] == "placa"]
        self.assertEqual(placas[0]["bbox"], [0.6, 0.7, 0.25, 0.12])

    def test_ambiguo_fail_closed(self):
        det = [
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
             "confianza": 0.9, "vehiculo_id": "veh-1"},
            {"clase": "placa", "bbox": [0.6, 0.7, 0.25, 0.12],
             "confianza": 0.88, "vehiculo_id": "veh-2"},
        ]
        variantes = [
            [{"id": "veh-1", "es_objetivo": True},
             {"id": "veh-2", "es_objetivo": True}],
            None,
            [{"id": "veh-1", "es_objetivo": True}],
        ]
        sueltas = [{"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
                    "confianza": 0.9}]
        for vehiculos, d in ((variantes[0], det), (variantes[1], det),
                             (variantes[2], sueltas)):
            out = procesar_ok(hacer_original(), d, vehiculos)
            placas = [r for r in out["regiones"] if r["tipo"] == "placa"]
            self.assertEqual(len(placas), len(d))
        grande = [{"clase": "placa", "bbox": [0.3, 0.3, 0.4, 0.3],
                   "confianza": 0.99}]
        out = procesar_ok(hacer_original(), grande,
                          [{"id": "veh-1", "es_objetivo": True}])
        self.assertEqual(len(out["regiones"]), 1)

    def test_multi_imagen_independiente(self):
        objetivo = [{"id": "veh-1", "es_objetivo": True}]
        det_a = [
            {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
             "confianza": 0.9},
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
             "confianza": 0.9, "vehiculo_id": "veh-1"},
        ]
        det_b = [
            {"clase": "rostro", "bbox": [0.5, 0.05, 0.2, 0.25],
             "confianza": 0.9},
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
             "confianza": 0.6},
        ]
        out_a = procesar_ok(hacer_original(), det_a, objetivo)
        out_b = procesar_ok(hacer_original(), det_b, objetivo)
        self.assertEqual([r["tipo"] for r in out_a["regiones"]], ["rostro"])
        self.assertEqual(
            sorted(r["tipo"] for r in out_b["regiones"]), ["placa", "rostro"])


class TestPixeles(unittest.TestCase):

    def test_fuera_identico_dentro_cambia(self):
        ancho, alto = 64, 48
        original = hacer_original(ancho, alto)
        det = [
            {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
             "confianza": 0.9},
            {"clase": "placa", "bbox": [0.6, 0.7, 0.25, 0.12],
             "confianza": 0.88, "vehiculo_id": "veh-9"},
        ]
        out = procesar_ok(original, det, None)
        _, _, rgb_orig = rgb_de(original)
        # La derivada es exactamente el JPEG de los píxeles redactados: fuera de las
        # regiones idénticos al original, dentro cambiados.
        rgb_red = aplicar_redaccion_rgb(ancho, alto, rgb_orig, out["regiones"])
        self.assertEqual(out["redactada"], redactada_esperada(ancho, alto, rgb_red))
        ra, ha, _ = rgb_de(out["redactada"])
        self.assertEqual((ra, ha), (ancho, alto))
        self.assertTrue(bytes_fuera_iguales(
            rgb_orig, rgb_red, ancho, alto, out["regiones"]))
        self.assertTrue(bytes_dentro_cambian(
            rgb_orig, rgb_red, ancho, alto, out["regiones"]))

    def test_miniatura_desde_protegida(self):
        ancho, alto = 64, 48
        original = hacer_original(ancho, alto)
        det = [{"clase": "rostro", "bbox": [0.0, 0.0, 0.5, 0.5],
                "confianza": 0.9}]
        out = procesar_ok(original, det, None)
        _, _, rgb_orig = rgb_de(original)
        rgb_red = aplicar_redaccion_rgb(ancho, alto, rgb_orig, out["regiones"])
        nw, nh, mini_red = generar_miniatura_rgb(ancho, alto, rgb_red)
        # La miniatura sale de los píxeles protegidos, nunca del original.
        self.assertEqual(out["miniatura"], miniatura_esperada(nw, nh, mini_red))
        mw, mh, _ = rgb_de(out["miniatura"])
        self.assertEqual((mw, mh), (nw, nh))
        nw_o, nh_o, mini_orig = generar_miniatura_rgb(ancho, alto, rgb_orig)
        self.assertNotEqual(out["miniatura"], miniatura_esperada(nw_o, nh_o, mini_orig))
        self.assertLessEqual(max(mw, mh), 256)


class TestIdempotencia(unittest.TestCase):

    def test_reuse_no_regenera(self):
        llamadas = []

        def consultar(oid, mid):
            llamadas.append((oid, mid))
            return "derivada-existente-1"

        def verificar():
            raise AssertionError("no debe verificarse objeto en reuse")

        out = procesar_imagen(
            b"", [], None, consultar, verificar,
            original_id="orig-1", modelo_id="mod-1",
            ref_ejecucion="ref-test-3",
        )
        self.assertTrue(out["reutilizada"])
        self.assertEqual(out["derivada_id"], "derivada-existente-1")
        self.assertEqual(llamadas, [("orig-1", "mod-1")])
        nombres = [e["etapa"] for e in out["meta"]["etapas"]]
        self.assertEqual(nombres, ORDEN_ESPERADO)

    def test_sin_consulta_falla_cerrado(self):
        with self.assertRaises(NeuralMaskError) as ctx:
            procesar_imagen(
                hacer_original(), [], None, None, False,
                original_id="orig-1", modelo_id="mod-1",
                ref_ejecucion="ref-test-4",
            )
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")


class TestReconciliacion(unittest.TestCase):

    def test_objeto_ausente_rechaza(self):
        original = hacer_original()
        det = [{"clase": "rostro", "bbox": [0.0, 0.0, 0.5, 0.5],
                "confianza": 0.9}]
        with self.assertRaises(NeuralMaskError) as ctx:
            procesar_imagen(
                original, det, None, lambda o, m: None, False,
                original_id="orig-1", modelo_id="mod-1",
                ref_ejecucion="ref-test-5",
            )
        self.assertEqual(ctx.exception.codigo, "STORAGE_RECHAZO")
        self.assertTrue(ctx.exception.reintentable)

    def test_tamano_o_sha_distinto_rechaza(self):
        original = hacer_original()
        det = [{"clase": "rostro", "bbox": [0.0, 0.0, 0.5, 0.5],
                "confianza": 0.9}]
        red_b, _, _, _ = redactar(original, det, None)
        sha = hashlib.sha256(red_b).hexdigest()
        for objeto in ({"tamano_bytes": len(red_b) + 1, "sha256": sha},
                       {"tamano_bytes": len(red_b), "sha256": "00" * 32}):
            with self.assertRaises(NeuralMaskError) as ctx:
                procesar_imagen(
                    original, det, None, lambda o, m: None, objeto,
                    original_id="orig-1", modelo_id="mod-1",
                    ref_ejecucion="ref-test-6",
                )
            self.assertEqual(ctx.exception.codigo, "STORAGE_RECHAZO")

    def test_exito_solo_protegido(self):
        original = hacer_original()
        det = [{"clase": "rostro", "bbox": [0.0, 0.0, 0.5, 0.5],
                "confianza": 0.9}]
        out = procesar_ok(original, det, None)
        self.assertFalse(out["reutilizada"])
        self.assertGreaterEqual(
            set(out.keys()), {"redactada", "miniatura", "regiones", "meta"})
        self.assertNotIn("original", out)
        self.assertNotEqual(out["redactada"], original)


class TestContinuidad(unittest.TestCase):

    def test_lote_independiente(self):
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        buenas = hacer_original()
        imagenes = [
            {"imagen_id": "a", "original_bytes": buenas,
             "detecciones": det, "vehiculos": None, "original_id": "o-a"},
            {"imagen_id": "b", "original_bytes": b"",
             "detecciones": det, "vehiculos": None, "original_id": "o-b"},
            {"imagen_id": "c", "original_bytes": buenas,
             "detecciones": det, "vehiculos": None, "original_id": "o-c"},
        ]
        objeto = objeto_reconciliado(buenas, det, None)
        res = procesar_lote(
            imagenes, {}, {"a": dict(objeto), "c": dict(objeto)},
            modelo_id="mod-1", ref_ejecucion="ref-test-7",
        )
        self.assertEqual([r["imagen_id"] for r in res], ["a", "b", "c"])
        self.assertEqual([r["ok"] for r in res], [True, False, True])
        fallo = res[1]
        self.assertEqual(
            set(("codigo" in fallo, "reintentable" in fallo,
                 "ref_ejecucion" in fallo)), {True})
        self.assertEqual(fallo["codigo"], "ORIGINAL_NO_EXISTE")
        self.assertNotIn("redactada", fallo)
        texto = str(res)
        for token in ("base64", "http", "eyJh"):
            self.assertNotIn(token, texto)

    def test_reintento_y_archivo(self):
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        imagenes = [{"imagen_id": "b", "original_bytes": b"",
                     "detecciones": det, "vehiculos": None,
                     "original_id": "o-b"}]
        res = procesar_lote(
            imagenes, {}, {}, modelo_id="mod-1",
            ref_ejecucion="ref-test-8", read_ct_por_id={"b": 0})
        self.assertEqual(res[0]["accion"], "reintentar")
        self.assertEqual(res[0]["delay"], 60)
        res = procesar_lote(
            imagenes, {}, {}, modelo_id="mod-1",
            ref_ejecucion="ref-test-9", read_ct_por_id={"b": 99})
        self.assertEqual(res[0]["accion"], "archivar")
        self.assertEqual(res[0]["analisis_estado"], "fallido")
        self.assertEqual(res[0]["reporte_estado"], "error_analisis")


class TestParidad(unittest.TestCase):

    def test_mismo_veredicto_simulado_real(self):
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        veh = [{"id": "veh-1", "es_objetivo": True}]
        original = hacer_original()
        objeto = objeto_reconciliado(original, det, veh)
        salidas = {}
        previo = os.environ.get("ORIGEN_DATO")
        try:
            for origen in ("simulado", "real"):
                os.environ["ORIGEN_DATO"] = origen
                salidas[origen] = procesar_ok(
                    original, det, veh, oid="orig-p", mid="mod-p")
        finally:
            if previo is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = previo
        self.assertEqual(salidas["simulado"]["regiones"],
                         salidas["real"]["regiones"])
        self.assertFalse(salidas["simulado"]["reutilizada"])
        self.assertFalse(salidas["real"]["reutilizada"])
        self.assertEqual(salidas["simulado"]["meta"]["origen_dato"],
                         "simulado")
        self.assertEqual(salidas["real"]["meta"]["origen_dato"], "real")


class TestDeteccionLocal(unittest.TestCase):
    """T2: detector local dentro de determinar_regiones (detecciones=None)."""

    def test_detector_vacio_valido_end_to_end(self):
        """Fake vacio valido: regiones == [] y etapa ok."""
        def fake_vacio(imagen_bytes, ref_ejecucion=""):
            return []

        original = hacer_original()
        objeto = objeto_reconciliado(original, [], None)

        def consultar(o, m):
            return None

        def verificar():
            return dict(objeto)

        out = procesar_imagen(
            original, None, None, consultar, verificar,
            original_id="orig-det-1", modelo_id="mod-1",
            ref_ejecucion="ref-det-1", detector=fake_vacio,
        )
        self.assertFalse(out["reutilizada"])
        self.assertEqual(out["regiones"], [])
        etapas = {e["etapa"]: e["estado"] for e in out["meta"]["etapas"]}
        self.assertEqual(etapas["determinar_regiones"], "ok")

    def test_detector_objeto_con_metodo(self):
        """Objeto con metodo detectar() tambien es puerto valido."""
        from neuralmask.deteccion import DetectorRostrosPlacas

        class Fake(DetectorRostrosPlacas):
            def detectar(self, imagen_bytes, *, ref_ejecucion=""):
                return []

        original = hacer_original()
        objeto = objeto_reconciliado(original, [], None)
        out = procesar_imagen(
            original, None, None, lambda o, m: None, lambda: dict(objeto),
            original_id="orig-det-2", modelo_id="mod-1",
            ref_ejecucion="ref-det-2", detector=Fake(),
        )
        self.assertEqual(out["regiones"], [])

    def test_detecciones_explicitas_no_invocan_detector(self):
        """Con detecciones provistas, el detector no se ejecuta (compat)."""
        def detector_prohibido(imagen_bytes, ref_ejecucion=""):
            raise AssertionError("no debe invocarse el detector")

        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        out = procesar_ok(hacer_original(), det, None)
        self.assertEqual(len(out["regiones"]), 1)
        original = hacer_original()
        objeto = objeto_reconciliado(original, det, None)
        out = procesar_imagen(
            original, det, None, lambda o, m: None, lambda: dict(objeto),
            original_id="orig-det-3", modelo_id="mod-1",
            ref_ejecucion="ref-det-3", detector=detector_prohibido,
        )
        self.assertEqual(len(out["regiones"]), 1)

    def test_detector_timeout_reintento_y_archivo(self):
        """Fake TIMEOUT: reintentar (delay 60) y archivar al agotar."""
        def fake_timeout(imagen_bytes, ref_ejecucion=""):
            raise NeuralMaskError("TIMEOUT", True, ref_ejecucion)

        original = hacer_original()
        with self.assertRaises(NeuralMaskError) as ctx:
            procesar_imagen(
                original, None, None, lambda o, m: None, False,
                original_id="orig-det-4", modelo_id="mod-1",
                ref_ejecucion="ref-det-4", detector=fake_timeout,
            )
        self.assertEqual(ctx.exception.codigo, "TIMEOUT")
        self.assertTrue(ctx.exception.reintentable)
        etapas = {e["etapa"]: e["estado"] for e in ctx.exception.etapas}
        self.assertEqual(etapas.get("determinar_regiones"), "fallida")

        imagenes = [{"imagen_id": "b", "original_bytes": original,
                     "detecciones": None, "vehiculos": None,
                     "original_id": "o-b"}]
        res = procesar_lote(
            imagenes, {}, {}, modelo_id="mod-1",
            ref_ejecucion="ref-det-5", read_ct_por_id={"b": 0},
            detector_por_id={"b": fake_timeout})
        self.assertFalse(res[0]["ok"])
        self.assertEqual(res[0]["accion"], "reintentar")
        self.assertEqual(res[0]["delay"], 60)
        res = procesar_lote(
            imagenes, {}, {}, modelo_id="mod-1",
            ref_ejecucion="ref-det-6", read_ct_por_id={"b": 99},
            detector_por_id=fake_timeout)
        self.assertEqual(res[0]["accion"], "archivar")
        self.assertEqual(res[0]["analisis_estado"], "fallido")
        self.assertEqual(res[0]["reporte_estado"], "error_analisis")

    def test_detector_malformado_salida_invalida(self):
        """Fake malformado: SALIDA_INVALIDA no reintentable + archiva."""
        def fake_malo(imagen_bytes, ref_ejecucion=""):
            return [{"clase": "vehiculo", "bbox": [0.1, 0.1, 0.2, 0.2],
                     "confianza": 0.9, "modelo_clave": "redaccion-egoblur-gen2",
                     "modelo_version": "gen2"}]

        original = hacer_original()
        with self.assertRaises(NeuralMaskError) as ctx:
            procesar_imagen(
                original, None, None, lambda o, m: None, False,
                original_id="orig-det-7", modelo_id="mod-1",
                ref_ejecucion="ref-det-7", detector=fake_malo,
            )
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        self.assertFalse(ctx.exception.reintentable)
        imagenes = [{"imagen_id": "c", "original_bytes": original,
                     "detecciones": None, "vehiculos": None,
                     "original_id": "o-c"}]
        res = procesar_lote(
            imagenes, {}, {}, modelo_id="mod-1",
            ref_ejecucion="ref-det-8", read_ct_por_id={"c": 99},
            detector_por_id={"c": fake_malo})
        self.assertEqual(res[0]["codigo"], "SALIDA_INVALIDA")
        self.assertEqual(res[0]["accion"], "archivar")

    def test_orden_sin_parametro_detector_prohibido(self):
        """El puerto detector no abre via de reorden ni relaja etapas."""
        for fn in (procesar_imagen, procesar_lote):
            params = set(inspect.signature(fn).parameters)
            self.assertTrue(
                params.isdisjoint(
                    {"orden", "etapas", "omitir", "saltar", "reordenar"}
                ))


EXT_FOTOS_REALES = (".jpg", ".jpeg", ".png", ".webp")


def _rutas_evidencia():
    """Fotos reales + detector homologado disponibles (fuera de git).

    Retorna (fotos, detector_ok): fotos del dataset PWA y si estan presentes
    runtime/pesos/manifiesto. Sin evidencia el test de costura hace skip
    honesto; nunca pasa en falso ni mockea el detector.
    """
    raiz = os.path.normpath(
        os.path.join(os.path.dirname(__file__), "..", "..", ".."))
    fotos_dir = os.path.join(raiz, "evaluacion", "deteccion-pwa", "fotos")
    fotos = []
    if os.path.isdir(fotos_dir):
        fotos = sorted(
            f for f in os.listdir(fotos_dir)
            if f.lower().endswith(EXT_FOTOS_REALES)
        )
    runtime = os.environ.get("EGOBLUR_RUNTIME_DIR", "")
    pesos = (
        os.environ.get("NEURALMASK_EGOBLUR_ROSTRO_JIT", ""),
        os.environ.get("NEURALMASK_EGOBLUR_PLACA_JIT", ""),
    )
    manifiesto = os.environ.get("NEURALMASK_EGOBLUR_MANIFIESTO", "")
    detector_ok = (
        bool(runtime)
        and all(os.path.isfile(p) for p in pesos)
        and os.path.isfile(manifiesto)
    )
    return fotos, detector_ok


def _pil_disponible() -> bool:
    try:
        import PIL  # noqa: F401

        return True
    except Exception:
        return False


def _correr_costura(imagen_bytes: bytes):
    """Costura productiva real: detectar() -> decidir_regiones() -> pixelado.

    Sin mockear el detector y sin decodificar el fixture como imagen de
    entrada: la foto real viaja tal cual al detector (conexiones como
    produccion). Retorna (detecciones, regiones, rgb_redactado).
    """
    import io

    from PIL import Image

    from neuralmask.deteccion import detectar

    detecciones = detectar(imagen_bytes, ref_ejecucion="costura-productiva")
    regiones = decidir_regiones(detecciones, None)
    img = Image.open(io.BytesIO(imagen_bytes)).convert("RGB")
    ancho, alto = img.size
    rgb_red = aplicar_redaccion_rgb(ancho, alto, img.tobytes(), regiones)
    return detecciones, regiones, rgb_red


class TestCosturaProductiva(unittest.TestCase):
    """T5: costura productiva real (heuristica `correccion urgente`).

    Fotos en formato real de la base + conexiones como produccion. Sin
    fotos reales ni detector local homologado hace `skip` honesto con
    razon `sin evidencia de calibración` (visible con `-rs`), nunca
    `assert True` silencioso.
    """

    def _exigir_evidencia(self):
        fotos, detector_ok = _rutas_evidencia()
        if not fotos or not detector_ok or not _pil_disponible():
            self.skipTest("sin evidencia de calibración")
        return fotos

    def _leer_foto(self, raiz_foto):
        raiz = os.path.normpath(
            os.path.join(os.path.dirname(__file__), "..", "..", ".."))
        return os.path.join(raiz, "evaluacion", "deteccion-pwa", "fotos", raiz_foto)

    def test_costura_productiva_recall_parcial(self):
        fotos = self._exigir_evidencia()
        with open(self._leer_foto(fotos[0]), "rb") as fh:
            imagen_bytes = fh.read()
        detecciones, regiones, rgb_red = _correr_costura(imagen_bytes)
        # Todo rostro detectado se oculta (decidir_regiones, sin relajar).
        self.assertEqual(
            sorted(r["tipo"] for r in regiones if r["tipo"] == "rostro"),
            ["rostro"] * sum(1 for d in detecciones if d["clase"] == "rostro"),
        )
        # Los pixeles cambian DENTRO de las regiones difuminadas...
        import io

        from PIL import Image

        img = Image.open(io.BytesIO(imagen_bytes)).convert("RGB")
        ancho, alto = img.size
        rgb_orig = img.tobytes()
        if regiones:
            self.assertTrue(bytes_dentro_cambian(
                rgb_orig, rgb_red, ancho, alto, regiones))
            # ...y quedan identicos FUERA de ellas.
            self.assertTrue(bytes_fuera_iguales(
                rgb_orig, rgb_red, ancho, alto, regiones))
        # Over-blur aceptado (prioridad privacidad): no es fallo del test.
        self.assertEqual(len(rgb_red), len(rgb_orig))

    def test_paridad_dev_prod(self):
        fotos = self._exigir_evidencia()
        with open(self._leer_foto(fotos[0]), "rb") as fh:
            imagen_bytes = fh.read()
        previo = os.environ.get("ORIGEN_DATO")
        salidas = {}
        try:
            for origen in ("simulado", "real"):
                os.environ["ORIGEN_DATO"] = origen
                salidas[origen] = _correr_costura(imagen_bytes)
        finally:
            if previo is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = previo
        # Mismos defaults -> regiones y bytes byte-identicos dev/prod.
        self.assertEqual(salidas["simulado"][1], salidas["real"][1])
        self.assertEqual(salidas["simulado"][2], salidas["real"][2])


if __name__ == "__main__":
    unittest.main()
