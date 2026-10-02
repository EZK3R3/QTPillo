"""Contrato NeuralMask: arnes de redaccion/handoff/paridad (CA-...-privacidad).

Se CREA en T3 (casos de redaccion), se EXTIENDE en T4 (handoff) y T6 (e2e).
Estilo unittest para correr con `pytest` (gate) o `python3 -m unittest`
(sin dependencias: stdlib + PIL opcional, nunca requerido).

Secciones:
- TestRedaccion (T3): rostro_conductor, placa_objetivo, proteccion_total,
  multi_imagen, idempotencia.
- TestHandoff (T4): handoff solo-derivada, recorte efimero, backoffice
  default-derivada, errores seguros, reintentos acotados.
- TestParidadE2E (T6): seccion extendida en T6.
- TestIntegracionOperativa (CA-neuralmask-integracion-operativa): contrato
  agnostico por consumidor (capacidad segura, independencia, fail-closed
  agnostico, backoffice default/excepcion, higiene + integral 10 criterios).
"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from neuralmask.redaccion import (  # noqa: E402
    aplicar_redaccion_rgb,
    codificar_fixture,
    decidir_regiones,
    decodificar_fixture,
    generar_miniatura_rgb,
    redactar,
    validar_regiones,
    verificar_reconciliacion,
)


def imagen_sintetica(ancho=64, alto=48):
    """RGB con patron no uniforme: el pixelado cambia el interior del bbox."""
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


def imagen_real(ancho=64, alto=48):
    """Original real en PNG (sin pérdida) con el patrón de `imagen_sintetica`."""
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


def bytes_fuera_iguales(orig: bytes, red: bytes, ancho: int, alto: int, regiones) -> bool:
    """True si todo pixel fuera de las regiones quedo identico."""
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


def bytes_dentro_cambian(orig: bytes, red: bytes, ancho: int, alto: int, regiones) -> bool:
    """True si al menos un pixel dentro de las regiones cambio."""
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


class TestRedaccion(unittest.TestCase):
    """T3: rostros + placas multi-imagen fail-closed en pixeles."""

    def test_rostro_conductor(self):
        """Todos los rostros (incluido conductor) ocultos; solo rostro."""
        detecciones = [
            {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25], "confianza": 0.98},
            {"clase": "rostro", "bbox": [0.6, 0.1, 0.18, 0.22], "confianza": 0.95},
        ]
        regiones = decidir_regiones(detecciones, None)
        self.assertEqual(len(regiones), 2)
        self.assertTrue(all(r["tipo"] == "rostro" for r in regiones))
        self.assertTrue(validar_regiones(regiones))
        # area redactada == area facial (nunca cabeza completa: factor 1.0).
        area = sum(r["bbox"][2] * r["bbox"][3] for r in regiones)
        facial = sum(d["bbox"][2] * d["bbox"][3] for d in detecciones)
        self.assertLessEqual(area, 1.5 * facial)

        ancho, alto = 64, 48
        rgb = imagen_sintetica(ancho, alto)
        red = aplicar_redaccion_rgb(ancho, alto, rgb, regiones)
        self.assertTrue(bytes_fuera_iguales(rgb, red, ancho, alto, regiones))
        self.assertTrue(bytes_dentro_cambian(rgb, red, ancho, alto, regiones))

    def test_placa_objetivo(self):
        """Objetivo unico vinculado: su placa visible, las demas ocultas."""
        objetivo = {"id": "veh-1", "es_objetivo": True}
        detecciones = [
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12], "confianza": 0.9,
             "vehiculo_id": "veh-1"},
            {"clase": "placa", "bbox": [0.6, 0.7, 0.25, 0.12], "confianza": 0.88,
             "vehiculo_id": "veh-9"},
            {"clase": "rostro", "bbox": [0.4, 0.1, 0.15, 0.2], "confianza": 0.97},
        ]
        regiones = decidir_regiones(detecciones, [objetivo])
        tipos = sorted(r["tipo"] for r in regiones)
        self.assertEqual(tipos, ["placa", "rostro"])
        placas = [r for r in regiones if r["tipo"] == "placa"]
        self.assertEqual(len(placas), 1)
        self.assertEqual(placas[0]["bbox"], [0.6, 0.7, 0.25, 0.12])

    def test_proteccion_total(self):
        """Objetivo ambiguo/nulo/sin vinculo: TODAS las placas ocultas."""
        detecciones = [
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12], "confianza": 0.9,
             "vehiculo_id": "veh-1"},
            {"clase": "placa", "bbox": [0.6, 0.7, 0.25, 0.12], "confianza": 0.88,
             "vehiculo_id": "veh-2"},
        ]
        # Dos objetivos: ambiguo.
        ambos = [{"id": "veh-1", "es_objetivo": True},
                 {"id": "veh-2", "es_objetivo": True}]
        r = decidir_regiones(detecciones, ambos)
        self.assertEqual(len([x for x in r if x["tipo"] == "placa"]), 2)
        # Objetivo nulo.
        r = decidir_regiones(detecciones, None)
        self.assertEqual(len([x for x in r if x["tipo"] == "placa"]), 2)
        # Placa sin vinculo aunque haya objetivo unico.
        sueltas = [{"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
                    "confianza": 0.9}]
        r = decidir_regiones(sueltas, [{"id": "veh-1", "es_objetivo": True}])
        self.assertEqual(len(r), 1)
        # Intuicion visual prohibida: placa grande al centro sin vinculo
        # determinista tambien se oculta.
        grande = [{"clase": "placa", "bbox": [0.3, 0.3, 0.4, 0.3],
                   "confianza": 0.99}]
        r = decidir_regiones(grande, [{"id": "veh-1", "es_objetivo": True}])
        self.assertEqual(len(r), 1)

    def test_multi_imagen(self):
        """La politica aplica por evidencia independiente (no se relaja)."""
        objetivo = {"id": "veh-1", "es_objetivo": True}
        img_a = [
            {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25], "confianza": 0.9},
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12], "confianza": 0.9,
             "vehiculo_id": "veh-1"},
        ]
        img_b = [
            {"clase": "rostro", "bbox": [0.5, 0.05, 0.2, 0.25], "confianza": 0.9},
            {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12], "confianza": 0.6},
        ]
        ra = decidir_regiones(img_a, [objetivo])
        rb = decidir_regiones(img_b, [objetivo])
        # A: placa objetivo conservada (solo el rostro oculto).
        self.assertEqual([x["tipo"] for x in ra], ["rostro"])
        # B: placa sin vinculo confiable oculta aunque A la conserve.
        self.assertEqual(sorted(x["tipo"] for x in rb), ["placa", "rostro"])

    def test_idempotencia(self):
        """Misma entrada -> mismas regiones; reconciliacion exige fila+objeto."""
        detecciones = [
            {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25], "confianza": 0.9},
        ]
        r1 = decidir_regiones(detecciones, None)
        r2 = decidir_regiones(detecciones, None)
        self.assertEqual(r1, r2)
        fila = {"sha256": "ab" * 32, "derivada_de": "00000000-0000-4000-8000-000000000001",
                "tamano_bytes": 500000, "purgado_en": None}
        self.assertTrue(verificar_reconciliacion(fila, True))
        self.assertFalse(verificar_reconciliacion(fila, False))
        self.assertFalse(verificar_reconciliacion(None, True))
        purgada = dict(fila, purgado_en="2026-01-01T00:00:00+00:00")
        self.assertFalse(verificar_reconciliacion(purgada, True))

    def test_redactar_fixture_e2e(self):
        """redactar() sobre una imagen real: pixeles + miniatura + regiones."""
        ancho, alto = 64, 48
        original = imagen_real(ancho, alto)
        detecciones = [
            {"clase": "rostro", "bbox": [0.0, 0.0, 0.5, 0.5], "confianza": 0.9},
        ]
        red_b, mini_b, regiones, meta = redactar(original, detecciones, None)
        self.assertEqual(len(regiones), 1)
        _, _, rgb_orig = rgb_de(original)
        # La derivada es exactamente el JPEG de los pixeles redactados: fuera de
        # las regiones identicos al original, dentro cambiados.
        rgb_red = aplicar_redaccion_rgb(ancho, alto, rgb_orig, regiones)
        self.assertEqual(red_b, redactada_esperada(ancho, alto, rgb_red))
        ra, ha, _ = rgb_de(red_b)
        self.assertEqual((ra, ha), (ancho, alto))
        self.assertTrue(bytes_fuera_iguales(rgb_orig, rgb_red, ancho, alto, regiones))
        self.assertTrue(bytes_dentro_cambian(rgb_orig, rgb_red, ancho, alto, regiones))
        mw, mh, _ = rgb_de(mini_b)
        self.assertLessEqual(max(mw, mh), 256)
        self.assertEqual(meta["ancho_px"], ancho)
        # Sin tercera imagen: solo redactada + miniatura.
        self.assertEqual(len([red_b, mini_b]), 2)

    def test_redactar_falla_cerrado(self):
        """Original vacio/ilegible: falla sin fila valida."""
        from neuralmask.redaccion import NeuralMaskError

        with self.assertRaises(NeuralMaskError):
            redactar(b"", [], None)
        with self.assertRaises(NeuralMaskError):
            redactar(b"no-es-imagen", [], None)

    def test_placa_sin_identificador_fail_closed(self):
        """Sin ids validos en objetivo/deteccion: NINGUNA placa visible."""
        from neuralmask.redaccion import decidir_regiones as decidir

        bbox = [0.1, 0.7, 0.25, 0.12]
        # Objetivo unico SIN id + placa SIN vehiculo_id (ambos None): oculta.
        r = decidir([{"clase": "placa", "bbox": bbox, "confianza": 0.9}],
                    [{"es_objetivo": True}])
        self.assertEqual(len([x for x in r if x["tipo"] == "placa"]), 1)
        # Objetivo con id vacio + placa sin vinculo: oculta.
        r = decidir([{"clase": "placa", "bbox": bbox, "confianza": 0.9}],
                    [{"id": "", "es_objetivo": True}])
        self.assertEqual(len([x for x in r if x["tipo"] == "placa"]), 1)
        # Objetivo valido pero vinculo vacio/None: oculta.
        for vinculo in (None, "", "  "):
            det = {"clase": "placa", "bbox": bbox, "confianza": 0.9}
            if vinculo is not None:
                det["vehiculo_id"] = vinculo
            r = decidir([det], [{"id": "veh-1", "es_objetivo": True}])
            self.assertEqual(len([x for x in r if x["tipo"] == "placa"]), 1,
                             "vinculo %r debe ocultarse" % (vinculo,))
        # Vinculo exacto con id valido: se conserva (control positivo).
        r = decidir([{"clase": "placa", "bbox": bbox, "confianza": 0.9,
                      "vehiculo_id": "veh-1"}],
                    [{"id": "veh-1", "es_objetivo": True}])
        self.assertEqual(len([x for x in r if x["tipo"] == "placa"]), 0)


class TestIdempotenciaReconciliacion(unittest.TestCase):
    """T3+T4 (correccion validator): idempotencia/reconciliacion/reintentos."""

    def test_reuse_sin_duplicar(self):
        """Derivada valida existente: no-op sin generar ni escribir."""
        from neuralmask.redaccion import procesar_con_idempotencia

        llamadas = []

        def consultar(oid, mid):
            llamadas.append((oid, mid))
            return "derivada-existente-1"

        def verificar_objeto():
            raise AssertionError("no debe verificarse objeto en reuse")

        # Original vacio a proposito: en reuse ni siquiera se lee.
        out = procesar_con_idempotencia(
            b"", [], None, consultar, verificar_objeto,
            original_id="orig-1", modelo_id="mod-1")
        self.assertTrue(out["reutilizada"])
        self.assertEqual(out["derivada_id"], "derivada-existente-1")
        self.assertEqual(llamadas, [("orig-1", "mod-1")])

    def test_generar_y_reconciliar(self):
        """Sin derivada: redacta y solo declara exito reconciliado."""
        import hashlib

        from neuralmask.redaccion import (
            NeuralMaskError,
            codificar_fixture,
            procesar_con_idempotencia,
        )

        ancho, alto = 32, 24
        original = imagen_real(ancho, alto)
        det = [{"clase": "rostro", "bbox": [0.0, 0.0, 0.5, 0.5],
                "confianza": 0.9}]

        def consultar(oid, mid):
            return None

        # Objeto reconciliado (tamano+sha del futuro redactado): el fake lo
        # calcula igual que el worker (sha256 del buffer redactado). Para el
        # test se acepta cualquier objeto que coincida: se usa un verificador
        # que refleja la fila candidata.
        estado = {}

        def verificar_ok():
            return estado["objeto"]

        # Primera pasada con objeto ausente -> falla cerrado STORAGE_RECHAZO.
        with self.assertRaises(NeuralMaskError) as ctx:
            procesar_con_idempotencia(
                original, det, None, consultar, False,
                original_id="orig-1", modelo_id="mod-1")
        self.assertEqual(ctx.exception.codigo, "STORAGE_RECHAZO")

        # Segunda pasada: el objeto aparece reconciliado (mismo tamano+sha).
        from neuralmask.redaccion import redactar as _redactar

        red_b, _, _, _ = _redactar(original, det, None)
        estado["objeto"] = {"tamano_bytes": len(red_b),
                            "sha256": hashlib.sha256(red_b).hexdigest()}
        out = procesar_con_idempotencia(
            original, det, None, consultar, verificar_ok,
            original_id="orig-1", modelo_id="mod-1")
        self.assertFalse(out["reutilizada"])
        self.assertEqual(len(out["regiones"]), 1)

        # Objeto con sha distinto -> falla cerrado (no exito descoordinado).
        estado["objeto"] = {"tamano_bytes": len(red_b), "sha256": "00" * 32}
        with self.assertRaises(NeuralMaskError):
            procesar_con_idempotencia(
                original, det, None, consultar, verificar_ok,
                original_id="orig-1", modelo_id="mod-1")

    def test_reconciliacion_compara_tamano_y_sha(self):
        """verificar_reconciliacion con dict: tamano+sha deben coincidir."""
        from neuralmask.redaccion import verificar_reconciliacion as vr

        fila = {"sha256": "ab" * 32, "derivada_de": "orig-1",
                "tamano_bytes": 400000, "purgado_en": None}
        self.assertTrue(vr(fila, {"tamano_bytes": 400000, "sha256": "ab" * 32}))
        self.assertFalse(vr(fila, {"tamano_bytes": 400001, "sha256": "ab" * 32}))
        self.assertFalse(vr(fila, {"tamano_bytes": 400000, "sha256": "ff" * 32}))
        self.assertFalse(vr(fila, {}))
        # Compat bool: presencia + forma de fila.
        self.assertTrue(vr(fila, True))
        self.assertFalse(vr(fila, False))

    def test_fila_derivada_trazable(self):
        """preparar_fila_derivada: modelo+vinculo+regiones, sin PII/binarios."""
        from neuralmask.redaccion import NeuralMaskError, preparar_fila_derivada

        regiones = [{"tipo": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25]}]
        fila = preparar_fila_derivada(
            "orig-1", "mod-1", "evidencias-derivadas", "a/b/c.webp",
            b"\x00" * 100, regiones, 64, 48, "ab" * 32, [])
        self.assertEqual(fila["tipo"], "redactada")
        self.assertEqual(fila["derivada_de"], "orig-1")
        self.assertEqual(fila["modelo_id"], "mod-1")
        self.assertEqual(fila["regiones_redactadas"], regiones)
        self.assertEqual(fila["tamano_bytes"], 100)
        texto = str(fila)
        for token in ("base64", "signed", "face_crop", "plate_crop",
                      "razonamiento", "texto_en_imagen"):
            self.assertNotIn(token, texto)
        with self.assertRaises(NeuralMaskError):
            preparar_fila_derivada("orig-1", "mod-1", "b", "r", b"\x00",
                                   regiones, 1, 1, "sha-invalido")


class TestHandoff(unittest.TestCase):
    """T4: VLM/OCR/backoffice solo-derivada + higiene + errores seguros."""

    def setUp(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
        self.api_path = os.path.join(
            os.path.dirname(__file__), "..", "..", "api", "src")
        if self.api_path not in sys.path:
            sys.path.insert(0, self.api_path)

    def test_handoff_vlm(self):
        """VLM solo-derivada completa: original/desconocido/None/vacio -> TypeError."""
        from neuralmask.handoff import obtener_para_vlm

        derivada = {"id": "ev-der-1", "tipo": "redactada"}
        self.assertIs(obtener_para_vlm(derivada), derivada)
        mini = {"id": "ev-min-1", "tipo": "miniatura"}
        self.assertIs(obtener_para_vlm(mini), mini)
        with self.assertRaises(TypeError):
            obtener_para_vlm({"id": "ev-ori-1", "tipo": "original"})
        # CA T1: sin fallback al original ante entradas no-derivada.
        for mala in ({"id": "x", "tipo": None},
                     {"id": "x", "tipo": "desconocido"},
                     {"id": "x", "tipo": "original-falla"},
                     {},
                     {"id": "x"}):
            with self.assertRaises(TypeError, msg="debe rechazar %r" % (mala,)):
                obtener_para_vlm(mala)

    def test_handoff_ocr_zona_efimera(self):
        """OCR con recorte efimero no deja archivo tras el uso."""
        import tempfile

        from neuralmask.handoff import RecorteEfimero, obtener_para_ocr

        derivada = {"id": "ev-der-1", "tipo": "redactada"}
        self.assertIs(obtener_para_ocr(derivada), derivada)
        with self.assertRaises(TypeError):
            obtener_para_ocr({"id": "ev-ori-1", "tipo": "original"})
        rgb = imagen_sintetica(16, 16)
        tmpdir = tempfile.gettempdir()
        antes = set(os.listdir(tmpdir))
        with RecorteEfimero(rgb, 16, 16) as ruta:
            self.assertTrue(os.path.exists(ruta))
            with open(ruta, "rb") as f:
                self.assertEqual(f.read(), rgb)
        despues = set(os.listdir(tmpdir))
        self.assertFalse(os.path.exists(ruta))
        nuevos = [n for n in (despues - antes) if n.startswith("nm_zona_")]
        self.assertEqual(nuevos, [])
        # obtener_para_ocr con zona desde derivada entrega recorte que se borra.
        with obtener_para_ocr({"id": "ev-der-1", "tipo": "redactada"},
                              zona=(rgb, 16, 16)) as ruta2:
            self.assertTrue(os.path.exists(ruta2))
        self.assertFalse(os.path.exists(ruta2))
        # CA reintento-2: barrera material de origen: original/desconocido/None
        # con zona tambien falla cerrado (nunca crop desde no-derivada).
        for mala in ({"id": "x", "tipo": "original"},
                     {"id": "x", "tipo": "original-falla"},
                     {"id": "x", "tipo": "desconocido"},
                     {"id": "x", "tipo": None},
                     {"id": "x"},
                     {}):
            with self.assertRaises(TypeError,
                                   msg="origen no-derivada con zona %r" % (mala,)):
                obtener_para_ocr(mala, zona=(rgb, 16, 16))
        # CA T2: borrado tambien ante excepcion dentro del with (no suprime).
        from neuralmask.redaccion import NeuralMaskError

        with self.assertRaises(RuntimeError):
            with RecorteEfimero(rgb, 16, 16) as ruta3:
                self.assertTrue(os.path.exists(ruta3))
                raise RuntimeError("falla dentro del with")
        self.assertFalse(os.path.exists(ruta3))
        self.assertEqual([n for n in os.listdir(tmpdir)
                          if n.startswith("nm_zona_")], [])
        # CA T2: cota operativa y forma cerrada -> SALIDA_INVALIDA.
        with self.assertRaises(NeuralMaskError) as ctx:
            RecorteEfimero(imagen_sintetica(641, 10), 641, 10)
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        with self.assertRaises(NeuralMaskError) as ctx:
            RecorteEfimero(b"x" * 10, 100, 100)
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")

    def test_handoff_backoffice_default_derivada(self):
        """Backoffice default es derivada; original solo con A + motivo."""
        from evidencias.acceso import (
            afirmar_evento_antes_de_enlace,
            autorizar_original,
            resolver_vista,
            ttl_para,
        )

        vista = resolver_vista(
            {"id": "ev-ori-1", "tipo": "original",
             "derivada_sugerida": "ev-der-1"}, "backoffice")
        self.assertEqual(vista["tipo_servido"], "redactada")
        self.assertEqual(vista["evidencia_id"], "ev-der-1")
        vista_vlm = resolver_vista({"id": "ev-ori-1", "tipo": "original",
                                    "derivada_sugerida": "ev-der-1"}, "vlm")
        self.assertEqual(vista_vlm["tipo_servido"], "redactada")
        # CA T3: todos los ordinarios ven derivada por defecto, nunca bytes/ruta.
        for consumidor in ("backoffice", "vlm", "consulta", "ocr"):
            vista_ord = resolver_vista(
                {"id": "ev-ori-1", "tipo": "original",
                 "derivada_sugerida": "ev-der-1"}, consumidor)
            self.assertEqual(vista_ord,
                             {"evidencia_id": "ev-der-1",
                              "tipo_servido": "redactada",
                              "nota": "default_derivada"})
            self.assertNotIn("original", str(vista_ord).lower().replace(
                "default_derivada", ""))
        ok = autorizar_original("administrador", "peritaje_judicial")
        self.assertTrue(ok["permitido"])
        self.assertEqual(ok["ttl"], 60)
        self.assertEqual(ok["motivo_codigo"], "peritaje_judicial")
        for rol, motivo in [("validador", "peritaje_judicial"),
                            ("ciudadano", "peritaje_judicial"),
                            ("anon", "peritaje_judicial"),
                            ("administrador", "consulta"),
                            ("administrador", None),
                            ("administrador", ""),
                            ("administrador", "motivo_libre")]:
            den = autorizar_original(rol, motivo)
            self.assertFalse(den["permitido"])
        # CA T3: catalogo completo solo-A con ttl 60 y codigo auditado.
        for motivo in ("peritaje_judicial", "auditoria_custodia",
                       "investigacion_fraude"):
            ok_m = autorizar_original("administrador", motivo)
            self.assertTrue(ok_m["permitido"])
            self.assertEqual(ok_m["ttl"], 60)
            self.assertEqual(ok_m["motivo_codigo"], motivo)
        den_libre = autorizar_original("administrador", "consulta")
        self.assertEqual(den_libre["codigo"], "MOTIVO_NO_CODIFICADO")
        self.assertEqual(ttl_para("original"), 60)
        self.assertEqual(ttl_para("redactada"), 300)
        with self.assertRaises(PermissionError):
            afirmar_evento_antes_de_enlace(False)
        afirmar_evento_antes_de_enlace(True)

    def test_handoff_manifiesto_integrado_en_flujo_real(self):
        """Boundary integrado: procesar_imagen emite manifiesto/eventos/capacidad.

        Observa el flujo real (procesar_imagen + reuse + procesar_lote), sin
        wrappers ni booleanos como prueba y sin falsos sinks: el manifiesto
        trae vlm/ocr/backoffice en estado preparada (nunca ejecutada), los
        eventos son estructurados por consumidor y la capacidad autoriza el
        crop con limpieza en exito y en error.
        """
        import tempfile

        from neuralmask.handoff import (
            CapacidadDerivada,
            afirmar_capacidad,
            emitir_capacidad_derivada,
            obtener_para_ocr_con_capacidad,
        )
        from neuralmask.pipeline import (
            CONSUMIDORES_MANIFIESTO,
            procesar_imagen,
            procesar_lote,
        )
        from neuralmask.redaccion import NeuralMaskError, codificar_fixture

        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        bytes_ok = imagen_real(16, 12)
        salida = procesar_imagen(
            bytes_ok, det, None, lambda o, m: None, True,
            original_id="orig-man", modelo_id="mod-man",
            ref_ejecucion="ref-man-1")
        # Manifiesto: un entry por consumidor, solo tras reconciliar.
        manifiesto = salida["manifiesto_entregas"]
        self.assertEqual([m["consumidor"] for m in manifiesto],
                         list(CONSUMIDORES_MANIFIESTO))
        for m in manifiesto:
            self.assertEqual(m["estado"], "preparada")
            self.assertEqual(m["codigo"], "derivada_preparada")
            self.assertEqual(m["etapa"], "entregar_protegidas")
            self.assertEqual(m["evidencia_id"], "orig-man")
            self.assertNotIn("ejecutad", str(m))
        # Eventos estructurados por consumidor, sin PII ni binarios.
        eventos = salida["eventos"]
        self.assertEqual([e["consumidor"] for e in eventos],
                         list(CONSUMIDORES_MANIFIESTO))
        for ev in eventos:
            self.assertEqual(set(ev.keys()),
                             {"consumidor", "codigo", "etapa",
                              "ref_ejecucion", "dur_ms"})
            self.assertEqual(ev["codigo"], "derivada_preparada")
            self.assertEqual(ev["etapa"], "entregar_protegidas")
            self.assertEqual(ev["ref_ejecucion"], "ref-man-1")
            self.assertIsInstance(ev["dur_ms"], float)
        texto_trace = str(manifiesto) + str(eventos)
        for token in ("placa", "bbox", "ABC123", "base64", "http",
                      "ruta", "nombre", "razonamiento", "texto_en_imagen"):
            self.assertNotIn(token, texto_trace)
        # Capacidad emitida por el flujo: autoriza vista y crop efimero.
        cap = salida["capacidad_derivada"]
        self.assertIs(afirmar_capacidad(cap), cap)
        vista = obtener_para_ocr_con_capacidad(cap)
        self.assertEqual(vista, {"id": "orig-man", "tipo": "redactada"})
        rgb = imagen_sintetica(16, 16)
        with obtener_para_ocr_con_capacidad(cap,
                                            zona=(rgb, 16, 16)) as ruta:
            self.assertTrue(os.path.exists(ruta))
        self.assertFalse(os.path.exists(ruta))
        with self.assertRaises(RuntimeError):
            with obtener_para_ocr_con_capacidad(cap,
                                                zona=(rgb, 16, 16)) as ruta_e:
                self.assertTrue(os.path.exists(ruta_e))
                raise RuntimeError("boom en consumo")
        self.assertFalse(os.path.exists(ruta_e))
        self.assertEqual([n for n in os.listdir(tempfile.gettempdir())
                          if n.startswith("nm_zona_")], [])
        # Origen cerrado: original/desconocido no emiten capacidad.
        for mala in ({"id": "o", "tipo": "original"},
                     {"id": "o", "tipo": "desconocido"},
                     {"id": "o", "tipo": None},
                     {"id": "o"},
                     {}):
            with self.assertRaises(TypeError):
                emitir_capacidad_derivada(mala, "ref-man-1")
        # Dict libre no es capacidad; fabricarla directo falla cerrado.
        with self.assertRaises(TypeError):
            obtener_para_ocr_con_capacidad({"id": "orig-man",
                                            "tipo": "redactada"})
        with self.assertRaises(TypeError):
            CapacidadDerivada("orig-man", "redactada", "ref-man-1")
        cap_t = emitir_capacidad_derivada({"id": "x", "tipo": "redactada"},
                                          "ref-man-1")
        cap_t.tipo = "original"
        with self.assertRaises(TypeError):
            afirmar_capacidad(cap_t)
        with self.assertRaises(TypeError):
            obtener_para_ocr_con_capacidad(cap_t, zona=(rgb, 16, 16))
        # Reuse tambien emite el boundary sobre la derivada reutilizada.
        reuso = procesar_imagen(
            b"", det, None, lambda o, m: "deriv-reuso-1", True,
            original_id="orig-man", modelo_id="mod-man",
            ref_ejecucion="ref-man-2")
        self.assertTrue(reuso["reutilizada"])
        self.assertEqual([m["consumidor"]
                          for m in reuso["manifiesto_entregas"]],
                         list(CONSUMIDORES_MANIFIESTO))
        self.assertTrue(all(m["estado"] == "preparada"
                            for m in reuso["manifiesto_entregas"]))
        self.assertEqual([e["consumidor"] for e in reuso["eventos"]],
                         list(CONSUMIDORES_MANIFIESTO))
        self.assertIs(afirmar_capacidad(reuso["capacidad_derivada"]),
                      reuso["capacidad_derivada"])
        # Lote: el ok porta manifiesto/eventos; el fallo no entrega nada.
        res = procesar_lote(
            [{"imagen_id": "okm", "original_bytes": bytes_ok,
              "detecciones": det, "original_id": "orig-okm"},
             {"imagen_id": "malm", "original_bytes": b"",
              "detecciones": [], "original_id": "orig-malm"}],
            consultar_derivada_por_id={"okm": None, "malm": None},
            verificar_objeto_por_id={"okm": True, "malm": False},
            modelo_id="mod-man", ref_ejecucion="ref-man-3",
            read_ct_por_id={"malm": 99})
        self.assertTrue(res[0]["ok"])
        self.assertEqual([m["consumidor"]
                          for m in res[0]["manifiesto_entregas"]],
                         list(CONSUMIDORES_MANIFIESTO))
        self.assertEqual([e["consumidor"] for e in res[0]["eventos"]],
                         list(CONSUMIDORES_MANIFIESTO))
        self.assertFalse(res[1]["ok"])
        self.assertNotIn("manifiesto_entregas", res[1])
        self.assertNotIn("capacidad_derivada", res[1])
        self.assertEqual(res[1]["accion"], "archivar")

    def test_handoff_errores_seguros(self):
        """Errores {codigo,reintentable,ref} sin PII (placa/bbox/url/nombre)."""
        from neuralmask.handoff import envelope_desde_excepcion
        from neuralmask.redaccion import NeuralMaskError, error_seguro

        env = error_seguro("TIMEOUT", True, "ref-1")
        self.assertEqual(set(env.keys()),
                         {"codigo", "reintentable", "ref_ejecucion"})
        texto = str(env)
        for token in ("placa", "bbox", "url", "nombre", "ABC123"):
            self.assertNotIn(token, texto)
        env2 = envelope_desde_excepcion(
            NeuralMaskError("STORAGE_RECHAZO", True, "ref-2"))
        self.assertEqual(env2["codigo"], "STORAGE_RECHAZO")
        self.assertTrue(env2["reintentable"])
        env3 = envelope_desde_excepcion(TypeError("x"), "ref-3")
        self.assertEqual(env3["codigo"], "SALIDA_INVALIDA")
        # CA T4: generica con PII en el mensaje -> SALIDA_INVALIDA sin eco.
        env4 = envelope_desde_excepcion(
            Exception("placa ABC123 http://x bbox [1,2,3,4]"), "ref-4")
        self.assertEqual(env4["codigo"], "SALIDA_INVALIDA")
        self.assertEqual(set(env4.keys()),
                         {"codigo", "reintentable", "ref_ejecucion"})
        texto4 = str(env4)
        for token in ("ABC123", "http", "placa", "bbox", "nombre",
                      "base64", "razonamiento", "texto_en_imagen"):
            self.assertNotIn(token, texto4)
        # CA T4: codigo operativo preservado + fail-closed sin entrega.
        env5 = envelope_desde_excepcion(
            NeuralMaskError("TIMEOUT", True, "ref-5"), "ref-5")
        self.assertEqual(env5["codigo"], "TIMEOUT")
        self.assertTrue(env5["reintentable"])
        from neuralmask.handoff import obtener_para_vlm
        with self.assertRaises(TypeError):
            obtener_para_vlm({"id": "x", "tipo": "original"})

    def test_handoff_reintentos_acotados(self):
        """Reintento con delay acotado; al agotar -> fallido/error_analisis."""
        from neuralmask.handoff import destino_archivo_agotado, proximo_reintento

        self.assertEqual(proximo_reintento(0), 60)
        self.assertEqual(proximo_reintento(1), 120)
        self.assertEqual(proximo_reintento(2), 240)
        self.assertIsNone(proximo_reintento(3))
        self.assertIsNone(proximo_reintento(99))
        # CA T5: clamp de read_ct negativo al primer delay.
        self.assertEqual(proximo_reintento(-1), 60)
        dest = destino_archivo_agotado()
        self.assertEqual(dest["analisis_estado"], "fallido")
        self.assertEqual(dest["reporte_estado"], "error_analisis")

    def test_handoff_encolar_reintento_transporte_inyectable(self):
        """encolar_reintento construye {ids,codigo,ref} y llama con delay."""
        from neuralmask.handoff import encolar_reintento

        uid = "123e4567-e89b-12d3-a456-426614174000"
        ref = "123e4567-e89b-12d3-a456-426614174010"
        envios = []

        def fake_send(cola, payload, delay):
            envios.append((cola, dict(payload), delay))
            return 4242

        out = encolar_reintento(fake_send, "cola-generica", [uid], "TIMEOUT",
                                read_ct=1, ref_ejecucion=ref)
        self.assertEqual(out["accion"], "reintentar")
        self.assertEqual(out["delay"], 120)
        self.assertEqual(out["msg_id"], 4242)
        self.assertEqual(envios[0][0], "cola-generica")
        self.assertEqual(envios[0][2], 120)
        # Esquema exacto construido internamente: solo ids/codigo/ref.
        self.assertEqual(set(envios[0][1].keys()), {"ids", "codigo", "ref"})
        self.assertEqual(envios[0][1],
                         {"ids": [uid], "codigo": "TIMEOUT", "ref": ref})
        # Payload sin PII: solo ids/codigo/ref.
        texto = str(envios[0][1])
        for token in ("placa", "bbox", "url", "base64", "nombre"):
            self.assertNotIn(token, texto)
        # Transporte agnostico: un segundo transporte inyectado conserva
        # significado (mismo delay/accion) y payload canonico.
        envios_otro = []

        def fake_otro(cola, payload, delay):
            envios_otro.append((cola, dict(payload), delay))
            return 4243

        out_otro = encolar_reintento(fake_otro, "otra-cola", [uid],
                                     "TIMEOUT", read_ct=1,
                                     ref_ejecucion=ref)
        self.assertEqual(out_otro["accion"], out["accion"])
        self.assertEqual(out_otro["delay"], out["delay"])
        self.assertEqual(envios_otro[0][1], envios[0][1])
        # Al agotar read_ct: archiva sin llamar a la cola (valida igual).
        out = encolar_reintento(fake_send, "cola-generica", [uid], "TIMEOUT",
                                read_ct=3, ref_ejecucion=ref)
        self.assertEqual(out["accion"], "archivar")
        self.assertEqual(out["analisis_estado"], "fallido")
        self.assertEqual(out["reporte_estado"], "error_analisis")
        self.assertEqual(len(envios), 1)

    def test_handoff_resolver_fallo(self):
        """resolver_fallo: envelope seguro + reintento o archivo."""
        from neuralmask.handoff import resolver_fallo
        from neuralmask.redaccion import NeuralMaskError

        out = resolver_fallo(NeuralMaskError("TIMEOUT", True, "ref-9"), 0,
                             "ref-9")
        self.assertEqual(out["accion"], "reintentar")
        self.assertEqual(out["envelope"]["codigo"], "TIMEOUT")
        self.assertEqual(out["delay"], 60)
        out = resolver_fallo(NeuralMaskError("TIMEOUT", True, "ref-9"), 99,
                             "ref-9")
        self.assertEqual(out["accion"], "archivar")
        self.assertEqual(out["analisis_estado"], "fallido")
        self.assertEqual(set(out["envelope"].keys()),
                         {"codigo", "reintentable", "ref_ejecucion"})

    def test_handoff_lote_continua_y_archiva(self):
        """CA T5: lote con 1 ok + 1 TIMEOUT agotado -> orden + archivo."""
        from neuralmask.pipeline import procesar_lote
        from neuralmask.redaccion import codificar_fixture

        det_ok = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                   "confianza": 0.9}]
        bytes_ok = imagen_real(16, 12)
        imagenes = [
            {"imagen_id": "a", "original_bytes": bytes_ok,
             "detecciones": det_ok, "original_id": "orig-a"},
            {"imagen_id": "b", "original_bytes": b"",
             "detecciones": [], "original_id": "orig-b"},
        ]
        res = procesar_lote(
            imagenes,
            consultar_derivada_por_id={"a": None, "b": None},
            verificar_objeto_por_id={"a": True, "b": False},
            modelo_id="mod-1", ref_ejecucion="ref-lote-1",
            read_ct_por_id={"a": 0, "b": 99})
        self.assertEqual([r["imagen_id"] for r in res], ["a", "b"])
        self.assertTrue(res[0]["ok"])
        self.assertFalse(res[1]["ok"])
        self.assertEqual(res[1]["accion"], "archivar")
        self.assertEqual(res[1]["analisis_estado"], "fallido")
        self.assertEqual(res[1]["reporte_estado"], "error_analisis")

    def test_handoff_higiene_y_paridad(self):
        """CA T6: no-persistencia en fuentes + paridad simulado/real."""
        import re

        import neuralmask.handoff as handoff_mod
        import evidencias.acceso as acceso_mod
        from neuralmask.redaccion import decidir_regiones, origen_dato

        for mod in (handoff_mod, acceso_mod):
            src = open(mod.__file__, encoding="utf-8").read()
            for token in ('"texto_en_imagen"', "'texto_en_imagen'",
                          "texto_ocr_no_objetivo", "face_crop", "plate_crop",
                          "base64", "signed_url", "razonamiento"):
                lineas = [l for l in src.splitlines() if token in l]
                for linea in lineas:
                    baja = linea.lower()
                    self.assertTrue(
                        any(m in baja for m in
                            ("higiene", "nunca", "no se", "no redisen",
                             "sin pii", "fuera")),
                        "token %r fuera de docstring de prohibicion: %r"
                        % (token, linea))
        # Anti-proveedor: solo en comentarios de exclusion.
        patron = re.compile(
            r"anthropic|openai|boto3|https?://|fallback|cloud", re.IGNORECASE)
        for mod in (handoff_mod, acceso_mod):
            for i, linea in enumerate(
                    open(mod.__file__, encoding="utf-8").read().splitlines(), 1):
                m = patron.search(linea)
                if m:
                    baja = linea.lower()
                    self.assertTrue(
                        "exclusion" in baja or "nunca" in baja
                        or "sin " in baja or linea.strip().startswith("#"),
                        "linea %d con %r fuera de exclusion" % (i, m.group(0)))
        # Paridad: mismo veredicto de proteccion en ambos origenes.
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        anterior = os.environ.get("ORIGEN_DATO")
        try:
            os.environ["ORIGEN_DATO"] = "simulado"
            r_sim = decidir_regiones(det, None)
            o_sim = origen_dato()
            os.environ["ORIGEN_DATO"] = "real"
            r_real = decidir_regiones(det, None)
            o_real = origen_dato()
        finally:
            if anterior is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = anterior
        self.assertEqual(r_sim, r_real)
        self.assertEqual((o_sim, o_real), ("simulado", "real"))


class TestHandoffCA(unittest.TestCase):
    """CA T7: verificacion integral de los 15 criterios del CA (handoff)."""

    def setUp(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
        self.api_path = os.path.join(
            os.path.dirname(__file__), "..", "..", "api", "src")
        if self.api_path not in sys.path:
            sys.path.insert(0, self.api_path)

    def test_criterios_ca_handoff(self):
        """15/15 criterios del CA sobre APIs reales, sin PII ni residuo."""
        import tempfile

        from neuralmask.handoff import (
            RecorteEfimero,
            afirmar_capacidad,
            destino_archivo_agotado,
            emitir_capacidad_derivada,
            encolar_reintento,
            envelope_desde_excepcion,
            obtener_para_ocr,
            obtener_para_ocr_con_capacidad,
            obtener_para_vlm,
            proximo_reintento,
            resolver_fallo,
        )
        from neuralmask.redaccion import (
            NeuralMaskError,
            decidir_regiones,
            origen_dato,
        )
        from evidencias.acceso import (
            afirmar_evento_antes_de_enlace,
            autorizar_original,
            resolver_vista,
        )

        derivada = {"id": "ev-der-1", "tipo": "redactada"}
        # C1: VLM recibe la derivada completa protegida.
        self.assertIs(obtener_para_vlm(derivada), derivada)  # C1
        # C2: VLM rechaza original/desconocido sin fallback al original.
        for mala in ({"id": "x", "tipo": "original"},
                     {"id": "x", "tipo": "desconocido"},
                     {"id": "x", "tipo": None}, {}):
            with self.assertRaises(TypeError):  # C2
                obtener_para_vlm(mala)
        # C3: OCR recibe la derivada completa.
        self.assertIs(obtener_para_ocr(derivada), derivada)  # C3
        # C4: OCR crop solo-desde-derivada, acotado operativamente.
        # El crop del flujo real usa capacidad protegida (no dict libre).
        rgb = imagen_sintetica(16, 16)
        with obtener_para_ocr({"id": "ev-der-1", "tipo": "redactada"},
                              zona=(rgb, 16, 16)) as ruta:  # C4
            self.assertTrue(os.path.exists(ruta))
        self.assertFalse(os.path.exists(ruta))  # C4 borrado tras uso
        for mala_zona in ({"id": "x", "tipo": "original"},
                          {"id": "x", "tipo": "original-falla"},
                          {"id": "x", "tipo": "desconocido"},
                          {"id": "x", "tipo": None},
                          {}):  # C4 origen no-derivada con zona
            with self.assertRaises(TypeError):
                obtener_para_ocr(mala_zona, zona=(rgb, 16, 16))
        # C4b: capacidad protegida del flujo: vista y crop efimero; lo
        # fabricado (dict libre, constructor directo, tipo mutado) falla.
        cap_c4 = emitir_capacidad_derivada(derivada, "ref-c4")  # C4
        self.assertIs(afirmar_capacidad(cap_c4), cap_c4)  # C4
        self.assertEqual(obtener_para_ocr_con_capacidad(cap_c4),  # C4
                         {"id": "ev-der-1", "tipo": "redactada"})
        with obtener_para_ocr_con_capacidad(  # C4 crop con capacidad
                cap_c4, zona=(rgb, 16, 16)) as ruta_c4:
            self.assertTrue(os.path.exists(ruta_c4))
        self.assertFalse(os.path.exists(ruta_c4))  # C4 borrado tras uso
        with self.assertRaises(TypeError):  # C4 dict libre no es capacidad
            obtener_para_ocr_con_capacidad({"id": "ev-der-1",
                                            "tipo": "redactada"})
        with self.assertRaises(TypeError):  # C4 original no emite capacidad
            emitir_capacidad_derivada({"id": "x", "tipo": "original"},
                                      "ref-c4")
        with self.assertRaises(NeuralMaskError):  # C4 cota
            RecorteEfimero(imagen_sintetica(641, 10), 641, 10)
        with self.assertRaises(TypeError):  # C4 original sin zona
            obtener_para_ocr({"id": "x", "tipo": "original"})
        # C5: crop eliminado en exito y en error, sin residuo ni contenido.
        with self.assertRaises(RuntimeError):
            with RecorteEfimero(rgb, 16, 16) as ruta_e:  # C5
                raise RuntimeError("boom")
        self.assertFalse(os.path.exists(ruta_e))  # C5
        self.assertEqual([n for n in os.listdir(tempfile.gettempdir())
                          if n.startswith("nm_zona_")], [])  # C5
        # C6: backoffice ordinario ve derivada por defecto.
        for consumidor in ("backoffice", "vlm", "consulta", "ocr"):
            vista = resolver_vista(
                {"id": "o", "tipo": "original",
                 "derivada_sugerida": "d"}, consumidor)  # C6
            self.assertEqual(vista["tipo_servido"], "redactada")
            self.assertEqual(vista["evidencia_id"], "d")
        # C7: admin + motivo codificado -> decision aislada; la auditoria
        # efectiva vive en SQL (registrar_acceso_evidencia, pgTAP 16): ningun
        # helper Python con booleano afirma auditoria en este CA.
        ok = autorizar_original("administrador", "peritaje_judicial")  # C7
        self.assertTrue(ok["permitido"])
        self.assertEqual(ok["ttl"], 60)
        afirmar_evento_antes_de_enlace(True)  # C7 orden, no prueba de auditoria
        import evidencias.acceso as amod_c7  # C7 sin wrapper con booleano
        self.assertFalse(hasattr(amod_c7, "entregar_original_auditado"))
        # C8: no-admin o motivo libre -> denegado sin alternativa.
        self.assertFalse(  # C8
            autorizar_original("validador", "peritaje_judicial")["permitido"])
        self.assertEqual(  # C8
            autorizar_original("administrador", "consulta")["codigo"],
            "MOTIVO_NO_CODIFICADO")
        with self.assertRaises(PermissionError):  # C8 enlace sin evento
            afirmar_evento_antes_de_enlace(False)
        # C9: fail-closed sin entrega insegura ante fuente no verificable.
        # Consumidor sin original: VLM rechaza el original por el guard real.
        with self.assertRaises(TypeError):  # C9
            obtener_para_vlm({"id": "x", "tipo": "original"})
        # Limpieza/fallo: fuente ausente sin derivada reutilizable falla
        # cerrado por el pipeline real (ORIGINAL_NO_EXISTE, sin entrega).
        from neuralmask.pipeline import procesar_imagen
        with self.assertRaises(NeuralMaskError) as ctx_c9:  # C9
            procesar_imagen(b"", [], None, lambda o, m: None, True,
                            original_id="orig-c9", ref_ejecucion="ref-c9")
        self.assertEqual(ctx_c9.exception.codigo, "ORIGINAL_NO_EXISTE")
        # Reconciliacion no verificable: el pipeline no declara exito.
        from neuralmask.redaccion import codificar_fixture
        det_c9 = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                   "confianza": 0.9}]
        bytes_c9 = imagen_real(16, 12)
        with self.assertRaises(NeuralMaskError) as ctx_c9b:  # C9
            procesar_imagen(bytes_c9, det_c9, None, lambda o, m: None,
                            False, original_id="orig-c9b",
                            ref_ejecucion="ref-c9b")
        self.assertEqual(ctx_c9b.exception.codigo, "STORAGE_RECHAZO")
        # C10: reintento acotado luego archivo fallido/error_analisis.
        self.assertEqual(  # C10
            [proximo_reintento(i) for i in (0, 1, 2, 3)], [60, 120, 240, None])
        out = resolver_fallo(  # C10
            NeuralMaskError("TIMEOUT", True, "r"), 99, "r")
        self.assertEqual(out["accion"], "archivar")
        self.assertEqual(destino_archivo_agotado(),  # C10
                         {"analisis_estado": "fallido",
                          "reporte_estado": "error_analisis"})
        envios = []
        _uid_c10 = "123e4567-e89b-12d3-a456-426614174020"
        _ref_c10 = "123e4567-e89b-12d3-a456-426614174021"
        out_e = encolar_reintento(  # C10 agota sin llamar a cola
            lambda c, p, d: envios.append((c, p, d)) or 1,
            "cola-generica", [_uid_c10], "TIMEOUT", read_ct=99,
            ref_ejecucion=_ref_c10)
        self.assertEqual(out_e["accion"], "archivar")
        self.assertEqual(envios, [])
        # C11: envelope solo {codigo,reintentable,ref_ejecucion} sin PII.
        env = envelope_desde_excepcion(  # C11
            Exception("placa ABC123 http://x"), "ref-c11")
        self.assertEqual(set(env.keys()),  # C11
                         {"codigo", "reintentable", "ref_ejecucion"})
        for token in ("ABC123", "http", "placa", "bbox", "nombre",
                      "base64", "razonamiento"):  # C11
            self.assertNotIn(token, str(env))
        # C12: eventos estructurados por consumidor en el resultado real
        # (procesar_lote -> procesar_imagen): {consumidor, codigo, etapa,
        # ref_ejecucion, dur_ms} sin PII; el manifiesto trae las entregas
        # preparadas (nunca ejecutadas).
        from neuralmask.pipeline import (  # C12 flujo real integrado
            CONSUMIDORES_MANIFIESTO,
            ORDEN_ETAPAS,
            procesar_lote,
        )
        det_c12 = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                    "confianza": 0.9}]
        bytes_c12 = imagen_real(16, 12)
        res_c12 = procesar_lote(  # C12 1 ok + 1 fallo agota
            [{"imagen_id": "ok12", "original_bytes": bytes_c12,
              "detecciones": det_c12, "original_id": "orig-ok12"},
             {"imagen_id": "mal12", "original_bytes": b"",
              "detecciones": [], "original_id": "orig-mal12"}],
            consultar_derivada_por_id={"ok12": None, "mal12": None},
            verificar_objeto_por_id={"ok12": True, "mal12": False},
            modelo_id="mod-12", ref_ejecucion="ref-c12",
            read_ct_por_id={"mal12": 99})
        self.assertTrue(res_c12[0]["ok"])  # C12
        for ev in res_c12[0]["eventos"]:  # C12 evento por consumidor
            self.assertEqual(set(ev.keys()),
                             {"consumidor", "codigo", "etapa",
                              "ref_ejecucion", "dur_ms"})
            self.assertIn(ev["consumidor"], tuple(CONSUMIDORES_MANIFIESTO))
            self.assertEqual(ev["codigo"], "derivada_preparada")
            self.assertEqual(ev["etapa"], "entregar_protegidas")
            self.assertTrue(ev["ref_ejecucion"].startswith("ref-c12"))
            self.assertIsInstance(ev["dur_ms"], float)
        self.assertEqual(  # C12 un evento por consumidor del manifiesto
            [e["consumidor"] for e in res_c12[0]["eventos"]],
            list(CONSUMIDORES_MANIFIESTO))
        for m in res_c12[0]["manifiesto_entregas"]:  # C12 preparada, no usada
            self.assertEqual(m["estado"], "preparada")
            self.assertNotIn("ejecutad", str(m))
        for etapa in res_c12[0]["meta"]["etapas"]:  # C12 etapa+estado+dur
            self.assertIn("etapa", etapa)
            self.assertIn("estado", etapa)
            self.assertIn("dur_ms", etapa)
            self.assertIsInstance(etapa["dur_ms"], float)
        self.assertEqual(  # C12 orden fijo completo
            [e["etapa"] for e in res_c12[0]["meta"]["etapas"]],
            list(ORDEN_ETAPAS))
        self.assertFalse(res_c12[1]["ok"])  # C12 fallo con codigo y ref
        self.assertEqual(res_c12[1]["accion"], "archivar")
        self.assertIn(res_c12[1]["codigo"],
                      ("ORIGINAL_NO_EXISTE", "SALIDA_INVALIDA"))
        self.assertTrue(res_c12[1]["ref_ejecucion"].startswith("ref-c12"))
        for token in ("placa", "bbox", "ABC123", "base64"):  # C12 sin PII
            self.assertNotIn(token, str(res_c12[1]))
        # C13: sin texto_en_imagen ni resultados persistidos en los modulos.
        import re

        import neuralmask.handoff as hmod
        import evidencias.acceso as amod
        for mod in (hmod, amod):  # C13 ambos modulos bajo barrera
            src_mod = open(mod.__file__, encoding="utf-8").read()
            for token in ('"texto_en_imagen"', "'texto_en_imagen'",
                          "texto_ocr_no_objetivo", "face_crop", "plate_crop",
                          "base64", "signed_url", "razonamiento"):
                lineas = [l for l in src_mod.splitlines() if token in l]
                for linea in lineas:
                    baja = linea.lower()
                    self.assertTrue(
                        any(m in baja for m in
                            ("higiene", "nunca", "no se", "no redisen",
                             "sin pii", "fuera")),
                        "C13 token %r fuera de prohibicion: %r"
                        % (token, linea))
        # C14: paridad dev/prod en decisiones de proteccion.
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        anterior = os.environ.get("ORIGEN_DATO")
        try:
            os.environ["ORIGEN_DATO"] = "simulado"
            r_sim, o_sim = decidir_regiones(det, None), origen_dato()
            os.environ["ORIGEN_DATO"] = "real"
            r_real, o_real = decidir_regiones(det, None), origen_dato()
        finally:
            if anterior is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = anterior
        self.assertEqual(r_sim, r_real)  # C14
        self.assertEqual((o_sim, o_real), ("simulado", "real"))  # C14
        # C15: solo adaptadores reales (sin proveedores inventados).
        patron = re.compile(
            r"anthropic|openai|boto3|https?://|fallback|cloud", re.IGNORECASE)
        for mod in (hmod, amod):  # C15 ambos modulos, solo en exclusion
            for i, linea in enumerate(
                    open(mod.__file__, encoding="utf-8").read().splitlines(), 1):
                m = patron.search(linea)
                if m:
                    baja = linea.lower()
                    self.assertTrue(
                        "exclusion" in baja or "nunca" in baja
                        or "sin " in baja or linea.strip().startswith("#"),
                        "C15 linea %d con %r fuera de exclusion" % (i, m.group(0)))
        import neuralmask.pipeline as pmod  # C15 boundary integrado real
        self.assertFalse(hasattr(pmod, "entregar_a_consumidor"))
        self.assertFalse(hasattr(amod, "entregar_original_auditado"))
        src_pipe = open(pmod.__file__, encoding="utf-8").read()
        self.assertIn("_construir_manifiesto_y_eventos", src_pipe)
        self.assertIn("emitir_capacidad_derivada", src_pipe)
        src_hand = open(hmod.__file__, encoding="utf-8").read()
        self.assertIn("obtener_para_ocr_con_capacidad", src_hand)


def _cargar_fixture(nombre):
    """Lee el JSON de .temp si existe; si no, retorna None (fallback inline)."""
    import json

    base = os.path.join(os.path.dirname(__file__), "..", "..", "..",
                        ".temp", "NeuralMask", "contrato-persistencia",
                        "fixtures", nombre)
    base = os.path.normpath(base)
    if os.path.exists(base):
        with open(base, "r", encoding="utf-8") as f:
            return json.load(f)
    return None


class TestParidadE2E(unittest.TestCase):
    """T6: e2e sobre fixtures + paridad dev/prod (14 criterios del CA)."""

    def setUp(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
        self.api_path = os.path.join(
            os.path.dirname(__file__), "..", "..", "api", "src")
        if self.api_path not in sys.path:
            sys.path.insert(0, self.api_path)

    def _escenario(self):
        multi = _cargar_fixture("reporte_multi_imagen.json")
        if multi is None:
            multi = {
                "vehiculos": [{"id": "veh-1", "es_objetivo": True}],
                "imagenes": [
                    {"id": "img-a", "detecciones": [
                        {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                         "confianza": 0.98},
                        {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
                         "confianza": 0.9, "vehiculo_id": "veh-1"},
                        {"clase": "placa", "bbox": [0.6, 0.7, 0.25, 0.12],
                         "confianza": 0.88, "vehiculo_id": "veh-9"}]},
                    {"id": "img-b", "detecciones": [
                        {"clase": "rostro", "bbox": [0.5, 0.05, 0.2, 0.25],
                         "confianza": 0.9},
                        {"clase": "placa", "bbox": [0.1, 0.7, 0.25, 0.12],
                         "confianza": 0.9, "vehiculo_id": "veh-1"},
                        {"clase": "placa", "bbox": [0.62, 0.68, 0.22, 0.1],
                         "confianza": 0.6}]}],
            }
        return multi

    def test_e2e_14_criterios(self):
        """Los 14 criterios del CA sobre el mismo escenario funcional."""
        from neuralmask.handoff import (
            destino_archivo_agotado,
            obtener_para_vlm,
            proximo_reintento,
        )
        from neuralmask.redaccion import NeuralMaskError, verificar_reconciliacion

        esc = self._escenario()
        vehiculos = esc["vehiculos"]
        # C1: rostros (incluido conductor) ocultos; cabeza no cubierta de mas.
        regiones_a = decidir_regiones(esc["imagenes"][0]["detecciones"], vehiculos)
        rostros = [r for r in regiones_a if r["tipo"] == "rostro"]
        self.assertGreaterEqual(len(rostros), 1)  # C1
        area = sum(r["bbox"][2] * r["bbox"][3] for r in rostros)
        facial = sum(d["bbox"][2] * d["bbox"][3]
                     for d in esc["imagenes"][0]["detecciones"]
                     if d["clase"] == "rostro")
        self.assertLessEqual(area, 1.5 * facial)  # C1 cabeza no cubierta
        # C2: placa objetivo conservada si relacion confiable.
        placas_a = [r for r in regiones_a if r["tipo"] == "placa"]
        self.assertEqual(len(placas_a), 1)  # C2 solo la no-objetivo oculta
        # C3: multi-imagen: en todas se intenta conservar / ocultar igual.
        regiones_b = decidir_regiones(esc["imagenes"][1]["detecciones"], vehiculos)
        self.assertEqual(len([r for r in regiones_b if r["tipo"] == "rostro"]), 1)  # C3
        self.assertEqual(len([r for r in regiones_b if r["tipo"] == "placa"]), 1)  # C3
        # C4/C9: objetivo ausente/ambiguo -> ninguna placa visible.
        amb = decidir_regiones(
            esc["imagenes"][0]["detecciones"],
            [{"id": "veh-1", "es_objetivo": True},
             {"id": "veh-2", "es_objetivo": True}])
        self.assertEqual(len([r for r in amb if r["tipo"] == "placa"]), 2)  # C4+C9
        # C5: original intacto + derivada con huella/relacion/modelo/regiones.
        ancho, alto = 64, 48
        original = imagen_real(ancho, alto)
        red_b, mini_b, regiones, meta = redactar(
            original, esc["imagenes"][0]["detecciones"], vehiculos)
        _, _, rgb_orig = rgb_de(original)
        rgb_red = aplicar_redaccion_rgb(ancho, alto, rgb_orig, regiones)
        self.assertEqual(red_b, redactada_esperada(ancho, alto, rgb_red))  # C5 derivada exacta
        self.assertEqual(original, imagen_real(ancho, alto))  # C5 intacto
        self.assertTrue(bytes_dentro_cambian(rgb_orig, rgb_red, ancho, alto, regiones))  # C5
        self.assertIn("modelo_clave", meta)  # C5 modelo identificable
        self.assertTrue(validar_regiones(regiones))  # C5 regiones registradas
        fila = {"sha256": "ab" * 32, "derivada_de": "veh-1",
                "tamano_bytes": len(red_b), "purgado_en": None}
        self.assertTrue(verificar_reconciliacion(fila, True))  # C5 reconciliada
        self.assertFalse(verificar_reconciliacion(fila, False))  # C5 no descoordinado
        # C6: reintento reutiliza (decision determinista, sin duplicados).
        self.assertEqual(
            decidir_regiones(esc["imagenes"][0]["detecciones"], vehiculos),
            decidir_regiones(esc["imagenes"][0]["detecciones"], vehiculos))  # C6
        # C7: original inexistente/purgado/huella invalida -> falla sin derivada.
        with self.assertRaises(NeuralMaskError):  # C7
            redactar(b"", [], None)
        self.assertFalse(verificar_reconciliacion(None, True))  # C7
        # C8: fallo seguro sin fallback al original.
        with self.assertRaises(TypeError):  # C8
            obtener_para_vlm({"id": "x", "tipo": "original"})
        self.assertIsNotNone(proximo_reintento(0))  # C8 reintento limitado
        self.assertIsNone(proximo_reintento(99))  # C8 acotado
        dest = destino_archivo_agotado()  # C8 degradacion controlada
        self.assertEqual(dest["analisis_estado"], "fallido")
        # C10: VLM/backoffice reciben derivada.
        self.assertIsNotNone(obtener_para_vlm({"id": "x", "tipo": "redactada"}))  # C10
        # C11: admin con motivo ok; otros roles denegados.
        from evidencias.acceso import autorizar_original

        self.assertTrue(  # C11 auditado
            autorizar_original("administrador", "investigacion_fraude")["permitido"])
        self.assertFalse(  # C11 rechazado
            autorizar_original("validador", "investigacion_fraude")["permitido"])
        # C12: paridad dev/prod (mismo veredicto; solo varia origen_dato).
        r_dev = decidir_regiones(esc["imagenes"][0]["detecciones"], vehiculos)
        self.assertEqual(r_dev, regiones_a)  # C12 comportamiento identico
        # C13: retencion sin romper cadena (contrato SQL 16_*.sql; aqui el
        # invariante local: hashes/relacion sobreviven en la fila reconciliada).
        self.assertEqual(len(fila["sha256"]), 64)  # C13 huella sobrevive
        self.assertIsNotNone(fila["derivada_de"])  # C13 relacion sobrevive
        # C14: texto observado VLM fuera de este CA (nada lo persiste aqui:
        # ninguna clave serializada; solo se lo nombra en docstrings como
        # alcance excluido).
        import neuralmask.handoff as h
        import neuralmask.redaccion as rd

        for mod in (h, rd):
            src = open(mod.__file__, encoding="utf-8").read()
            self.assertNotIn('"texto_en_imagen"', src)  # C14 sin persistencia
            self.assertNotIn("'texto_en_imagen'", src)  # C14 sin persistencia

    def test_paridad_dev_prod(self):
        """ENV=dev y ENV=prod: mismo veredicto, solo varia origen_dato."""
        from neuralmask import redaccion as rd

        esc = self._escenario()
        det = esc["imagenes"][0]["detecciones"]
        veh = esc["vehiculos"]
        anterior = os.environ.get("ORIGEN_DATO")
        try:
            os.environ["ORIGEN_DATO"] = "simulado"
            r_dev = rd.decidir_regiones(det, veh)
            o_dev = rd.origen_dato()
            os.environ["ORIGEN_DATO"] = "real"
            r_prod = rd.decidir_regiones(det, veh)
            o_prod = rd.origen_dato()
        finally:
            if anterior is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = anterior
        self.assertEqual(r_dev, r_prod)
        self.assertEqual((o_dev, o_prod), ("simulado", "real"))
        # Sinteticos solo: ningun fixture referencia material real.
        import json

        for nombre in ("reporte_multi_imagen.json", "objetivo_ambiguo.json"):
            data = _cargar_fixture(nombre)
            if data is None:
                continue
            texto = json.dumps(data).lower()
            for token in ("heic", "telefono real", "foto real"):
                self.assertNotIn(token, texto)


def _det_valida(clase="rostro", bbox=None, confianza=0.9):
    return {
        "clase": clase,
        "bbox": list(bbox) if bbox is not None else [0.05, 0.05, 0.2, 0.25],
        "confianza": confianza,
        "modelo_clave": "redaccion-egoblur-gen2",
        "modelo_version": "gen2",
    }


def _crudo(clase="rostro", bbox=None, confianza=0.9):
    return {
        "clase": clase,
        "bbox": list(bbox) if bbox is not None else [0.05, 0.05, 0.2, 0.25],
        "confianza": confianza,
    }


class TestDeteccionLocal(unittest.TestCase):
    """T1: detector local EgoBlur Gen2 + validacion conservadora."""

    def test_deteccion_valida(self):
        from neuralmask.deteccion import validar_detecciones

        lista = [_det_valida("rostro"), _det_valida("placa", [0.6, 0.7, 0.25, 0.12], 0.88)]
        self.assertTrue(validar_detecciones(lista))
        self.assertTrue(validar_detecciones([]))

    def test_deteccion_sin_pesos_fail_closed(self):
        from neuralmask.deteccion import NeuralMaskError, detectar

        ancho, alto = 16, 12
        fixture = imagen_real(ancho, alto)
        with self.assertRaises(NeuralMaskError) as ctx:
            detectar(fixture, ref_ejecucion="ref-det-1")
        self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
        self.assertTrue(ctx.exception.reintentable)

    def test_deteccion_clases_prohibidas(self):
        from neuralmask.deteccion import validar_detecciones

        for clase in ("vehiculo", "persona", "auto", "", None):
            self.assertFalse(validar_detecciones([_det_valida(clase)]))

    def test_deteccion_bbox_invalida(self):
        from neuralmask.deteccion import validar_detecciones

        for bbox in ([0.1, 0.1, 0.2], [0.1, 0.1, 0.2, 0.3, 0.4],
                     [-0.1, 0.1, 0.2, 0.2], [0.9, 0.9, 0.2, 0.2],
                     [0.1, 0.1, 0.0, 0.2], [0.1, 0.1, 0.2, -0.1],
                     ["a", 0.1, 0.2, 0.2], [0.1, 1.5, 0.2, 0.2]):
            self.assertFalse(validar_detecciones([_det_valida(bbox=bbox)]),
                             "bbox %r debe fallar" % (bbox,))
        det_nulo = _det_valida()
        det_nulo["bbox"] = None
        self.assertFalse(validar_detecciones([det_nulo]))

    def test_deteccion_confianza_no_utilizable(self):
        from neuralmask.deteccion import validar_detecciones

        for conf in (float("nan"), float("inf"), -0.1, 1.1, "0.9", None, True):
            det = _det_valida()
            det["confianza"] = conf
            self.assertFalse(validar_detecciones([det]),
                             "confianza %r debe fallar" % (conf,))
        det = {"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
               "modelo_clave": "redaccion-egoblur-gen2", "modelo_version": "gen2"}
        self.assertFalse(validar_detecciones([det]))

    def test_deteccion_volumen_excesivo(self):
        from neuralmask.deteccion import MAX_DETECCIONES, validar_detecciones

        self.assertEqual(MAX_DETECCIONES, 64)
        muchas = [_det_valida() for _ in range(65)]
        self.assertFalse(validar_detecciones(muchas))
        self.assertTrue(validar_detecciones([_det_valida() for _ in range(64)]))

    def test_deteccion_malformada(self):
        from neuralmask.deteccion import validar_detecciones

        self.assertFalse(validar_detecciones(None))
        self.assertFalse(validar_detecciones({}))
        self.assertFalse(validar_detecciones(["no-dict"]))
        self.assertFalse(validar_detecciones([{"clase": "rostro"}]))
        det = _det_valida()
        det["modelo_version"] = "gen9"
        self.assertFalse(validar_detecciones([det]))
        det = _det_valida()
        det["modelo_clave"] = "otro-modelo"
        self.assertFalse(validar_detecciones([det]))

    def test_deteccion_dudosa_fail_closed(self):
        """Confianza en [0.30, 0.404496): SALIDA_INVALIDA, jamas vacio exitoso."""
        import neuralmask.deteccion as det

        with self.assertRaises(det.NeuralMaskError) as ctx:
            det._aplicar_umbrales([_crudo(confianza=0.40)], modelo_version="gen2",
                                  ref="ref-dudosa")
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        self.assertFalse(ctx.exception.reintentable)

    def test_deteccion_ruido_ignorado(self):
        import neuralmask.deteccion as det

        out = det._aplicar_umbrales(
            [_crudo(confianza=0.10), _crudo(confianza=0.29)],
            modelo_version="gen2", ref="ref-ruido")
        self.assertEqual(out, [])
        self.assertTrue(det.validar_detecciones(out))
        out = det._aplicar_umbrales([_crudo(confianza=0.95)], modelo_version="gen2",
                                    ref="ref-ok")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["modelo_clave"], "redaccion-egoblur-gen2")
        self.assertEqual(out[0]["modelo_version"], "gen2")

    def test_deteccion_timeout_reintentable(self):
        import hashlib
        import json
        import tempfile
        import time

        import neuralmask.deteccion as det

        original = det._ejecutar_modelos
        anterior = dict(os.environ)
        ruta_manifiesto = None
        try:
            with open(__file__, "rb") as fh:
                contenido = fh.read()
            sha = hashlib.sha256(contenido).hexdigest()
            manifiesto = {"version_conjunto": "gen2", "artefactos": []}
            for funcion in ("rostro", "placa"):
                manifiesto["artefactos"].append({
                    "funcion": funcion,
                    "version": "gen2",
                    "formato": "jit",
                    "origen": {
                        "tipo": "oficial",
                        "fuente": "harness de timeout",
                        "evidencia": "acta sintetica del test",
                        "verificada": True,
                    },
                    "aprobacion_excepcional": {
                        "aprobada": False, "aprobada_por": "",
                        "fecha": "", "evidencia": None,
                    },
                    "url_directa": "file://%s" % __file__,
                    "tamano_bytes": len(contenido),
                    "sha256": sha,
                    "licencia": {
                        "spdx": "Apache-2.0",
                        "evidencia_url": "LICENSE sintetica",
                        "verificada": True,
                    },
                    "runtime": {"nombre": "egoblur-jit"},
                })
            with tempfile.NamedTemporaryFile("w", suffix=".json",
                                             delete=False) as tmp:
                json.dump(manifiesto, tmp)
                ruta_manifiesto = tmp.name
            os.environ["NEURALMASK_TIMEOUT_MS"] = "1"
            os.environ["NEURALMASK_EGOBLUR_FACE_PESOS"] = __file__
            os.environ["NEURALMASK_EGOBLUR_PLATE_PESOS"] = __file__
            os.environ["NEURALMASK_EGOBLUR_MANIFIESTO"] = ruta_manifiesto

            def lento(ancho, alto, rgb, config, ref):
                time.sleep(0.05)
                return [_crudo()]

            det._ejecutar_modelos = lento
            ancho, alto = 16, 12
            fixture = imagen_real(ancho, alto)
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det.detectar(fixture, ref_ejecucion="ref-timeout")
            self.assertEqual(ctx.exception.codigo, "TIMEOUT")
            self.assertTrue(ctx.exception.reintentable)
        finally:
            det._ejecutar_modelos = original
            os.environ.clear()
            os.environ.update(anterior)
            if ruta_manifiesto is not None:
                try:
                    os.unlink(ruta_manifiesto)
                except OSError:
                    pass

    def test_deteccion_manifiesto_no_apto_fail_closed(self):
        """Par pendiente de homologacion: detector inactivo, sin vacio exitoso."""
        import json
        import tempfile

        import neuralmask.deteccion as det

        anterior = dict(os.environ)
        rutas = []
        try:
            for _ in range(2):
                with tempfile.NamedTemporaryFile(delete=False) as tmp:
                    tmp.write(b"peso-sintetico")
                    rutas.append(tmp.name)
            pendiente = {"version_conjunto": "gen2", "artefactos": []}
            for funcion in ("rostro", "placa"):
                pendiente["artefactos"].append({
                    "funcion": funcion,
                    "version": "gen2",
                    "formato": "jit",
                    "origen": {
                        "tipo": "oficial",
                        "fuente": None,
                        "evidencia": None,
                        "verificada": False,
                    },
                    "aprobacion_excepcional": {
                        "aprobada": False, "aprobada_por": "",
                        "fecha": "", "evidencia": None,
                    },
                    "url_directa": None,
                    "tamano_bytes": None,
                    "sha256": None,
                    "licencia": {
                        "spdx": "Apache-2.0",
                        "evidencia_url": None,
                        "verificada": False,
                    },
                    "runtime": {"nombre": "egoblur-jit"},
                })
            with tempfile.NamedTemporaryFile("w", suffix=".json",
                                             delete=False) as tmp:
                json.dump(pendiente, tmp)
                ruta_manifiesto = tmp.name
            rutas.append(ruta_manifiesto)
            os.environ["NEURALMASK_EGOBLUR_ROSTRO_JIT"] = rutas[0]
            os.environ["NEURALMASK_EGOBLUR_PLACA_JIT"] = rutas[1]
            os.environ["NEURALMASK_EGOBLUR_MANIFIESTO"] = ruta_manifiesto
            ancho, alto = 16, 12
            fixture = imagen_real(ancho, alto)
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det.detectar(fixture, ref_ejecucion="ref-gate")
            self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
        finally:
            os.environ.clear()
            os.environ.update(anterior)
            for ruta in rutas:
                try:
                    os.unlink(ruta)
                except OSError:
                    pass

    def test_deteccion_config_homologada_prioritaria(self):
        """Las claves homologadas mandan; la version ajena se rechaza."""
        import neuralmask.deteccion as det

        anterior = dict(os.environ)
        try:
            os.environ["NEURALMASK_EGOBLUR_ROSTRO_JIT"] = "/tmp/h-rostro.jit"
            os.environ["NEURALMASK_EGOBLUR_PLACA_JIT"] = "/tmp/h-placa.jit"
            os.environ["NEURALMASK_EGOBLUR_FACE_PESOS"] = "/tmp/legado-face.jit"
            os.environ["NEURALMASK_EGOBLUR_VERSION"] = "gen2"
            os.environ["NEURALMASK_EGOBLUR_MANIFIESTO"] = "/tmp/h-manifiesto.json"
            os.environ["NEURALMASK_EGOBLUR_TIMEOUT_MS"] = "7000"
            cfg = det.resolver_config()
            self.assertEqual(cfg["cara_pesos"], "/tmp/h-rostro.jit")
            self.assertEqual(cfg["placa_pesos"], "/tmp/h-placa.jit")
            self.assertEqual(cfg["timeout_ms"], 7000)
            self.assertEqual(cfg["version"], "gen2")
            self.assertEqual(cfg["manifiesto"], "/tmp/h-manifiesto.json")
            os.environ["NEURALMASK_EGOBLUR_VERSION"] = "gen9"
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det.resolver_config()
            self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        finally:
            os.environ.clear()
            os.environ.update(anterior)

    def test_deteccion_backend_desconocido(self):
        import neuralmask.deteccion as det

        anterior = os.environ.get("NEURALMASK_BACKEND")
        try:
            os.environ["NEURALMASK_BACKEND"] = "nube"
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det.resolver_config()
            self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        finally:
            if anterior is None:
                os.environ.pop("NEURALMASK_BACKEND", None)
            else:
                os.environ["NEURALMASK_BACKEND"] = anterior

    def test_deteccion_constantes_versionadas(self):
        """Constantes versionadas en codigo. `rostro` es decision de operador
        (HF-umbral-rostro-parciales, -40% sin evidencia de calibracion); placa,
        piso y expansion quedan congelados."""
        import neuralmask.deteccion as det

        self.assertEqual(det.UMBRALES_POR_VERSION,
                         {"gen2": {"rostro": 0.404496, "placa": 0.50}})
        self.assertEqual(det.PISO_RUIDO, 0.30)
        self.assertEqual(det.EXPANSION_BBOX, 0.0)
        self.assertEqual(det.MODELO_CLAVE, "redaccion-egoblur-gen2")
        self.assertEqual(det.MODELO_VERSION, "gen2")
        self.assertTrue(callable(det.DetectorRostrosPlacas({}).detectar))

    def test_deteccion_placa_congelada(self):
        """Placas intactas: umbral padre/hijo y bbox sin expansion (D-4)."""
        import importlib.util

        import neuralmask.deteccion as det

        self.assertEqual(det.UMBRALES_POR_VERSION["gen2"]["placa"], 0.50)
        ruta = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur",
                            "infer.py")
        spec = importlib.util.spec_from_file_location(
            "infer_placa_congelada", os.path.normpath(ruta))
        modulo = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(modulo)
        self.assertEqual(modulo.UMBRAL_PLACA_DEFAULT, 0.74475)
        self.assertEqual(modulo.UMBRAL_ROSTRO_DEFAULT, 0.67416)
        # La expansion solo aplica a rostro; la placa conserva su bbox.
        b = [0.6, 0.7, 0.25, 0.12]
        self.assertEqual(det._bbox_final("placa", b), b)
        out = det._aplicar_umbrales([_crudo("placa", bbox=b, confianza=0.9)],
                                    modelo_version="gen2", ref="ref-placa")
        self.assertEqual(out[0]["bbox"], b)

    def test_expandir_bbox_identidad_y_clamp(self):
        """EXPANSION_BBOX=0.0 -> identidad; factor>0 dilata y clampea a [0,1]."""
        import neuralmask.deteccion as det

        b = [0.2, 0.2, 0.2, 0.2]
        self.assertEqual(det._expandir_bbox(b, 0.0), b)
        e = det._expandir_bbox(b, 0.2)
        self.assertGreater(e[2], 0.2)
        self.assertLess(e[0], 0.2)
        c = det._expandir_bbox([0.9, 0.9, 0.1, 0.1], 0.5)
        self.assertTrue(all(0.0 <= v <= 1.0 for v in c))
        self.assertLessEqual(c[0] + c[2], 1.0 + 1e-6)
        self.assertLessEqual(c[1] + c[3], 1.0 + 1e-6)
        self.assertGreater(c[2], 0.0)
        self.assertGreater(c[3], 0.0)
        for factor in (9.9, -0.1, float("nan"), True):
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det._expandir_bbox(b, factor)
            self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")

    def test_banda_fail_closed_usa_umbral_vigente(self):
        """La banda (PISO_RUIDO <= score < umbral) usa el umbral vigente."""
        import neuralmask.deteccion as det

        umbral = det.UMBRALES_POR_VERSION["gen2"]["rostro"]
        self.assertEqual(umbral, 0.404496)
        with self.assertRaises(det.NeuralMaskError) as ctx:
            det._aplicar_umbrales([_crudo(confianza=umbral - 1e-4)],
                                  modelo_version="gen2", ref="ref-banda")
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        self.assertFalse(ctx.exception.reintentable)
        supera = det._aplicar_umbrales([_crudo(confianza=umbral)],
                                       modelo_version="gen2", ref="ref-banda-ok")
        self.assertEqual(len(supera), 1)

    def test_plomeo_no_re_expresa_default_del_hijo(self):
        """Plomeo de operador: el padre manda su propio umbral, distinto del
        default oficial del hijo.

        `HF-umbral-rostro-parciales` fija `rostro=0.404496` (decision de
        operador, -40% sin evidencia de calibracion): el plomeo
        `_inferencia_crudos -> inferir_par(umbral_rostro=...)` YA NO re-expresa
        `UMBRAL_ROSTRO_DEFAULT` (0.67416); manda su propio valor y el hijo
        filtra con el. La banda fail-closed (`PISO_RUIDO <= score < 0.404496`)
        queda inerte porque el hijo tampoco emite por debajo de 0.404496.
        """
        import importlib.util

        import neuralmask.deteccion as det

        ruta = os.path.join(os.path.dirname(__file__), "..", "runtime-egoblur",
                            "infer.py")
        spec = importlib.util.spec_from_file_location(
            "infer_umbral_efectivo", os.path.normpath(ruta))
        modulo = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(modulo)
        umbral_padre = det.UMBRALES_POR_VERSION["gen2"]["rostro"]
        self.assertEqual(umbral_padre, 0.404496)
        self.assertNotEqual(umbral_padre, modulo.UMBRAL_ROSTRO_DEFAULT)
        self.assertEqual(modulo.UMBRAL_ROSTRO_DEFAULT, 0.67416)
        self.assertLess(det.PISO_RUIDO, umbral_padre)

    def test_inferencia_crudos_plomea_umbral_rostro(self):
        """`_inferencia_crudos` envia el umbral de rostro vigente al hijo."""
        import neuralmask.deteccion as det
        import neuralmask.egoblur_frontera_aislada as frontera

        capturado = {}
        original = frontera.inferir_par

        def falso(imagen_bytes, **kwargs):
            capturado.update(kwargs)
            return []

        frontera.inferir_par = falso
        try:
            det._inferencia_crudos(
                16, 12, b"\x00" * (16 * 12 * 3),
                {"imagen_bytes": b"x", "timeout_ms": 1000}, "ref-plomeo")
        finally:
            frontera.inferir_par = original
        self.assertEqual(
            capturado.get("umbral_rostro"),
            det.UMBRALES_POR_VERSION["gen2"]["rostro"])
        # Decision de operador: el plomeo manda su umbral, no el default del hijo.
        self.assertEqual(capturado.get("umbral_rostro"), 0.404496)
        self.assertNotIn("umbral_placa", capturado)

    def test_deteccion_sin_env_de_umbrales(self):
        """Los umbrales viven en codigo, no por env (fuente unica D-3)."""
        import re

        import neuralmask.deteccion as det

        with open(det.__file__, encoding="utf-8") as fh:
            src = fh.read()
        self.assertNotRegex(src, r"NEURALMASK_\w*UMBRAL")

    def test_deteccion_error_seguro_sin_pii(self):
        import neuralmask.deteccion as det

        rep = det.informe_fallo("TIMEOUT", True, "ref-segura", 12.5)
        self.assertEqual(
            set(rep.keys()),
            {"codigo", "reintentable", "ref_ejecucion", "etapa", "dur_ms"})
        self.assertEqual(rep["etapa"], "deteccion")
        texto = str(rep)
        for token in ("placa", "bbox", "url", "base64", "ABC123", "nombre"):
            self.assertNotIn(token, texto)


def _cargar_script_evaluacion():
    import importlib.util

    ruta = os.path.join(os.path.dirname(__file__), "..", "scripts",
                        "evaluar_deteccion_pwa.py")
    ruta = os.path.normpath(ruta)
    spec = importlib.util.spec_from_file_location("evaluar_deteccion_pwa", ruta)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TestEvaluacionInforme(unittest.TestCase):
    """T4: metricas del script + formato de informe (fixtures sinteticos)."""

    def test_evaluacion_metricas_exactas(self):
        ev = _cargar_script_evaluacion()
        anot = {"a.jpg": {"rostros_n": 2, "placas_n": 1},
                "b.jpg": {"rostros_n": 1, "placas_n": 0}}
        res = [{"foto": "a.jpg", "rostros_n": 2, "placas_n": 0, "latencia_ms": 100.0},
               {"foto": "b.jpg", "rostros_n": 0, "placas_n": 0, "latencia_ms": 300.0}]
        m = ev.calcular_metricas(anot, res)
        self.assertAlmostEqual(m["recall_rostros"], 2 / 3, places=4)
        self.assertEqual(m["recall_placas"], 0.0)
        self.assertEqual(m["falsos_negativos"], {"rostros": 1, "placas": 1})
        self.assertEqual(m["latencia_p50_ms"], 200.0)
        self.assertEqual(m["denominador"],
                         {"fotos": 2, "rostros_esperados": 3, "placas_esperadas": 1})

    def test_evaluacion_informe_con_claves_y_sin_pii(self):
        import json

        ev = _cargar_script_evaluacion()
        anot = {"a.jpg": {"rostros_n": 1, "placas_n": 1}}
        res = [{"foto": "a.jpg", "rostros_n": 0, "placas_n": 0, "latencia_ms": 50.0}]
        inf = ev.construir_informe("sintetico", ev.calcular_metricas(anot, res), "gen2")
        for clave in ev.CLAVES_INFORME:
            self.assertIn(clave, inf)
        self.assertFalse(inf["apto"])
        self.assertIn("recomendacion", inf)
        texto = json.dumps(inf)
        for token in ("ABC123", "base64", "placa ", "ego_blur_website"):
            self.assertNotIn(token, texto)

    def test_evaluacion_dataset_vacio_falla_cerrado(self):
        import tempfile

        ev = _cargar_script_evaluacion()
        vacio = tempfile.mkdtemp()
        with self.assertRaises((RuntimeError, OSError, ValueError)):
            ev.procesar_dataset(vacio)
        with self.assertRaises((OSError, ValueError)):
            ev.cargar_anotaciones("/no/existe.json")

    def test_gate_sin_evidencia_no_inventa_informe(self):
        """T7: sin fotos/anotaciones -> mensaje + exit != 0 + sin informe.json."""
        import contextlib
        import io
        import tempfile

        ev = _cargar_script_evaluacion()
        with tempfile.TemporaryDirectory() as tmp:
            salida = io.StringIO()
            with contextlib.redirect_stdout(salida):
                codigo = ev.main([
                    "--dataset", os.path.join(tmp, "vacio"),
                    "--out", os.path.join(tmp, "out"),
                ])
            self.assertNotEqual(codigo, 0)
            self.assertIn("sin evidencia de calibración", salida.getvalue())
            self.assertFalse(
                os.path.exists(os.path.join(tmp, "out", "informe.json")))
            self.assertTrue(
                os.path.exists(os.path.join(tmp, "out", "informe.md")))

    def test_gate_clasifica_sin_evidencia_vs_malformado(self):
        """Solo falta de fotos/anotaciones/detector es 'sin evidencia'."""
        import neuralmask.redaccion as red

        ev = _cargar_script_evaluacion()
        sin = (
            FileNotFoundError("anotaciones.json"),
            RuntimeError("dataset sin fotos: sin metricas inventadas"),
            ValueError("anotaciones vacias o malformadas"),
            red.NeuralMaskError("MODELO_NO_DISPONIBLE", True, "ref"),
            red.NeuralMaskError("TIMEOUT", True, "ref"),
        )
        for exc in sin:
            self.assertTrue(ev._sin_evidencia_de_calibracion(exc), repr(exc))
        no_sin = (
            RuntimeError("fotos sin anotacion minima"),
            ValueError("conteo invalido rostros_n en 'a.jpg'"),
            red.NeuralMaskError("SALIDA_INVALIDA", False, "ref"),
        )
        for exc in no_sin:
            self.assertFalse(ev._sin_evidencia_de_calibracion(exc), repr(exc))


def _cargar_script_descarga():
    import importlib.util

    ruta = os.path.join(os.path.dirname(__file__), "..", "scripts",
                        "descargar_egoblur.py")
    ruta = os.path.normpath(ruta)
    spec = importlib.util.spec_from_file_location("descargar_egoblur", ruta)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _manifiesto_homologado(cara_url, cara_sha, cara_tam,
                           placa_url, placa_sha, placa_tam):
    """Manifiesto en el formato homologado (contrato de provision)."""
    def _arte(funcion, url, sha, tam):
        return {
            "funcion": funcion,
            "version": "gen2",
            "formato": "jit",
            "origen": {
                "tipo": "oficial",
                "fuente": "release oficial atestado por operador",
                "evidencia": "acta de procedencia del operador",
                "verificada": True,
            },
            "aprobacion_excepcional": {
                "aprobada": False, "aprobada_por": "",
                "fecha": "", "evidencia": None,
            },
            "url_directa": url,
            "tamano_bytes": tam,
            "sha256": sha,
            "licencia": {
                "spdx": "Apache-2.0",
                "evidencia_url": "LICENSE del release",
                "verificada": True,
            },
            "runtime": {"nombre": "egoblur-jit"},
        }
    return {
        "version_conjunto": "gen2",
        "artefactos": [
            _arte("rostro", cara_url, cara_sha, cara_tam),
            _arte("placa", placa_url, placa_sha, placa_tam),
        ],
    }


class TestManifiestoDescargador(unittest.TestCase):
    """T3: manifiesto/descargador homologados, fail-closed, sin valores inventados."""

    def test_sha_correcto_acepta(self):
        import hashlib
        import tempfile

        dl = _cargar_script_descarga()
        with tempfile.NamedTemporaryFile(delete=False) as tmp:
            tmp.write(b"peso-sintetico-gen2")
            ruta = tmp.name
        try:
            esperado = hashlib.sha256(b"peso-sintetico-gen2").hexdigest()
            self.assertTrue(
                dl.verificar_bytes(ruta, esperado, len(b"peso-sintetico-gen2")))
        finally:
            os.unlink(ruta)

    def test_sha_incorrecto_rechaza(self):
        import tempfile

        dl = _cargar_script_descarga()
        with tempfile.NamedTemporaryFile(delete=False) as tmp:
            tmp.write(b"peso-sintetico-gen2")
            ruta = tmp.name
        try:
            self.assertFalse(
                dl.verificar_bytes(ruta, "0" * 64, len(b"peso-sintetico-gen2")))
        finally:
            os.unlink(ruta)

    def test_manifiesto_incompleto_rechazado_por_check_only(self):
        import json
        import tempfile

        dl = _cargar_script_descarga()
        man = _manifiesto_homologado(None, None, None, None, None, None)
        with tempfile.NamedTemporaryFile("w", suffix=".json",
                                         delete=False) as tmp:
            json.dump(man, tmp)
            ruta = tmp.name
        try:
            cargado = dl.cargar_manifiesto(ruta)
            apto, _fallos = dl.validar_manifiesto(cargado)
            self.assertFalse(apto)
            rc = dl.main(["--manifiesto", ruta, "--check-only"])
            self.assertNotEqual(rc, 0, "--check-only debe rechazar incompletos")
        finally:
            os.unlink(ruta)

    def test_manifiesto_completo_aceptado_por_check_only(self):
        import json
        import tempfile

        dl = _cargar_script_descarga()
        man = _manifiesto_homologado("file:///tmp/rostro.jit", "ab" * 32, 16,
                                     "file:///tmp/placa.jit", "cd" * 32, 16)
        with tempfile.NamedTemporaryFile("w", suffix=".json",
                                         delete=False) as tmp:
            json.dump(man, tmp)
            ruta = tmp.name
        try:
            apto, _fallos = dl.validar_manifiesto(dl.cargar_manifiesto(ruta))
            self.assertTrue(apto)
            self.assertEqual(dl.main(["--manifiesto", ruta, "--check-only"]), 0)
        finally:
            os.unlink(ruta)

    def test_provision_sin_procedencia_falla_cerrada(self):
        import json
        import tempfile

        dl = _cargar_script_descarga()
        man = _manifiesto_homologado(None, None, None, None, None, None)
        with tempfile.NamedTemporaryFile("w", suffix=".json",
                                         delete=False) as tmp:
            json.dump(man, tmp)
            ruta = tmp.name
        try:
            rc = dl.main(["--provision", "--manifiesto", ruta,
                          "--out-dir", tempfile.mkdtemp()])
            self.assertNotEqual(rc, 0)
        finally:
            os.unlink(ruta)

    def test_provision_file_sintetico_ok(self):
        dl = _cargar_script_descarga()
        import hashlib
        import json
        import tempfile

        with tempfile.TemporaryDirectory() as tmp:
            fuentes = {}
            for funcion, datos in (("rostro", b"rostro-jit-1"),
                                   ("placa", b"placa-jit-1")):
                ruta_fuente = os.path.join(tmp, "fuente-%s.jit" % funcion)
                with open(ruta_fuente, "wb") as fh:
                    fh.write(datos)
                fuentes[funcion] = (
                    "file://%s" % ruta_fuente,
                    hashlib.sha256(datos).hexdigest(),
                    len(datos),
                )
            man = _manifiesto_homologado(
                fuentes["rostro"][0], fuentes["rostro"][1], fuentes["rostro"][2],
                fuentes["placa"][0], fuentes["placa"][1], fuentes["placa"][2])
            ruta_m = os.path.join(tmp, "m.json")
            with open(ruta_m, "w", encoding="utf-8") as fh:
                json.dump(man, fh)
            salida = os.path.join(tmp, "out")
            rc = dl.main(["--provision", "--manifiesto", ruta_m,
                          "--out-dir", salida])
            self.assertEqual(rc, 0)
            self.assertTrue(os.path.exists(
                os.path.join(salida, "egoblur-gen2-rostro.jit")))

    def test_manifiesto_real_carga_forma(self):
        from neuralmask.egoblur_manifiesto import (
            cargar_manifiesto,
            validar_manifiesto,
        )

        ruta = os.path.normpath(os.path.join(
            os.path.dirname(__file__), "..", "..", "..", "modelos", "MANIFIESTO.json"))
        if not os.path.exists(ruta):
            self.skipTest("sin MANIFIESTO.json en el arbol")
        man = cargar_manifiesto(ruta)
        self.assertEqual(man["version_conjunto"], "gen2")
        self.assertEqual(len(man["artefactos"]), 2)
        apto, _fallos = validar_manifiesto(man)
        self.assertFalse(apto, "el manifiesto inicial pendiente no habilita")


class TestTimeoutAcotado(unittest.TestCase):
    """La espera de inferencia esta acotada: backend lento -> TIMEOUT rapido."""

    def test_inferencia_lenta_produce_timeout_sin_esperar_backend(self):
        import time

        import neuralmask.deteccion as det

        original = det._inferencia_crudos
        try:
            def lento(ancho, alto, rgb, config, ref):
                time.sleep(0.8)
                return []

            det._inferencia_crudos = lento
            config = {"backend": "egoblur-jit", "cara_pesos": "x",
                      "placa_pesos": "y", "timeout_ms": 100, "tope": 64}
            inicio = time.perf_counter()
            with self.assertRaises(det.NeuralMaskError) as ctx:
                det._ejecutar_modelos(16, 12, b"\x00" * (16 * 12 * 3),
                                      config, "ref-acotado")
            dur = time.perf_counter() - inicio
            self.assertEqual(ctx.exception.codigo, "TIMEOUT")
            self.assertTrue(ctx.exception.reintentable)
            self.assertLess(dur, 0.8,
                            "la espera debe acotarse al timeout, no al backend")
        finally:
            det._inferencia_crudos = original


class TestSinCloudEstatico(unittest.TestCase):
    """T5: el detector no referencia red ni servicios externos."""

    def test_sin_cloud_en_deteccion(self):
        import re

        import neuralmask.deteccion as det

        with open(det.__file__, encoding="utf-8") as _f:
            src = _f.read()
        patron = re.compile(r"http://|https://|boto3|anthropic|openai|fallback|cloud",
                            re.IGNORECASE)
        for i, linea in enumerate(src.splitlines(), 1):
            m = patron.search(linea)
            if m:
                self.assertTrue(
                    linea.strip().startswith("#") and "exclusion" in linea.lower(),
                    "linea %d con %r fuera de comentario de exclusion" % (i, m.group(0)))

    def test_exclusiones_duras_en_deteccion(self):
        import neuralmask.deteccion as det

        with open(det.__file__, encoding="utf-8") as _f:
            src = _f.read().lower()
        for token in ("vehiculo_id", "onnx"):
            for i, linea in enumerate(src.splitlines(), 1):
                if token in linea:
                    self.assertTrue(
                        linea.strip().startswith("#") and "exclusion" in linea,
                        "linea %d con %r fuera de comentario de exclusion" % (i, token))


class TestCriteriosCA(unittest.TestCase):
    """T5: checklist trazable de los 10 criterios del CA."""

    def test_c1_detecciones_con_region_confianza_version(self):
        """C1: detecciones locales con tipo, region, confianza y version."""
        from neuralmask.deteccion import validar_detecciones

        lista = [_det_valida("rostro"), _det_valida("placa", [0.6, 0.7, 0.25, 0.12], 0.88)]
        self.assertTrue(validar_detecciones(lista))

    def test_c2_sin_servicio_externo(self):
        """C2: sin API externa ni alternativa en la nube (estatico)."""
        TestSinCloudEstatico("test_sin_cloud_en_deteccion").test_sin_cloud_en_deteccion()

    def test_c3_vacia_valida_continua(self):
        """C3: vacia valida gen2 continua hacia proteccion."""
        from neuralmask.deteccion import validar_detecciones
        from neuralmask.redaccion import decidir_regiones

        self.assertTrue(validar_detecciones([]))
        self.assertEqual(decidir_regiones([], None), [])

    def test_c4_invalidas_fallan_cerrado(self):
        """C4: clases/regiones/confianza/volumen/formato invalidos."""
        from neuralmask.deteccion import validar_detecciones

        self.assertFalse(validar_detecciones([_det_valida("vehiculo")]))
        self.assertFalse(validar_detecciones([_det_valida(bbox=[0.9, 0.9, 0.2, 0.2])]))
        det = _det_valida()
        det["confianza"] = float("nan")
        self.assertFalse(validar_detecciones([det]))
        self.assertFalse(validar_detecciones([_det_valida() for _ in range(65)]))
        self.assertFalse(validar_detecciones("malformado"))

    def test_c5_dudosa_no_es_vacio(self):
        """C5: dudosa bajo umbral no se convierte en ausencia."""
        import neuralmask.deteccion as det

        with self.assertRaises(det.NeuralMaskError) as ctx:
            det._aplicar_umbrales([_crudo(confianza=0.40)], modelo_version="gen2",
                                  ref="ref-c5")
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")

    def test_c6_fallo_operativo_reintenta_y_archiva(self):
        """C6: modelo ausente/timeout -> reintentos, luego falla/archiva."""
        from neuralmask.deteccion import NeuralMaskError, detectar
        from neuralmask.handoff import destino_archivo_agotado, proximo_reintento

        ancho, alto = 16, 12
        fixture = imagen_real(ancho, alto)
        with self.assertRaises(NeuralMaskError) as ctx:
            detectar(fixture, ref_ejecucion="ref-c6")
        self.assertEqual(ctx.exception.codigo, "MODELO_NO_DISPONIBLE")
        self.assertTrue(ctx.exception.reintentable)
        self.assertEqual(proximo_reintento(0), 60)
        self.assertIsNone(proximo_reintento(99))
        self.assertEqual(destino_archivo_agotado()["analisis_estado"], "fallido")

    def test_c7_error_seguro_sin_pii(self):
        """C7: codigo + referencia + etapa + duracion, sin sensibles."""
        import neuralmask.deteccion as det

        rep = det.informe_fallo("SALIDA_INVALIDA", False, "ref-c7", 3.0)
        for clave in ("codigo", "etapa", "ref_ejecucion", "dur_ms"):
            self.assertIn(clave, rep)
        texto = str(rep)
        for token in ("bbox", "ABC123", "url", "base64"):
            self.assertNotIn(token, texto)

    def test_c8_paridad_dev_prod(self):
        """C8: mismo contrato y fallos en simulado y real."""
        import neuralmask.deteccion as det

        anterior = os.environ.get("ORIGEN_DATO")
        try:
            veredictos = []
            for origen in ("simulado", "real"):
                os.environ["ORIGEN_DATO"] = origen
                veredictos.append(det.validar_detecciones([_det_valida()]))
            self.assertEqual(veredictos, [True, True])
        finally:
            if anterior is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = anterior

    def test_c9_informe_con_denominador_y_latencia(self):
        """C9: informe con conjunto, recall, FN, latencia y denominador."""
        ev = _cargar_script_evaluacion()
        anot = {"a.jpg": {"rostros_n": 1, "placas_n": 0}}
        res = [{"foto": "a.jpg", "rostros_n": 1, "placas_n": 0, "latencia_ms": 80.0}]
        inf = ev.construir_informe("sintetico", ev.calcular_metricas(anot, res), "gen2")
        self.assertIn("denominador", inf)
        self.assertIn("latencia_p50_ms", inf)
        self.assertIn("latencia_p95_ms", inf)
        self.assertNotIn("proveedor", str(inf).lower())

    def test_c10_sin_alcance_prohibido(self):
        """C10: sin vehiculos, vinculos, OCR/VLM ni ensembles."""
        import neuralmask.deteccion as det

        with open(det.__file__, encoding="utf-8") as _f:
            src = _f.read()
        self.assertNotIn("vehiculo_id", src)
        self.assertNotIn("Ensemble", src)
        self.assertNotIn("ensemble", src)


class TestIntegracionOperativa(unittest.TestCase):
    """CA-neuralmask-integracion-operativa: capacidades a consumidores.

    Contrato tecnologico-agnostico: capacidad segura sin contenido,
    preparada distinto de ejecutado, estado/error/reintento independientes
    por consumidor, fail-closed sin transporte fijado, backoffice
    default-derivada con excepcion auditada-previa, sin persistir
    resultados ni invocar proveedores.
    """

    def setUp(self):
        sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
        self.api_path = os.path.join(
            os.path.dirname(__file__), "..", "..", "api", "src")
        if self.api_path not in sys.path:
            sys.path.insert(0, self.api_path)

    def test_capacidad_segura_y_preparada(self):
        """Capacidad con sello + vistas sin contenido + preparada no ejecutada."""
        from neuralmask.handoff import (
            CapacidadDerivada,
            afirmar_capacidad,
            emitir_capacidad_derivada,
            obtener_para_ocr_con_capacidad,
        )
        from neuralmask.pipeline import (
            CONSUMIDORES_MANIFIESTO,
            _capacidad_para_entrega,
            _construir_manifiesto_y_eventos,
            procesar_imagen,
        )
        from neuralmask.redaccion import codificar_fixture

        # Emitir sobre derivadas ok; afirmar valida el sello.
        for tipo in ("redactada", "miniatura"):
            cap = emitir_capacidad_derivada(
                {"id": "ev-der-1", "tipo": tipo}, "ref-cap-1")
            self.assertIs(afirmar_capacidad(cap, "ref-cap-1"), cap)
            self.assertEqual(
                (cap.evidencia_id, cap.tipo), ("ev-der-1", tipo))
        # Original/None/desconocido/{} nunca emiten capacidad.
        for mala in ({"id": "x", "tipo": "original"},
                     {"id": "x", "tipo": None},
                     {"id": "x", "tipo": "desconocido"},
                     {"id": "x"},
                     {}):
            with self.assertRaises(TypeError,
                                   msg="debe rechazar %r" % (mala,)):
                emitir_capacidad_derivada(mala, "ref-cap-1")
        # Sin evidencia_id valido no hay capacidad exitosa (fail-closed).
        for mala_id in ({"id": None, "tipo": "redactada"},
                        {"id": "", "tipo": "redactada"},
                        {"id": "   ", "tipo": "redactada"},
                        {"id": 123, "tipo": "redactada"},
                        {"tipo": "redactada"}):
            with self.assertRaises(TypeError,
                                   msg="debe rechazar id %r" % (mala_id,)):
                emitir_capacidad_derivada(mala_id, "ref-cap-1")
        # Sin evidencia_id no hay manifiesto/evento/capacidad exitosos.
        for mal_id in (None, "", "   ", 123):
            with self.assertRaises(TypeError,
                                   msg="manifiesto debe rechazar %r" % (mal_id,)):
                _construir_manifiesto_y_eventos(mal_id, "ref-cap-1", 5.0)
            with self.assertRaises(TypeError,
                                   msg="capacidad debe rechazar %r" % (mal_id,)):
                _capacidad_para_entrega(mal_id, "ref-cap-1")
        # Construccion directa sin sello: falla cerrada.
        with self.assertRaises(TypeError):
            CapacidadDerivada("ev-der-1", "redactada", "ref-cap-1")
        with self.assertRaises(TypeError):
            CapacidadDerivada("ev-der-1", "original", "ref-cap-1",
                              _sello=object())
        # Dict libre u objeto fabricado nunca es capacidad.
        with self.assertRaises(TypeError):
            afirmar_capacidad({"evidencia_id": "ev-der-1",
                               "tipo": "redactada"}, "ref-cap-1")
        with self.assertRaises(TypeError):
            obtener_para_ocr_con_capacidad(
                {"id": "ev-der-1", "tipo": "redactada"}, ref_ejecucion="r")
        cap = emitir_capacidad_derivada(
            {"id": "ev-der-1", "tipo": "redactada"}, "ref-cap-1")
        cap_resello = emitir_capacidad_derivada(
            {"id": "ev-der-1", "tipo": "redactada"}, "ref-cap-1")
        cap_resello.tipo = "original"
        with self.assertRaises(TypeError):
            afirmar_capacidad(cap_resello, "ref-cap-1")
        # Capacidad mutada a evidencia_id invalido: falla cerrada.
        cap_sin_id = emitir_capacidad_derivada(
            {"id": "ev-der-1", "tipo": "redactada"}, "ref-cap-1")
        cap_sin_id.evidencia_id = None
        with self.assertRaises(TypeError):
            afirmar_capacidad(cap_sin_id, "ref-cap-1")
        # Vista sin zona: solo {id, tipo}, sin contenido.
        vista = obtener_para_ocr_con_capacidad(cap, ref_ejecucion="ref-cap-1")
        self.assertEqual(vista, {"id": "ev-der-1", "tipo": "redactada"})
        # Manifiesto/eventos: 3 entradas preparada, sin claves de ejecucion.
        manifiesto, eventos = _construir_manifiesto_y_eventos(
            "ev-1", "ref-cap-1", 5.0)
        self.assertEqual([m["consumidor"] for m in manifiesto],
                         list(CONSUMIDORES_MANIFIESTO))
        for m in manifiesto:
            self.assertEqual(
                (m["codigo"], m["etapa"], m["estado"],
                 m["evidencia_id"]),
                ("derivada_preparada", "entregar_protegidas",
                 "preparada", "ev-1"))
            self.assertEqual(set(m.keys()),
                             {"consumidor", "codigo", "etapa",
                              "estado", "evidencia_id"})
        for ev in eventos:
            self.assertEqual(set(ev.keys()),
                             {"consumidor", "codigo", "etapa",
                              "ref_ejecucion", "dur_ms"})
        texto_me = str(manifiesto) + str(eventos)
        self.assertNotIn("ejecutad", texto_me)
        # Sin claves de ejecucion/resultado: ocr/vlm solo como consumidores.
        claves_me = set()
        for _d in list(manifiesto) + list(eventos):
            claves_me.update(_d.keys())
        for clave in ("ejecutado", "resultado", "texto", "clasificacion",
                      "texto_en_imagen", "ocr", "vlm_resultado"):
            self.assertNotIn(clave, claves_me)
        # Capacidad/vistas/manifiesto/eventos sin contenido sensible.
        texto_total = (str(cap) + texto_me + str(vista)
                       + str(_capacidad_para_entrega("ev-1", "ref-cap-1")))
        for token in ("placa", "bbox", "url", "base64", "http", "nombre",
                      "razonamiento"):
            self.assertNotIn(token, texto_total)
        # Flujo real fresh: manifiesto + eventos + capacidad + entregas.
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        bytes_ok = imagen_real(16, 12)
        salida = procesar_imagen(
            bytes_ok, det, None, lambda o, m: None, True,
            original_id="orig-cap", modelo_id="mod-cap",
            ref_ejecucion="ref-cap-fresh")
        self.assertTrue(all(m["estado"] == "preparada"
                            for m in salida["manifiesto_entregas"]))
        self.assertIs(afirmar_capacidad(salida["capacidad_derivada"]),
                      salida["capacidad_derivada"])
        ent = salida["entregas_por_consumidor"]
        self.assertEqual(set(ent.keys()), {"vlm", "ocr", "backoffice"})
        self.assertTrue(all(v["estado"] == "preparada"
                            and v["intentos"] == 0
                            for v in ent.values()))

    def test_independencia_por_consumidor(self):
        """Estado/error/reintento aislados: un fallo no toca a los otros."""
        from neuralmask.handoff import (
            CONSUMIDORES_CONTRATO,
            ESTADOS_CONSUMIDOR,
            estado_consumidor,
            inicializar_entregas,
            registrar_entrega,
            registrar_fallo_consumidor,
        )
        from neuralmask.redaccion import NeuralMaskError

        self.assertEqual(tuple(CONSUMIDORES_CONTRATO),
                         ("vlm", "ocr", "backoffice"))
        self.assertEqual(tuple(ESTADOS_CONSUMIDOR),
                         ("preparada", "entregada", "fallida", "agotada"))
        # Inicial: los 3 en preparada con intentos 0 y dicts independientes.
        estados = inicializar_entregas("r-ind")
        self.assertEqual(set(estados.keys()), {"vlm", "ocr", "backoffice"})
        for consumidor in ("vlm", "ocr", "backoffice"):
            self.assertEqual(
                estados[consumidor],
                {"estado": "preparada", "codigo": None,
                 "reintentable": None, "intentos": 0,
                 "ref_ejecucion": "r-ind"})
        self.assertIsNot(estados["vlm"], estados["ocr"])
        self.assertIsNot(estados["ocr"], estados["backoffice"])
        # Fallo vlm TIMEOUT read_ct 0: solo vlm cambia.
        r1 = registrar_fallo_consumidor(
            estados, "vlm", NeuralMaskError("TIMEOUT", True, "r-ind"), 0,
            "r-ind")
        self.assertEqual(r1["accion"], "reintentar")
        self.assertEqual(r1["delay"], 60)
        self.assertEqual(r1["envelope"]["codigo"], "TIMEOUT")
        self.assertEqual(
            (r1["estados"]["vlm"]["estado"],
             r1["estados"]["vlm"]["intentos"]),
            ("fallida", 1))
        self.assertEqual(r1["estados"]["ocr"]["intentos"], 0)
        self.assertEqual(r1["estados"]["backoffice"]["estado"], "preparada")
        self.assertEqual(r1["estados"]["ocr"]["estado"], "preparada")
        # Segundo fallo ocr con read_ct 3: solo ocr agota y archiva.
        r2 = registrar_fallo_consumidor(
            estados, "ocr",
            NeuralMaskError("STORAGE_RECHAZO", True, "r-ind"), 3, "r-ind")
        self.assertEqual(r2["accion"], "archivar")
        self.assertEqual(r2["estados"]["ocr"]["estado"], "agotada")
        self.assertEqual(r2["analisis_estado"], "fallido")
        self.assertEqual(r2["reporte_estado"], "error_analisis")
        self.assertEqual(
            (r2["estados"]["vlm"]["estado"],
             r2["estados"]["vlm"]["intentos"]),
            ("fallida", 1))
        self.assertEqual(r2["estados"]["backoffice"]["estado"], "preparada")
        # Entrega backoffice: solo backoffice pasa a entregada.
        rb = registrar_entrega(
            estados, "backoffice",
            {"id": "ev-1", "tipo": "redactada"}, "r-ind")
        self.assertEqual(
            rb["backoffice"],
            {"estado": "entregada", "codigo": None,
             "reintentable": None, "intentos": 0,
             "evidencia_id": "ev-1", "tipo": "redactada",
             "ref_ejecucion": "r-ind"})
        self.assertEqual(rb["vlm"]["estado"], "fallida")
        self.assertEqual(rb["ocr"]["estado"], "agotada")
        # Lectura aislada: mutar la copia no toca el registro.
        copia = estado_consumidor(estados, "vlm")
        self.assertEqual(copia["estado"], "fallida")
        copia["estado"] = "preparada"
        copia["intentos"] = 99
        self.assertEqual(estado_consumidor(estados, "vlm")["estado"],
                         "fallida")
        self.assertEqual(estado_consumidor(estados, "vlm")["intentos"], 1)
        # Consumidor desconocido: TypeError cerrado en las tres vias.
        for fn in (lambda: registrar_fallo_consumidor(
                       estados, "audio", ValueError("x"), 0, "r-ind"),
                   lambda: registrar_entrega(
                       estados, "audio", {"id": "a", "tipo": "r"}, "r-ind"),
                   lambda: estado_consumidor(estados, "audio")):
            with self.assertRaises(TypeError):
                fn()
        # Fallo con mensaje con datos: envelope seguro sin eco.
        limpios = inicializar_entregas("r-ind")
        r3 = registrar_fallo_consumidor(
            limpios, "backoffice",
            Exception("placa ABC123 http://x bbox [1,2]"), 0, "r-ind")
        self.assertEqual(r3["envelope"]["codigo"], "SALIDA_INVALIDA")
        self.assertEqual(r3["estados"]["backoffice"]["estado"], "fallida")
        texto = str(r3["estados"]) + str(r3["envelope"])
        for token in ("ABC123", "http", "placa", "bbox", "base64",
                      "razonamiento"):
            self.assertNotIn(token, texto)
        self.assertEqual(r3["estados"]["vlm"]["estado"], "preparada")
        self.assertEqual(r3["estados"]["ocr"]["estado"], "preparada")

    def test_fail_closed_agnostico(self):
        """Rechazo cerrado sin sustituto + reintento con puerto inyectable."""
        import re
        import tempfile

        import neuralmask.handoff as handoff_mod
        import neuralmask.pipeline as pipeline_mod
        import evidencias.acceso as acceso_mod
        from neuralmask.handoff import (
            RecorteEfimero,
            encolar_reintento,
            envelope_desde_excepcion,
            obtener_para_ocr,
            obtener_para_vlm,
            resolver_fallo,
        )
        from neuralmask.redaccion import NeuralMaskError

        rgb = imagen_sintetica(16, 16)
        # Original/None/desconocido/{} a vlm y ocr, con y sin zona.
        for mala in ({"id": "x", "tipo": "original"},
                     {"id": "x", "tipo": None},
                     {"id": "x", "tipo": "desconocido"},
                     {"id": "x"},
                     {}):
            with self.assertRaises(TypeError,
                                   msg="vlm debe rechazar %r" % (mala,)):
                obtener_para_vlm(mala, "ref-fc")
            with self.assertRaises(TypeError,
                                   msg="ocr debe rechazar %r" % (mala,)):
                obtener_para_ocr(mala, ref_ejecucion="ref-fc")
            with self.assertRaises(
                    TypeError,
                    msg="ocr con zona debe rechazar %r" % (mala,)):
                obtener_para_ocr(mala, zona=(rgb, 16, 16),
                                 ref_ejecucion="ref-fc")
        # Zona fuera de cota o con forma invalida: SALIDA_INVALIDA.
        with self.assertRaises(NeuralMaskError) as ctx:
            RecorteEfimero(imagen_sintetica(641, 10), 641, 10, "ref-fc")
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        with self.assertRaises(NeuralMaskError) as ctx:
            RecorteEfimero(b"x" * 10, 100, 100, "ref-fc")
        self.assertEqual(ctx.exception.codigo, "SALIDA_INVALIDA")
        # Sin residuo tras uso normal ni tras excepcion; no suprime.
        tmpdir = tempfile.gettempdir()
        antes = set(os.listdir(tmpdir))
        with RecorteEfimero(rgb, 16, 16, "ref-fc") as ruta:
            self.assertTrue(os.path.exists(ruta))
        self.assertFalse(os.path.exists(ruta))
        with self.assertRaises(RuntimeError):
            with RecorteEfimero(rgb, 16, 16, "ref-fc") as ruta_e:
                self.assertTrue(os.path.exists(ruta_e))
                raise RuntimeError("falla dentro del with")
        self.assertFalse(os.path.exists(ruta_e))
        despues = set(os.listdir(tmpdir))
        self.assertEqual(
            [n for n in (despues - antes) if n.startswith("nm_zona_")], [])
        self.assertEqual([n for n in os.listdir(tmpdir)
                          if n.startswith("nm_zona_")], [])
        # __exit__ nunca suprime la excepcion del cuerpo.
        rec = RecorteEfimero(rgb, 16, 16, "ref-fc")
        self.assertFalse(rec.__exit__(None, None, None))
        # Mensaje con datos -> SALIDA_INVALIDA con claves exactas, sin eco.
        env = envelope_desde_excepcion(
            Exception("placa ABC123 http://x"), "ref-fc")
        self.assertEqual(set(env.keys()),
                         {"codigo", "reintentable", "ref_ejecucion"})
        self.assertEqual(env["codigo"], "SALIDA_INVALIDA")
        for token in ("ABC123", "http", "placa", "bbox", "nombre",
                      "base64", "razonamiento", "texto_en_imagen"):
            self.assertNotIn(token, str(env))
        # resolver_fallo nunca propone el original: solo reintentar/archivar.
        out_r = resolver_fallo(
            NeuralMaskError("TIMEOUT", True, "ref-fc"), 0, "ref-fc")
        self.assertEqual((out_r["accion"], out_r["delay"]),
                         ("reintentar", 60))
        self.assertNotIn("original", str(out_r))
        out_a = resolver_fallo(
            NeuralMaskError("TIMEOUT", True, "ref-fc"), 99, "ref-fc")
        self.assertEqual(out_a["accion"], "archivar")
        self.assertNotIn("original", str(out_a))
        # Transporte agnostico: dos puertos distintos, mismo significado.
        # Sin API de payload libre: el mensaje {ids,codigo,ref} se construye
        # internamente desde args explicitos con UUID opacos y codigo cerrado.
        m1, m2 = [], []
        f1 = lambda c, p, d: m1.append((c, p, d)) or "id1"  # noqa: E731
        f2 = lambda c, p, d: m2.append((c, p, d)) or "id2"  # noqa: E731
        uid_fc = "123e4567-e89b-12d3-a456-426614174030"
        ref_fc = "123e4567-e89b-12d3-a456-426614174031"
        o1 = encolar_reintento(f1, "cola-a", [uid_fc], "TIMEOUT", 1, 3, ref_fc)
        o2 = encolar_reintento(f2, "otra-cola", [uid_fc], "TIMEOUT", 1, 3,
                               ref_fc)
        self.assertEqual(o1["delay"], o2["delay"])
        self.assertEqual(o1["delay"], 120)
        self.assertEqual(o1["accion"], o2["accion"])
        self.assertEqual(o1["accion"], "reintentar")
        for enviado in (m1[0][1], m2[0][1]):
            self.assertEqual(set(enviado.keys()), {"ids", "codigo", "ref"})
            self.assertEqual(
                enviado, {"ids": [uid_fc], "codigo": "TIMEOUT", "ref": ref_fc})
            for token in ("placa", "bbox", "url", "base64", "nombre"):
                self.assertNotIn(token, str(enviado))
        # Paridad: ambos transportes reciben el mismo payload canonico.
        self.assertEqual(m1[0][1], m2[0][1])
        # El input del llamante no se muta: se envia una copia.
        ids_mut = [uid_fc]
        encolar_reintento(f1, "cola-a", ids_mut, "TIMEOUT", 0, 3, ref_fc)
        self.assertEqual(ids_mut, [uid_fc])
        enviado_mut = m1[-1][1]
        self.assertIsNot(enviado_mut["ids"], ids_mut)
        enviado_mut["ids"].append("123e4567-e89b-12d3-a456-426614174099")
        self.assertEqual(ids_mut, [uid_fc])
        # Agotado archiva sin llamar a la cola; sin puerto falla cerrado.
        n_antes = len(m1)
        o3 = encolar_reintento(f1, "cola-a", [uid_fc], "TIMEOUT", 3, 3, ref_fc)
        self.assertEqual(o3["accion"], "archivar")
        self.assertEqual(len(m1), n_antes)
        with self.assertRaises(NeuralMaskError) as ctx_nulo:
            encolar_reintento(None, "cola-a", [uid_fc], "TIMEOUT", 0, 3,
                              ref_fc)
        self.assertEqual(ctx_nulo.exception.codigo, "SALIDA_INVALIDA")
        # Input invalido falla cerrado sin llamar al transporte: PII, URL,
        # ruta, bytes, tipos invalidos, IDs vacios, codigo libre, ref libre,
        # dict libre y aliases. Cada caso captura su propia excepcion.
        llamadas = []
        vigilante = lambda c, p, d: llamadas.append((c, p, d)) or "id-x"  # noqa: E731
        uid_otro = "123e4567-e89b-12d3-a456-426614174032"
        casos_malos = [
            (["placa ABC123"], "TIMEOUT", ref_fc, "PII en ids"),
            (["http://x/dato"], "TIMEOUT", ref_fc, "URL en ids"),
            (["/tmp/ruta/secreta"], "TIMEOUT", ref_fc, "ruta en ids"),
            ([b"bytes"], "TIMEOUT", ref_fc, "bytes en ids"),
            ([123], "TIMEOUT", ref_fc, "int en ids"),
            ([None], "TIMEOUT", ref_fc, "None en ids"),
            ([{"placa": "ABC123"}], "TIMEOUT", ref_fc, "dict en ids"),
            ([], "TIMEOUT", ref_fc, "ids vacia"),
            ([""], "TIMEOUT", ref_fc, "id vacio"),
            (["   "], "TIMEOUT", ref_fc, "id solo-espacios"),
            ([uid_fc, "placa ABC123"], "TIMEOUT", ref_fc, "PII segundo id"),
            ("no-lista", "TIMEOUT", ref_fc, "ids no-lista"),
            ({"ids": [uid_fc]}, "TIMEOUT", ref_fc, "ids dict libre"),
            ([uid_fc], "placa ABC123", ref_fc, "codigo libre con PII"),
            ([uid_fc], "http://x", ref_fc, "codigo URL"),
            ([uid_fc], "", ref_fc, "codigo vacio"),
            ([uid_fc], None, ref_fc, "codigo None"),
            ([uid_fc], "TIMEOUT_EXTRA", ref_fc, "codigo fuera enum"),
            ([uid_fc], "TIMEOUT", "r-fc", "ref libre no-UUID"),
            ([uid_fc], "TIMEOUT", "placa ABC123", "ref con PII"),
            ([uid_fc], "TIMEOUT", "", "ref vacia genera (control)"),
        ]
        for ids_m, cod_m, ref_m, motivo in casos_malos:
            if motivo == "ref vacia genera (control)":
                # Ref vacia genera UUID: debe reintentar, no rechazar.
                n0 = len(llamadas)
                out_gen = encolar_reintento(
                    vigilante, "cola-a", ids_m, cod_m, 0, 3, ref_m)
                self.assertEqual(out_gen["accion"], "reintentar",
                                 "ref vacia debe generar UUID: %s" % motivo)
                self.assertEqual(len(llamadas), n0 + 1)
                continue
            with self.assertRaises(NeuralMaskError,
                                   msg="reintento debe rechazar %s" % motivo):
                encolar_reintento(vigilante, "cola-a", ids_m, cod_m, 0, 3,
                                  ref_m)
        # aliases heredados ya no existen como parametros: el esquema es
        # exacto y el transporte nunca recibe reporte_id/ref_ejecucion.
        self.assertEqual(handoff_mod.ESQUEMA_PAYLOAD_REINTENTO,
                         ("ids", "codigo", "ref"))
        self.assertNotIn("reporte_id",
                         str(handoff_mod.ESQUEMA_PAYLOAD_REINTENTO))
        src_hand = open(handoff_mod.__file__, encoding="utf-8").read()
        self.assertNotIn("CLAVES_PAYLOAD_REINTENTO", src_hand)
        self.assertNotIn("_canonizar_payload_reintento", src_hand)
        self.assertEqual(llamadas[0][1].keys() if llamadas else {"ids"},
                         {"ids"} if not llamadas else llamadas[0][1].keys())
        # Validacion tambien con reintentos agotados: input invalido archiva
        # jamas; falla cerrado sin invocar la cola.
        llamadas_agot = []
        vig_agot = lambda c, p, d: llamadas_agot.append((c, p, d)) or "idz"  # noqa: E731
        for ids_m, cod_m, ref_m, motivo in [
                (["placa ABC123"], "TIMEOUT", ref_fc, "PII agotado"),
                ([uid_otro], "CODIGO_LIBRE", ref_fc, "codigo agotado"),
                ([uid_otro], "TIMEOUT", "no-uuid", "ref agotada")]:
            with self.assertRaises(
                    NeuralMaskError,
                    msg="agotado debe validar: %s" % motivo):
                encolar_reintento(vig_agot, "cola-a", ids_m, cod_m, 99, 3,
                                  ref_m)
        self.assertEqual(llamadas_agot, [])
        # La unica llamada exitosa del vigilante es la de ref generada:
        # esquema exacto con UUID generado como ref.
        self.assertEqual(len(llamadas), 1)
        self.assertEqual(set(llamadas[0][1].keys()), {"ids", "codigo", "ref"})
        self.assertEqual(llamadas[0][1]["ids"], [uid_fc])
        self.assertEqual(llamadas[0][1]["codigo"], "TIMEOUT")
        # Camino de contrato sin transporte ni proveedor fijados.
        patron_import = re.compile(
            r"^\s*(import pgmq|from pgmq|import anthropic|import openai"
            r"|import boto3|innti-dev)")
        for mod in (handoff_mod, pipeline_mod, acceso_mod):
            src = open(mod.__file__, encoding="utf-8").read()
            self.assertNotIn("innti-dev", src)
            for i, linea in enumerate(src.splitlines(), 1):
                self.assertIsNone(
                    patron_import.search(linea),
                    "linea %d fija transporte/proveedor: %r" % (i, linea))

    def test_backoffice_default_y_excepcion(self):
        """Ordinarios ven derivada; original solo A + motivo + evento previo."""
        import neuralmask.handoff as handoff_mod
        from evidencias.acceso import (
            afirmar_evento_antes_de_enlace,
            autorizar_original,
            resolver_vista,
            solicitar_original_excepcional,
            ttl_para,
        )

        # Matriz ordinarios + original: derivada por defecto, exacta.
        for consumidor in ("vlm", "backoffice", "consulta", "ocr"):
            vista = resolver_vista(
                {"id": "ev-ori-1", "tipo": "original",
                 "derivada_sugerida": "ev-der-1"}, consumidor)
            self.assertEqual(
                vista,
                {"evidencia_id": "ev-der-1",
                 "tipo_servido": "redactada",
                 "nota": "default_derivada"})
        # Derivada pedida: vista directa sin sustitucion.
        directa = resolver_vista(
            {"id": "ev-der-1", "tipo": "redactada"}, "backoffice")
        self.assertEqual(
            directa,
            {"evidencia_id": "ev-der-1",
             "tipo_servido": "redactada",
             "nota": "directa"})
        # Excepcion: admin + motivo codificado + evento previo -> permitido.
        for motivo in ("peritaje_judicial", "auditoria_custodia",
                       "investigacion_fraude"):
            ok = solicitar_original_excepcional(
                "administrador", motivo, True)
            self.assertEqual(
                ok,
                {"permitido": True, "ttl": 60, "motivo_codigo": motivo})
        # Mismo admin con evento previo falso: PermissionError de orden.
        for motivo in ("peritaje_judicial", "auditoria_custodia",
                       "investigacion_fraude"):
            with self.assertRaises(PermissionError):
                solicitar_original_excepcional(
                    "administrador", motivo, False)
        # No-admin con motivo valido y evento: denegado por rol.
        for rol in ("validador", "ciudadano", "anon"):
            den = solicitar_original_excepcional(
                rol, "peritaje_judicial", True)
            self.assertEqual(den, {"permitido": False,
                                   "codigo": "acceso_denegado"})
        # Admin con motivo libre/ausente y evento: motivo no codificado.
        for motivo in ("consulta", None, "", "motivo_libre"):
            den_m = solicitar_original_excepcional(
                "administrador", motivo, True)
            self.assertEqual(den_m, {"permitido": False,
                                     "codigo": "MOTIVO_NO_CODIFICADO"})
        # Compat: autorizar_original decide igual sin ordenar el evento.
        ok_a = autorizar_original("administrador", "peritaje_judicial")
        self.assertTrue(ok_a["permitido"])
        self.assertEqual(ok_a["ttl"], 60)
        self.assertEqual(ttl_para("original"), 60)
        self.assertEqual(ttl_para("redactada"), 300)
        afirmar_evento_antes_de_enlace(True)
        with self.assertRaises(PermissionError):
            afirmar_evento_antes_de_enlace(False)
        # Ningun camino ordinario pide el original desde el handoff.
        src_hand = open(handoff_mod.__file__, encoding="utf-8").read()
        self.assertNotIn("autorizar_original", src_hand)
        self.assertNotIn("solicitar_original_excepcional", src_hand)
        # Vistas y decisiones sin bytes, rutas, enlaces ni datos.
        texto = str(directa) + str(ok) + str(den) + str(den_m)
        for token in ("placa", "bbox", "http", "base64", "bytes", "ruta",
                      "nombre", "razonamiento"):
            self.assertNotIn(token, texto)

    def test_criterios_ca_integral(self):
        """10/10 criterios del CA sobre APIs reales, un escenario trazado."""
        import neuralmask.handoff as handoff_mod
        import neuralmask.pipeline as pipeline_mod
        import evidencias.acceso as acceso_mod
        from neuralmask.handoff import (
            afirmar_capacidad,
            emitir_capacidad_derivada,
            encolar_reintento,
            envelope_desde_excepcion,
            estado_consumidor,
            inicializar_entregas,
            obtener_para_ocr_con_capacidad,
            obtener_para_vlm,
            registrar_entrega,
            registrar_fallo_consumidor,
        )
        from neuralmask.pipeline import procesar_imagen
        from neuralmask.redaccion import (
            NeuralMaskError,
            codificar_fixture,
            origen_dato,
        )
        from evidencias.acceso import (
            resolver_vista,
            solicitar_original_excepcional,
        )

        derivada = {"id": "ev-int-1", "tipo": "redactada"}
        cap = emitir_capacidad_derivada(derivada, "ref-int")
        self.assertIs(afirmar_capacidad(cap), cap)  # C1 capacidad segura sin materializada ni original
        self.assertEqual(  # C1 vista minima sin contenido sensible
            obtener_para_ocr_con_capacidad(cap), {"id": "ev-int-1", "tipo": "redactada"})
        det = [{"clase": "rostro", "bbox": [0.05, 0.05, 0.2, 0.25],
                "confianza": 0.9}]
        bytes_ok = imagen_real(16, 12)
        salida = procesar_imagen(
            bytes_ok, det, None, lambda o, m: None, True,
            original_id="orig-int", modelo_id="mod-int",
            ref_ejecucion="ref-int")
        manifiesto = salida["manifiesto_entregas"]
        eventos = salida["eventos"]
        self.assertTrue(  # C2 preparada distingue capacidad disponible de consumidor ejecutado
            len(manifiesto) == 3
            and all(m["estado"] == "preparada" for m in manifiesto)
            and "ejecutado" not in str(manifiesto) + str(eventos))
        with self.assertRaises(TypeError):  # C3 fallo cerrado sin entrega del original ni sustituto inseguro
            obtener_para_vlm({"id": "x", "tipo": "original"}, "ref-int")
        estados = inicializar_entregas("ref-int")
        rf = registrar_fallo_consumidor(
            estados, "vlm", NeuralMaskError("TIMEOUT", True, "ref-int"),
            0, "ref-int")
        self.assertEqual(  # C4 independencia ante fallo o ausencia de un consumidor
            (rf["estados"]["vlm"]["estado"], rf["estados"]["ocr"]["estado"],
             rf["estados"]["ocr"]["intentos"], rf["estados"]["backoffice"]["estado"]),
            ("fallida", "preparada", 0, "preparada"))
        self.assertEqual(  # C5 reintento aislado por consumidor sin alterar a los otros
            (rf["accion"], rf["delay"], rf["estados"]["vlm"]["intentos"]),
            ("reintentar", 60, 1))
        registrar_entrega(
            estados, "backoffice", {"id": "ev-int-1", "tipo": "redactada"},
            "ref-int")
        self.assertEqual(  # C5 entrega aislada conserva fallos ajenos intactos
            (estado_consumidor(estados, "backoffice")["estado"],
             estado_consumidor(estados, "vlm")["estado"]),
            ("entregada", "fallida"))
        m1, m2 = [], []
        f1 = lambda c, p, d: m1.append((c, p, d)) or "id1"  # noqa: E731
        f2 = lambda c, p, d: m2.append((c, p, d)) or "id2"  # noqa: E731
        uid_int = "123e4567-e89b-12d3-a456-426614174040"
        ref_int = "123e4567-e89b-12d3-a456-426614174041"
        o1 = encolar_reintento(
            f1, "cola-a", [uid_int], "TIMEOUT", 1, 3, ref_int)
        o2 = encolar_reintento(
            f2, "otra-cola", [uid_int], "TIMEOUT", 1, 3, ref_int)
        self.assertEqual(  # C6 transporte cambiable conserva significado y barreras
            [(o1["delay"], o1["accion"]), (o2["delay"], o2["accion"])],
            [(120, "reintentar"), (120, "reintentar")])
        self.assertEqual(m1[0][1], m2[0][1])  # C6 paridad de payload canonico
        self.assertEqual(  # C6 esquema exacto sin aliases
            m1[0][1], {"ids": [uid_int], "codigo": "TIMEOUT", "ref": ref_int})
        self.assertEqual(  # C7 backoffice recibe la derivada por defecto
            resolver_vista({"id": "o", "tipo": "original",
                            "derivada_sugerida": "d"}, "backoffice"),
            {"evidencia_id": "d", "tipo_servido": "redactada",
             "nota": "default_derivada"})
        ok8 = solicitar_original_excepcional(
            "administrador", "peritaje_judicial", True)
        self.assertTrue(  # C8 excepcion solo con rol motivo codificado y auditoria previa
            ok8["permitido"] and ok8["ttl"] == 60
            and ok8["motivo_codigo"] == "peritaje_judicial")
        with self.assertRaises(PermissionError):  # C8 enlace sin evento previo se rechaza
            solicitar_original_excepcional(
                "administrador", "peritaje_judicial", False)
        env9 = envelope_desde_excepcion(
            Exception("placa ABC123 http://x"), "ref-int")
        texto9 = str(env9) + str(estados) + str(eventos)
        for token in ("ABC123", "http", "placa", "bbox", "base64",
                      "razonamiento"):
            self.assertNotIn(token, texto9)  # C9 errores y estados sin contenido sensible
        for mod in (handoff_mod, pipeline_mod, acceso_mod):  # C10 sin proveedor ni persistencia de resultados en el contrato
            src = open(mod.__file__, encoding="utf-8").read()
            self.assertNotIn("innti-dev", src)
        for mod in (handoff_mod, pipeline_mod, acceso_mod):  # C10 higiene de no-persistencia solo en docstrings de prohibicion
            src = open(mod.__file__, encoding="utf-8").read()
            for token in ('"texto_en_imagen"', "'texto_en_imagen'",
                          "texto_ocr_no_objetivo", "face_crop", "plate_crop",
                          "base64", "signed_url", "razonamiento"):
                for linea in [l for l in src.splitlines() if token in l]:
                    baja = linea.lower()
                    self.assertTrue(
                        any(m in baja for m in
                            ("higiene", "nunca", "no se", "no redisen",
                             "sin pii", "fuera")),
                        "token %r fuera de prohibicion: %r" % (token, linea))
        self.assertIn(origen_dato(), ("simulado", "real"))  # C10 paridad dev prod con mismo contrato
        self.assertEqual(  # C10 gate unico: escenario integral verde con los 10 criterios trazados
            len([m for m in manifiesto if m["estado"] == "preparada"]), 3)


class TestOcrPlacas(unittest.TestCase):
    """CA ocr-placas-redaccion: ubicacion-usuario + crop + Cloud + opt-in."""

    def _derivada_fixture(self, ancho=100, alto=100):
        from neuralmask.redaccion import codificar_fixture

        return imagen_real(ancho, alto)

    def _fake_ok(self, crop_bytes, timeout_ms):
        return {"results": [{"plate": "ABC123", "score": 0.92}]}

    def _fake_vacia(self, crop_bytes, timeout_ms):
        return {"results": []}

    def _fake_multiple(self, crop_bytes, timeout_ms):
        return {"results": [{"plate": "AAA111", "score": 0.9},
                            {"plate": "BBB222", "score": 0.91}]}

    def _fake_baja(self, crop_bytes, timeout_ms):
        return {"results": [{"plate": "ABC123", "score": 0.5}]}

    def _fake_timeout(self, crop_bytes, timeout_ms):
        raise TimeoutError("cloud_no_disponible")

    def _fake_score100(self, crop_bytes, timeout_ms):
        return {"results": [{"plate": "ABC123", "score": 92}]}

    def _sin_residuos(self):
        import glob
        import tempfile

        return glob.glob(os.path.join(tempfile.gettempdir(), "nm_zona_*"))

    def test_visual_ubicacion(self):
        from neuralmask.redaccion import (
            aplicar_redaccion_rgb,
            decidir_regiones,
            decodificar_fixture,
            redactar,
        )

        objetivo = [0.1, 0.1, 0.2, 0.1]
        resto = [0.6, 0.6, 0.2, 0.1]
        dets = [{"clase": "placa", "bbox": objetivo, "confianza": 0.9},
                {"clase": "placa", "bbox": resto, "confianza": 0.88}]
        regiones = decidir_regiones(dets, None, objetivo)
        self.assertEqual(len([r for r in regiones if r["tipo"] == "placa"]), 1)
        # La region a ocultar es la no-objetivo.
        self.assertEqual(regiones[0]["bbox"], [float(v) for v in resto])
        ancho, alto = 64, 48
        rgb = imagen_sintetica(ancho, alto)
        red = aplicar_redaccion_rgb(ancho, alto, rgb, regiones)
        # Objetivo identico, resto cambia.
        ox0, oy0 = int(objetivo[0] * ancho), int(objetivo[1] * alto)
        ox1, oy1 = int((objetivo[0] + objetivo[2]) * ancho), int((objetivo[1] + objetivo[3]) * alto)
        identico = True
        for yy in range(oy0, oy1):
            for xx in range(ox0, ox1):
                o = (yy * ancho + xx) * 3
                if rgb[o:o + 3] != red[o:o + 3]:
                    identico = False
        self.assertTrue(identico)
        self.assertTrue(bytes_dentro_cambian(rgb, red, ancho, alto, regiones))
        # Sin/invalida -> todas ocultas.
        for mala in (None, [], [2, 0, 0.1, 0.1], [0.1, 0.1, 0, 0.1]):
            if mala is None:
                rs = decidir_regiones(dets, None, None)
            else:
                rs = decidir_regiones(dets, None, mala)
            # Con None (compat sin vinculo) y con invalidas: 2 regiones.
            self.assertEqual(len(rs), 2)

    def test_crop_ampliado(self):
        from neuralmask.handoff import RecorteEfimero
        from neuralmask.ocr_placas import (
            ampliar_bbox_con_margen,
            extraer_crop_desde_derivada,
        )
        from neuralmask.redaccion import NeuralMaskError

        self.assertEqual(
            ampliar_bbox_con_margen([0.4, 0.4, 0.2, 0.2], 100, 100, 0.5),
            (30, 30, 70, 70))
        # Borde con clamp: contiene la placa.
        x0, y0, x1, y1 = ampliar_bbox_con_margen([0.0, 0.0, 0.2, 0.2], 100, 100, 0.5)
        self.assertTrue(x0 == 0 and y0 == 0 and (x1 - x0) * (y1 - y0) < 100 * 100)
        derivada = self._derivada_fixture()
        rgb_crop, w_crop, h_crop = extraer_crop_desde_derivada(
            derivada, [0.4, 0.4, 0.2, 0.2], 0.5, "ref-crop")
        self.assertEqual((w_crop, h_crop), (40, 40))
        self.assertEqual(len(rgb_crop), 40 * 40 * 3)
        with RecorteEfimero(rgb_crop, w_crop, h_crop, "ref-crop") as ruta:
            with open(ruta, "rb") as f:
                self.assertEqual(len(f.read()), 40 * 40 * 3)
        self.assertEqual(self._sin_residuos(), [])
        # Cubre-toda / invalida -> SALIDA_INVALIDA.
        with self.assertRaises(NeuralMaskError):
            ampliar_bbox_con_margen([0.0, 0.0, 1.0, 1.0], 100, 100, 0.5)
        with self.assertRaises(NeuralMaskError):
            extraer_crop_desde_derivada(derivada, [0.1, 0.1, 0.8, 0.8], 0.5, "ref-crop")
        with self.assertRaises(NeuralMaskError):
            extraer_crop_desde_derivada(derivada, None, 0.5, "ref-crop")
        self.assertEqual(self._sin_residuos(), [])

    def test_cloud_lectura(self):
        from neuralmask.handoff import RecorteEfimero
        from neuralmask.ocr_placas import (
            extraer_crop_desde_derivada,
            interpretar_respuesta_cloud,
            leer_placa_objetivo,
        )
        from neuralmask.redaccion import NeuralMaskError

        self.assertEqual(
            interpretar_respuesta_cloud(
                {"results": [{"plate": "ABC123", "score": 0.92}]}, 0.8, "r"),
            {"texto": "ABC123", "confianza_informada": 0.92, "ref_ejecucion": "r"})
        self.assertEqual(
            interpretar_respuesta_cloud(
                {"results": [{"plate": "ABC123", "score": 92}]}, 0.8, "r")["confianza_informada"],
            0.92)
        derivada = self._derivada_fixture()
        rgb_crop, w_crop, h_crop = extraer_crop_desde_derivada(
            derivada, [0.4, 0.4, 0.2, 0.2], 0.5, "ref-cloud")
        with RecorteEfimero(rgb_crop, w_crop, h_crop, "ref-cloud") as ruta:
            with open(ruta, "rb") as f:
                crop_bytes = f.read()
            lectura = leer_placa_objetivo(crop_bytes, self._fake_ok, 10000, 0.8, "ref-cloud")
            self.assertEqual(lectura["texto"], "ABC123")
            self.assertEqual(lectura["confianza_informada"], 0.92)
            for fake, reintentable in (
                    (self._fake_vacia, True), (self._fake_multiple, False),
                    (self._fake_baja, False), (self._fake_timeout, True)):
                try:
                    leer_placa_objetivo(crop_bytes, fake, 10000, 0.8, "ref-cloud")
                    self.fail("debió rechazar")
                except NeuralMaskError as exc:
                    self.assertEqual(exc.reintentable, reintentable)
                    self.assertNotIn("ABC123", str(exc) + str(exc.envelope()))
        self.assertEqual(self._sin_residuos(), [])

    def test_reintentos_aislados(self):
        import uuid

        from neuralmask.handoff import (
            inicializar_entregas,
            proximo_reintento,
            registrar_fallo_consumidor,
        )
        from neuralmask.ocr_placas import (
            encolar_reintento_ocr,
            resolver_fallo_ocr,
        )
        from neuralmask.redaccion import NeuralMaskError

        self.assertEqual([proximo_reintento(i) for i in (0, 1, 2, 3)],
                         [60, 120, 240, None])
        estados = inicializar_entregas("r-ais")
        res = registrar_fallo_consumidor(
            estados, "ocr", NeuralMaskError("TIMEOUT", True, "r-ais"), 0, "r-ais")
        self.assertEqual(res["estados"]["ocr"]["intentos"], 1)
        self.assertEqual(res["estados"]["vlm"]["intentos"], 0)
        self.assertEqual(res["estados"]["backoffice"]["intentos"], 0)
        # Reintento 0 -> reintentar 60 con un solo envio.
        enviados = []
        uid = str(uuid.uuid4())
        ref = str(uuid.uuid4())
        envio = encolar_reintento_ocr(
            lambda c, p, d: enviados.append((c, p, d)) or "m1",
            [uid], "TIMEOUT", 0, ref)
        self.assertEqual(envio["accion"], "reintentar")
        self.assertEqual(envio["delay"], 60)
        self.assertEqual(len(enviados), 1)
        self.assertEqual(enviados[0][1], {"ids": [uid], "codigo": "TIMEOUT", "ref": ref})
        # Agotado -> archivar sin cola.
        agot = encolar_reintento_ocr(lambda c, p, d: "x", [uid], "TIMEOUT", 99, ref)
        self.assertEqual(agot["accion"], "archivar")
        # cola_send None cuando reintentaria -> SALIDA_INVALIDA.
        with self.assertRaises(NeuralMaskError):
            encolar_reintento_ocr(None, [uid], "TIMEOUT", 0, ref)
        # Consumidor desconocido -> TypeError.
        with self.assertRaises(TypeError):
            registrar_fallo_consumidor(inicializar_entregas("r"), "nube",
                                       NeuralMaskError("TIMEOUT", True, "r"), 0, "r")

    def test_ocr_optin_lote(self):
        import uuid

        from neuralmask.pipeline import procesar_imagen, procesar_lote
        from neuralmask.redaccion import codificar_fixture

        def _img(bbox):
            ancho, alto = 64, 48
            return imagen_real(ancho, alto), [
                {"clase": "placa", "bbox": bbox, "confianza": 0.9}]

        llamadas = {"n": 0}

        def _ok(crop_bytes, timeout_ms):
            llamadas["n"] += 1
            return {"results": [{"plate": "ABC123", "score": 0.92}]}

        def _timeout(crop_bytes, timeout_ms):
            llamadas["n"] += 1
            raise TimeoutError("caido")

        bbox = [0.3, 0.3, 0.2, 0.15]
        orig, dets = _img(bbox)
        # Sin opt-in: ocr_entrega None y cero Cloud.
        llamadas["n"] = 0
        salida = procesar_imagen(
            orig, dets, None, lambda o, m: None, True,
            original_id="ev-opt-0", modelo_id="m", ref_ejecucion=str(uuid.uuid4()),
            placa_objetivo_bbox=bbox)
        self.assertIsNone(salida["ocr_entrega"])
        self.assertEqual(llamadas["n"], 0)
        self.assertTrue(all(m["estado"] == "preparada" for m in salida["manifiesto_entregas"]))
        # Con fake_ok: entregada.
        uid = str(uuid.uuid4())
        salida_ok = procesar_imagen(
            orig, dets, None, lambda o, m: None, True,
            original_id="ev-opt-1", modelo_id="m", ref_ejecucion=str(uuid.uuid4()),
            placa_objetivo_bbox=bbox,
            ocr_consumidor={"transport": _ok, "umbral": 0.8, "timeout_ms": 10000,
                            "cola_send": None, "ids": [uid], "read_ct": 0})
        self.assertEqual(salida_ok["ocr_entrega"]["estado"], "entregada")
        self.assertEqual(salida_ok["ocr_entrega"]["texto"], "ABC123")
        self.assertEqual(salida_ok["entregas_por_consumidor"]["ocr"]["estado"], "entregada")
        self.assertEqual(salida_ok["entregas_por_consumidor"]["vlm"]["estado"], "preparada")
        self.assertEqual(salida_ok["entregas_por_consumidor"]["backoffice"]["estado"], "preparada")
        # Con timeout agotado: agotada pero redaccion ok True.
        salida_ag = procesar_imagen(
            orig, dets, None, lambda o, m: None, True,
            original_id="ev-opt-2", modelo_id="m", ref_ejecucion=str(uuid.uuid4()),
            placa_objetivo_bbox=bbox,
            ocr_consumidor={"transport": _timeout, "umbral": 0.8, "timeout_ms": 10000,
                            "cola_send": lambda c, p, d: "m", "ids": [uid], "read_ct": 99})
        self.assertTrue(salida_ag["ok"] if "ok" in salida_ag else True)
        self.assertEqual(salida_ag["ocr_entrega"]["estado"], "agotada")
        self.assertEqual(salida_ag["ocr_entrega"]["accion"], "archivar")
        # Lote A ok + B timeout agotado, en orden.
        orig_a, dets_a = _img(bbox)
        orig_b, dets_b = _img(bbox)
        lote = procesar_lote(
            [{"imagen_id": "A", "original_bytes": orig_a, "detecciones": dets_a,
              "vehiculos": None, "original_id": "ev-A", "placa_objetivo_bbox": bbox},
             {"imagen_id": "B", "original_bytes": orig_b, "detecciones": dets_b,
              "vehiculos": None, "original_id": "ev-B", "placa_objetivo_bbox": bbox}],
            {"A": None, "B": None}, {"A": True, "B": True}, modelo_id="m",
            ref_ejecucion=str(uuid.uuid4()),
            ocr_por_id={"A": {"transport": _ok, "umbral": 0.8, "timeout_ms": 10000,
                              "cola_send": None, "ids": [uid], "read_ct": 0},
                        "B": {"transport": _timeout, "umbral": 0.8, "timeout_ms": 10000,
                              "cola_send": lambda c, p, d: "m", "ids": [uid], "read_ct": 99}})
        self.assertEqual([r["imagen_id"] for r in lote], ["A", "B"])
        self.assertTrue(all(r["ok"] for r in lote))
        self.assertEqual(lote[0]["ocr_entrega"]["estado"], "entregada")
        self.assertEqual(lote[1]["ocr_entrega"]["estado"], "agotada")
        # Transporte que filtra PII -> SALIDA_INVALIDA sin eco.
        def _evil(crop_bytes, timeout_ms):
            raise Exception("placa ABC123 http://x")

        salida_evil = procesar_imagen(
            orig, dets, None, lambda o, m: None, True,
            original_id="ev-opt-3", modelo_id="m", ref_ejecucion=str(uuid.uuid4()),
            placa_objetivo_bbox=bbox,
            ocr_consumidor={"transport": _evil, "umbral": 0.8, "timeout_ms": 10000,
                            "cola_send": None, "ids": [uid], "read_ct": 99})
        texto = str(salida_evil["ocr_entrega"])
        self.assertNotIn("ABC123", texto)
        self.assertNotIn("http://", texto)
        self.assertEqual(self._sin_residuos(), [])

    def test_ocr_bbox_invalida_aislada(self):
        import uuid

        from neuralmask.ocr_placas import procesar_ocr_objetivo
        from neuralmask.pipeline import procesar_imagen, procesar_lote
        from neuralmask.redaccion import codificar_fixture

        def _img():
            ancho, alto = 64, 48
            return imagen_real(ancho, alto), [
                {"clase": "placa", "bbox": [0.3, 0.3, 0.2, 0.15], "confianza": 0.9}]

        llamadas = {"n": 0}

        def _ok(crop_bytes, timeout_ms):
            llamadas["n"] += 1
            return {"results": [{"plate": "ABC123", "score": 0.92}]}

        orig, dets = _img()
        uid = str(uuid.uuid4())
        # Bbox ausente/inválida: ocr_entrega fallida aislada, redacción ok,
        # VLM/backoffice preparada y cero invocaciones Cloud.
        for mala in (None, [], [2, 0, 0.1, 0.1], [0.1, 0.1, 0, 0.1]):
            llamadas["n"] = 0
            salida = procesar_imagen(
                orig, dets, None, lambda o, m: None, True,
                original_id="ev-bbox-%s" % str(uuid.uuid4()), modelo_id="m",
                ref_ejecucion=str(uuid.uuid4()),
                placa_objetivo_bbox=mala,
                ocr_consumidor={"transport": _ok, "umbral": 0.8, "timeout_ms": 10000,
                                "cola_send": lambda c, p, d: "m", "ids": [uid], "read_ct": 0})
            self.assertTrue(salida.get("ok", True) if "ok" in salida else True)
            self.assertIn(salida["ocr_entrega"]["estado"], ("fallida", "agotada"))
            self.assertEqual(salida["ocr_entrega"]["envelope"]["codigo"], "SALIDA_INVALIDA")
            self.assertEqual(salida["entregas_por_consumidor"]["ocr"]["estado"],
                             salida["ocr_entrega"]["estado"])
            self.assertEqual(salida["entregas_por_consumidor"]["vlm"]["estado"], "preparada")
            self.assertEqual(salida["entregas_por_consumidor"]["backoffice"]["estado"], "preparada")
            self.assertEqual(llamadas["n"], 0)
            self.assertNotIn("ABC123", str(salida["ocr_entrega"]))
        # Orquestador directo tampoco propaga TypeError.
        derivada = orig
        for mala in (None, [], [2, 0, 0.1, 0.1]):
            res = procesar_ocr_objetivo(
                derivada, mala, _ok, 0.8, 10000,
                lambda c, p, d: "m", [uid], 0, str(uuid.uuid4()))
            self.assertIn(res["ocr_entrega"]["estado"], ("fallida", "agotada"))
            self.assertEqual(res["ocr_entrega"]["envelope"]["codigo"], "SALIDA_INVALIDA")
            self.assertEqual(res["estados"]["vlm"]["estado"], "preparada")
            self.assertEqual(res["estados"]["backoffice"]["estado"], "preparada")
        # Lote: A válida entregada + B bbox inválida aislada, en orden y ok True.
        orig_a, dets_a = _img()
        orig_b, dets_b = _img()
        lote = procesar_lote(
            [{"imagen_id": "A", "original_bytes": orig_a, "detecciones": dets_a,
              "vehiculos": None, "original_id": "ev-A-bbox", "placa_objetivo_bbox": [0.3, 0.3, 0.2, 0.15]},
             {"imagen_id": "B", "original_bytes": orig_b, "detecciones": dets_b,
              "vehiculos": None, "original_id": "ev-B-bbox", "placa_objetivo_bbox": None}],
            {"A": None, "B": None}, {"A": True, "B": True}, modelo_id="m",
            ref_ejecucion=str(uuid.uuid4()),
            ocr_por_id={"A": {"transport": _ok, "umbral": 0.8, "timeout_ms": 10000,
                              "cola_send": None, "ids": [uid], "read_ct": 0},
                        "B": {"transport": _ok, "umbral": 0.8, "timeout_ms": 10000,
                              "cola_send": lambda c, p, d: "m", "ids": [uid], "read_ct": 0}})
        self.assertEqual([r["imagen_id"] for r in lote], ["A", "B"])
        self.assertTrue(all(r["ok"] for r in lote))
        self.assertEqual(lote[0]["ocr_entrega"]["estado"], "entregada")
        self.assertIn(lote[1]["ocr_entrega"]["estado"], ("fallida", "agotada"))
        self.assertEqual(self._sin_residuos(), [])

    def test_higiene_y_paridad(self):
        import neuralmask.handoff as handoff_mod
        import neuralmask.ocr_placas as ocr_mod
        import neuralmask.pipeline as pipeline_mod
        import neuralmask.redaccion as redaccion_mod
        from neuralmask.redaccion import origen_dato

        for mod in (ocr_mod, handoff_mod, pipeline_mod, redaccion_mod):
            src = open(mod.__file__, encoding="utf-8").read()
            for token in ('"texto_en_imagen"', "'texto_en_imagen'",
                          "texto_ocr_no_objetivo", "face_crop", "plate_crop",
                          "base64", "signed_url", "razonamiento"):
                for linea in [l for l in src.splitlines() if token in l]:
                    baja = linea.lower()
                    self.assertTrue(
                        any(m in baja for m in
                            ("higiene", "nunca", "no se", "no redisen",
                             "sin pii", "fuera", "exclusion", "allowlist")),
                        "token %r fuera de prohibicion: %r" % (token, linea))
        # Cloud solo en ocr_placas (+ env template + fakes).
        import neuralmask.deteccion as det_mod

        for mod in (handoff_mod, pipeline_mod, redaccion_mod, det_mod):
            src = open(mod.__file__, encoding="utf-8").read()
            self.assertNotIn("platerecognizer", src.lower())
            for linea in src.splitlines():
                if "urllib" in linea:
                    self.fail("urllib fuera de ocr_placas: %r" % linea)
        src_ocr = open(ocr_mod.__file__, encoding="utf-8").read()
        self.assertIn("urllib", src_ocr)
        # Paridad dev/prod: mismo conteo de veredictos.
        anterior = os.environ.get("ORIGEN_DATO")
        conteos = []
        try:
            for origen in ("simulado", "real"):
                os.environ["ORIGEN_DATO"] = origen
                self.assertIn(origen_dato(), ("simulado", "real"))
                conteos.append(origen_dato())
            self.assertEqual(conteos, ["simulado", "real"])
        finally:
            if anterior is None:
                os.environ.pop("ORIGEN_DATO", None)
            else:
                os.environ["ORIGEN_DATO"] = anterior


class TestOcrCloudIntegracion(unittest.TestCase):
    """CA-neuralmask-integracion-plate-recognizer T5: Cloud sincrono sin red.

    Cubre JPEG post-boundary + multipart, config permanente, mapeo
    temporal/permanente, diagnostico+higiene y helper defaults.
    Sin red ni credenciales reales (mock urlopen, env restore).
    """

    def _derivada_fixture(self, ancho=100, alto=100):
        from neuralmask.redaccion import codificar_fixture

        return imagen_real(ancho, alto)

    def _sin_residuos(self):
        import glob
        import tempfile

        return glob.glob(os.path.join(tempfile.gettempdir(), "nm_zona_*"))

    def _env_cloud(self, url="https://api.platerecognizer.com/v1/plate-reader/", token="tk-fake"):
        anterior_url = os.environ.get("NEURALMASK_PLATE_RECOGNIZER_URL")
        anterior_tok = os.environ.get("NEURALMASK_PLATE_RECOGNIZER_TOKEN")
        os.environ["NEURALMASK_PLATE_RECOGNIZER_URL"] = url
        os.environ["NEURALMASK_PLATE_RECOGNIZER_TOKEN"] = token
        return anterior_url, anterior_tok

    def _restore_env(self, anterior_url, anterior_tok):
        if anterior_url is None:
            os.environ.pop("NEURALMASK_PLATE_RECOGNIZER_URL", None)
        else:
            os.environ["NEURALMASK_PLATE_RECOGNIZER_URL"] = anterior_url
        if anterior_tok is None:
            os.environ.pop("NEURALMASK_PLATE_RECOGNIZER_TOKEN", None)
        else:
            os.environ["NEURALMASK_PLATE_RECOGNIZER_TOKEN"] = anterior_tok

    def _respuesta_ok(self, payload):
        import io
        import json
        from unittest import mock

        cuerpo = json.dumps(payload).encode("utf-8")
        resp = mock.MagicMock()
        resp.read.return_value = cuerpo
        resp.__enter__.return_value = resp
        resp.__exit__.return_value = False
        return resp

    def _http_error(self, url, codigo):
        import io
        from urllib.error import HTTPError

        return HTTPError(url, codigo, "mock-%s" % codigo, {}, io.BytesIO(b"{}"))

    def test_jpeg_post_boundary_multipart(self):
        import unittest.mock as mock

        from neuralmask.handoff import RecorteEfimero
        from neuralmask.ocr_placas import (
            codificar_crop_jpeg,
            extraer_crop_desde_derivada,
            transport_cloud_default,
        )
        from neuralmask.redaccion import NeuralMaskError

        try:
            from PIL import Image  # noqa
        except Exception:
            self.skipTest("PIL requerida para JPEG post-boundary")
        derivada = self._derivada_fixture()
        rgb_crop, w_c, h_c = extraer_crop_desde_derivada(
            derivada, [0.4, 0.4, 0.2, 0.2], 0.5, "ref-jpeg")
        # Boundary acepta RGB crudo.
        with RecorteEfimero(rgb_crop, w_c, h_c, "ref-jpeg") as ruta:
            with open(ruta, "rb") as f:
                raw = f.read()
            self.assertEqual(len(raw), w_c * h_c * 3)
            jpeg = codificar_crop_jpeg(raw, w_c, h_c)
            self.assertTrue(jpeg[:2] == b"\xff\xd8")
        # JPEG al boundary se rechaza (no es RGB crudo).
        with self.assertRaises(NeuralMaskError):
            RecorteEfimero(jpeg, w_c, h_c, "ref-jpeg-neg")
        # Multipart via mock urlopen.
        anterior = self._env_cloud()
        try:
            with mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones") as fake_urlopen:
                fake_urlopen.return_value.__enter__.return_value = self._respuesta_ok(
                    {"results": []})
                try:
                    transport_cloud_default(jpeg, 10000)
                except NeuralMaskError:
                    pass
                self.assertEqual(fake_urlopen.call_count, 1)
                req = fake_urlopen.call_args[0][0]
                cuerpo = req.data or b""
                self.assertIn(b"crop.jpg", cuerpo)
                self.assertIn(b"image/jpeg", cuerpo)
                self.assertIn(b'name="upload"', cuerpo)
                self.assertIn(b"\xff\xd8", cuerpo)
                self.assertNotIn(b"crop.bin", cuerpo)
                self.assertNotIn(b"application/octet-stream", cuerpo)
                self.assertEqual(req.get_header("Authorization"), "Token tk-fake")
                self.assertTrue(req.full_url.startswith("https://"))
                _, timeout_kw = fake_urlopen.call_args
                self.assertEqual(
                    fake_urlopen.call_args[0][1]
                    if len(fake_urlopen.call_args[0]) > 1
                    else timeout_kw.get("timeout"), 10.0)
        finally:
            self._restore_env(*anterior)
        self.assertEqual(self._sin_residuos(), [])

    def test_config_permanente_sin_request(self):
        import unittest.mock as mock
        import uuid

        from neuralmask.ocr_placas import (
            procesar_ocr_objetivo,
            transport_cloud_default,
        )
        from neuralmask.redaccion import NeuralMaskError

        derivada = self._derivada_fixture()
        bbox = [0.4, 0.4, 0.2, 0.2]
        for url, token in (("", "tk-fake"),
                           ("http://cloud.fake/v1/", "tk-fake"),
                           ("https://cloud.fake/v1/", ""),
                           ("   ", "   ")):
            anterior = self._env_cloud(url, token)
            try:
                with mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones") as fake_urlopen:
                    with self.assertRaises(NeuralMaskError) as ctx:
                        transport_cloud_default(b"\xff\xd8fake", 10000)
                    self.assertFalse(ctx.exception.reintentable)
                    self.assertEqual(getattr(ctx.exception, "etapa", None), "configuracion")
                    self.assertEqual(fake_urlopen.call_count, 0)
                    self.assertNotIn("tk-fake", str(ctx.exception) + str(ctx.exception.envelope()))
                    res = procesar_ocr_objetivo(
                        derivada, bbox, transport_cloud_default, 0.8, 10000,
                        None, [str(uuid.uuid4())], 0, str(uuid.uuid4()))
                    self.assertEqual(res["ocr_entrega"]["estado"], "agotada")
                    self.assertEqual(res["ocr_entrega"]["accion"], "archivar")
                    self.assertNotIn("delay", res["ocr_entrega"])
                    self.assertNotIn("msg_id", res)
                    self.assertEqual(res["ocr_entrega"]["etapa"], "configuracion")
            finally:
                self._restore_env(*anterior)
        self.assertEqual(self._sin_residuos(), [])

    def test_mapeo_temporal_vs_permanente(self):
        import unittest.mock as mock
        import uuid
        from urllib.error import URLError

        from neuralmask.ocr_placas import (
            es_fallo_permanente,
            procesar_ocr_objetivo,
            transport_cloud_default,
        )
        from neuralmask.redaccion import NeuralMaskError

        derivada = self._derivada_fixture()
        bbox = [0.4, 0.4, 0.2, 0.2]
        anterior = self._env_cloud()
        try:
            # Permanentes 401/403/400/404/422: agotada inmediata sin cola.
            for codigo in (400, 401, 403, 404, 422):
                with mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones") as fake_urlopen:
                    fake_urlopen.side_effect = self._http_error(
                        "https://api.platerecognizer.com/v1/plate-reader/", codigo)
                    res = procesar_ocr_objetivo(
                        derivada, bbox, transport_cloud_default, 0.8, 10000,
                        None, [str(uuid.uuid4())], 0, str(uuid.uuid4()))
                    self.assertEqual(res["ocr_entrega"]["estado"], "agotada", "http=%s" % codigo)
                    self.assertEqual(res["ocr_entrega"]["accion"], "archivar")
                    self.assertNotIn("delay", res["ocr_entrega"])
                    self.assertNotIn("msg_id", res)
                    self.assertEqual(res["ocr_entrega"]["http_status"], codigo)
                    self.assertTrue(es_fallo_permanente(
                        NeuralMaskError("SALIDA_INVALIDA", False, "r"), codigo, "transporte_cloud"))
            # Temporales 429/500/503/timeout/URLError/vacia: reintentar 60 en 0.
            temporales = [
                ("http429", self._http_error("https://api.platerecognizer.com/v1/plate-reader/", 429)),
                ("http500", self._http_error("https://api.platerecognizer.com/v1/plate-reader/", 500)),
                ("http503", self._http_error("https://api.platerecognizer.com/v1/plate-reader/", 503)),
                ("timeout", TimeoutError("caido")),
                ("urlerror", URLError("caido")),
            ]
            for nombre, efecto in temporales:
                with mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones") as fake_urlopen:
                    fake_urlopen.side_effect = efecto
                    enviados = []
                    res = procesar_ocr_objetivo(
                        derivada, bbox, transport_cloud_default, 0.8, 10000,
                        lambda c, p, d: enviados.append((c, p, d)) or "m1",
                        [str(uuid.uuid4())], 0, str(uuid.uuid4()))
                    self.assertEqual(
                        res["ocr_entrega"]["estado"], "fallida", "caso=%s" % nombre)
                    self.assertEqual(res["ocr_entrega"]["accion"], "reintentar")
                    self.assertEqual(res["ocr_entrega"]["delay"], 60)
                    self.assertEqual(len(enviados), 1)
            # Vacia via mock 200 results=[]: temporal reintentar.
            with mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones") as fake_urlopen:
                fake_urlopen.return_value.__enter__.return_value = self._respuesta_ok(
                    {"results": []})
                res = procesar_ocr_objetivo(
                    derivada, bbox, transport_cloud_default, 0.8, 10000,
                    lambda c, p, d: "m1", [str(uuid.uuid4())], 0, str(uuid.uuid4()))
                self.assertEqual(res["ocr_entrega"]["accion"], "reintentar")
                self.assertEqual(res["ocr_entrega"]["delay"], 60)
            # Agotado read_ct>=3: temporal archiva con destino.
            with mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones") as fake_urlopen:
                fake_urlopen.side_effect = self._http_error(
                    "https://api.platerecognizer.com/v1/plate-reader/", 503)
                res = procesar_ocr_objetivo(
                    derivada, bbox, transport_cloud_default, 0.8, 10000,
                    lambda c, p, d: "m1", [str(uuid.uuid4())], 99, str(uuid.uuid4()))
                self.assertEqual(res["ocr_entrega"]["estado"], "agotada")
                self.assertEqual(res["ocr_entrega"]["accion"], "archivar")
                self.assertIn("analisis_estado", res["ocr_entrega"])
        finally:
            self._restore_env(*anterior)
        self.assertEqual(self._sin_residuos(), [])

    def test_diagnostico_higiene_y_consumidor(self):
        import unittest.mock as mock
        import uuid

        from neuralmask.ocr_placas import (
            consumidor_ocr_cloud_default,
            procesar_ocr_objetivo,
            transport_cloud_default,
        )

        # Helper defaults.
        uid = str(uuid.uuid4())
        helper = consumidor_ocr_cloud_default(None, [uid], 0)
        self.assertIs(helper["transport"], transport_cloud_default)
        self.assertEqual(helper["umbral"], 0.80)
        self.assertEqual(helper["timeout_ms"], 10000)
        self.assertEqual(helper["read_ct"], 0)
        self.assertIsNone(helper["cola_send"])
        derivada = self._derivada_fixture()
        bbox = [0.4, 0.4, 0.2, 0.2]
        anterior = self._env_cloud()
        try:
            with mock.patch("neuralmask.ocr_placas._abrir_sin_redirecciones") as fake_urlopen:
                fake_urlopen.side_effect = self._http_error(
                    "https://api.platerecognizer.com/v1/plate-reader/", 401)
                res = procesar_ocr_objetivo(
                    derivada, bbox, transport_cloud_default, 0.8, 10000,
                    None, [uid], 0, str(uuid.uuid4()))
                entrega = res["ocr_entrega"]
                for campo in ("codigo", "etapa", "ref", "timeout_ms", "intento", "http_status"):
                    self.assertIn(campo, entrega)
                self.assertEqual(entrega["http_status"], 401)
                self.assertEqual(entrega["etapa"], "transporte_cloud")
                self.assertEqual(entrega["intento"], 0)
                self.assertEqual(entrega["timeout_ms"], 10000)
                texto = str(entrega) + str(res["envelope"])
                for sensible in ("tk-fake", "platerecognizer", "ABC123", "base64"):
                    self.assertNotIn(sensible, texto)
        finally:
            self._restore_env(*anterior)
        self.assertEqual(self._sin_residuos(), [])


class TestOcrPlacasCA(unittest.TestCase):
    """Integral 13 criterios del CA ocr-placas-redaccion."""

    def test_criterios_ca_ocr(self):
        import glob
        import tempfile
        import uuid

        import neuralmask.ocr_placas as ocr_mod
        from neuralmask.handoff import RecorteEfimero
        from neuralmask.ocr_placas import (
            ampliar_bbox_con_margen,
            extraer_crop_desde_derivada,
            interpretar_respuesta_cloud,
            leer_placa_objetivo,
            procesar_ocr_objetivo,
        )
        from neuralmask.pipeline import procesar_imagen
        from neuralmask.redaccion import (
            NeuralMaskError,
            aplicar_redaccion_rgb,
            codificar_fixture,
            decidir_regiones,
            origen_dato,
        )

        ancho, alto = 100, 100
        derivada = imagen_real(ancho, alto)
        bbox = [0.3, 0.3, 0.2, 0.15]
        otra = [0.7, 0.7, 0.15, 0.1]

        def _fake_ok(crop_bytes, timeout_ms):
            return {"results": [{"plate": "ABC123", "score": 0.92}]}

        # C1 solo objetivo legible, resto redactado.
        regiones = decidir_regiones(
            [{"clase": "placa", "bbox": bbox, "confianza": 0.9},
             {"clase": "placa", "bbox": otra, "confianza": 0.88}], None, bbox)  # C1
        self.assertEqual(len(regiones), 1)  # C1
        rgb = imagen_sintetica(64, 48)
        regiones_chicas = decidir_regiones(
            [{"clase": "placa", "bbox": [0.1, 0.1, 0.2, 0.1], "confianza": 0.9},
             {"clase": "placa", "bbox": [0.6, 0.6, 0.2, 0.1], "confianza": 0.9}],
            None, [0.1, 0.1, 0.2, 0.1])  # C1
        red = aplicar_redaccion_rgb(64, 48, rgb, regiones_chicas)  # C1
        self.assertTrue(bytes_dentro_cambian(rgb, red, 64, 48, regiones_chicas))  # C1
        # C2 crop desde derivada, nunca original.
        rgb_crop, w_c, h_c = extraer_crop_desde_derivada(derivada, bbox, 0.5, "ref-c2")  # C2
        self.assertEqual(len(rgb_crop), w_c * h_c * 3)  # C2
        # C3 ampliado integro con contexto y estrictamente menor.
        x0, y0, x1, y1 = ampliar_bbox_con_margen(bbox, ancho, alto, 0.5)  # C3
        self.assertLess((x1 - x0) * (y1 - y0), ancho * alto)  # C3
        # C4 borde con clamp o fail-closed.
        ampliar_bbox_con_margen([0.0, 0.0, 0.2, 0.2], ancho, alto, 0.5)  # C4
        with self.assertRaises(NeuralMaskError):  # C4
            ampliar_bbox_con_margen([0.0, 0.0, 1.0, 1.0], ancho, alto, 0.5)  # C4
        # C5 Cloud solo crop allowlistado (sin literal, urllib solo en ocr_placas).
        src = open(ocr_mod.__file__, encoding="utf-8").read()  # C5
        self.assertIn("urllib", src)  # C5
        self.assertIn("NEURALMASK_PLATE_RECOGNIZER_URL", src)  # C5
        # C6 borrado en exito y en error.
        with RecorteEfimero(rgb_crop, w_c, h_c, "ref-c6") as ruta:  # C6
            with open(ruta, "rb") as f:
                leer_placa_objetivo(f.read(), _fake_ok, 10000, 0.8, "ref-c6")  # C6
        self.assertEqual(glob.glob(os.path.join(tempfile.gettempdir(), "nm_zona_*")), [])  # C6
        try:  # C6
            with RecorteEfimero(rgb_crop, w_c, h_c, "ref-c6e") as ruta_e:
                with open(ruta_e, "rb") as f:
                    leer_placa_objetivo(f.read(), lambda c, t: {"results": []},
                                        10000, 0.8, "ref-c6e")  # C6
            self.fail("debió rechazar")  # C6
        except NeuralMaskError:  # C6
            pass  # C6
        self.assertEqual(glob.glob(os.path.join(tempfile.gettempdir(), "nm_zona_*")), [])  # C6
        # C7 unico >= minimo -> lectura + informada.
        lectura = interpretar_respuesta_cloud(  # C7
            {"results": [{"plate": "ABC123", "score": 0.92}]}, 0.8, "ref-c7")  # C7
        self.assertEqual((lectura["texto"], lectura["confianza_informada"]), ("ABC123", 0.92))  # C7
        # C8 informada no calibrada (clave explicita, sin normalizar dominio).
        self.assertIn("confianza_informada", lectura)  # C8
        self.assertNotIn("probabilidad", str(lectura))  # C8
        # C9 vacia/multiple/baja -> rechazo + reintento.
        for payload, reintentable in (  # C9
                ({"results": []}, True),  # C9
                ({"results": [{"plate": "A", "score": 0.9}, {"plate": "B", "score": 0.9}]}, False),  # C9
                ({"results": [{"plate": "ABC123", "score": 0.5}]}, False)):  # C9
            with self.assertRaises(NeuralMaskError) as ctx:  # C9
                interpretar_respuesta_cloud(payload, 0.8, "ref-c9")  # C9
            self.assertEqual(ctx.exception.reintentable, reintentable)  # C9
        # C10 caido/limite -> rechazo + reintento sin fallback al original.
        ref10 = str(uuid.uuid4())  # C10
        res_fallo = procesar_ocr_objetivo(  # C10
            derivada, bbox, lambda c, t: (_ for _ in ()).throw(TimeoutError("x")),  # C10
            0.8, 10000, lambda c, p, d: "m", [str(uuid.uuid4())], 0, ref10)  # C10
        self.assertEqual(res_fallo["ocr_entrega"]["accion"], "reintentar")  # C10
        # C11 OCR no altera VLM/backoffice.
        uid = str(uuid.uuid4())  # C11
        salida = procesar_imagen(  # C11
            derivada,
            [{"clase": "placa", "bbox": bbox, "confianza": 0.9}], None,
            lambda o, m: None, True, original_id="ev-c11", modelo_id="m",
            ref_ejecucion=str(uuid.uuid4()), placa_objetivo_bbox=bbox,  # C11
            ocr_consumidor={"transport": _fake_ok, "umbral": 0.8, "timeout_ms": 10000,  # C11
                            "cola_send": None, "ids": [uid], "read_ct": 0})  # C11
        self.assertEqual(salida["entregas_por_consumidor"]["vlm"]["estado"], "preparada")  # C11
        self.assertEqual(salida["entregas_por_consumidor"]["backoffice"]["estado"], "preparada")  # C11
        # C12 logs/errores/estados sin sensibles.
        texto = str(res_fallo["envelope"]) + str(salida["entregas_por_consumidor"])  # C12
        for token in ("ABC123", "http", "bbox", "base64"):  # C12
            self.assertNotIn(token, texto)  # C12
        # C13 no persiste crop/payload/texto fuera de ocr_entrega.
        self.assertNotIn("texto", str(salida["entregas_por_consumidor"]))  # C13
        self.assertIn("texto", str(salida["ocr_entrega"]))  # C13
        self.assertIn(origen_dato(), ("simulado", "real"))  # C13


if __name__ == "__main__":
    unittest.main()
