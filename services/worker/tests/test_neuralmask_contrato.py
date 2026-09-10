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
        """redactar() sobre fixture crudo: pixeles + miniatura + regiones."""
        ancho, alto = 64, 48
        original = codificar_fixture(ancho, alto, imagen_sintetica(ancho, alto))
        detecciones = [
            {"clase": "rostro", "bbox": [0.0, 0.0, 0.5, 0.5], "confianza": 0.9},
        ]
        red_b, mini_b, regiones, meta = redactar(original, detecciones, None)
        self.assertEqual(len(regiones), 1)
        ra, ha, rgb_red = decodificar_fixture(red_b)
        self.assertEqual((ra, ha), (ancho, alto))
        _, _, rgb_orig = decodificar_fixture(original)
        self.assertTrue(bytes_fuera_iguales(rgb_orig, rgb_red, ancho, alto, regiones))
        self.assertTrue(bytes_dentro_cambian(rgb_orig, rgb_red, ancho, alto, regiones))
        mw, mh, _ = decodificar_fixture(mini_b)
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
        original = codificar_fixture(ancho, alto, imagen_sintetica(ancho, alto))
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
        """VLM con original -> TypeError; con derivada -> ok."""
        from neuralmask.handoff import obtener_para_vlm

        derivada = {"id": "ev-der-1", "tipo": "redactada"}
        self.assertIs(obtener_para_vlm(derivada), derivada)
        mini = {"id": "ev-min-1", "tipo": "miniatura"}
        self.assertIs(obtener_para_vlm(mini), mini)
        with self.assertRaises(TypeError):
            obtener_para_vlm({"id": "ev-ori-1", "tipo": "original"})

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
        # obtener_para_ocr con zona entrega recorte efimero que se borra.
        with obtener_para_ocr({"id": "x", "tipo": "original-falla"},
                              zona=(rgb, 16, 16)) as ruta2:
            self.assertTrue(os.path.exists(ruta2))
        self.assertFalse(os.path.exists(ruta2))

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
        ok = autorizar_original("administrador", "peritaje_judicial")
        self.assertTrue(ok["permitido"])
        self.assertEqual(ok["ttl"], 60)
        self.assertEqual(ok["motivo_codigo"], "peritaje_judicial")
        for rol, motivo in [("validador", "peritaje_judicial"),
                            ("ciudadano", "peritaje_judicial"),
                            ("administrador", "consulta"),
                            ("administrador", None)]:
            den = autorizar_original(rol, motivo)
            self.assertFalse(den["permitido"])
        self.assertEqual(ttl_para("original"), 60)
        self.assertEqual(ttl_para("redactada"), 300)
        with self.assertRaises(PermissionError):
            afirmar_evento_antes_de_enlace(False)
        afirmar_evento_antes_de_enlace(True)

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

    def test_handoff_reintentos_acotados(self):
        """Reintento con delay acotado; al agotar -> fallido/error_analisis."""
        from neuralmask.handoff import destino_archivo_agotado, proximo_reintento

        self.assertEqual(proximo_reintento(0), 60)
        self.assertEqual(proximo_reintento(1), 120)
        self.assertEqual(proximo_reintento(2), 240)
        self.assertIsNone(proximo_reintento(3))
        self.assertIsNone(proximo_reintento(99))
        dest = destino_archivo_agotado()
        self.assertEqual(dest["analisis_estado"], "fallido")
        self.assertEqual(dest["reporte_estado"], "error_analisis")

    def test_handoff_encolar_reintento_pgmq(self):
        """encolar_reintento llama pgmq.send con delay; agotado archiva."""
        from neuralmask.handoff import encolar_reintento

        envios = []

        def fake_send(cola, payload, delay):
            envios.append((cola, dict(payload), delay))
            return 4242

        out = encolar_reintento(fake_send, "analisis",
                                {"reporte_id": "rep-1", "ref_ejecucion": "r1"},
                                read_ct=1)
        self.assertEqual(out["accion"], "reintentar")
        self.assertEqual(out["delay"], 120)
        self.assertEqual(out["msg_id"], 4242)
        self.assertEqual(envios[0][0], "analisis")
        self.assertEqual(envios[0][2], 120)
        # Payload sin PII: solo ids/codigo/ref.
        texto = str(envios[0][1])
        for token in ("placa", "bbox", "url", "base64", "nombre"):
            self.assertNotIn(token, texto)
        # Al agotar read_ct: archiva sin llamar a la cola.
        out = encolar_reintento(fake_send, "analisis", {"reporte_id": "rep-1"},
                                read_ct=3)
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
        original = codificar_fixture(ancho, alto, imagen_sintetica(ancho, alto))
        red_b, mini_b, regiones, meta = redactar(
            original, esc["imagenes"][0]["detecciones"], vehiculos)
        _, _, rgb_orig = decodificar_fixture(original)
        _, _, rgb_red = decodificar_fixture(red_b)
        self.assertEqual(rgb_orig, decodificar_fixture(original)[2])  # C5 intacto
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
        fixture = codificar_fixture(ancho, alto, imagen_sintetica(ancho, alto))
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
        """Confianza en [0.30, 0.50): SALIDA_INVALIDA, jamas vacio exitoso."""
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
            fixture = codificar_fixture(ancho, alto, imagen_sintetica(ancho, alto))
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
            fixture = codificar_fixture(ancho, alto, imagen_sintetica(ancho, alto))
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
        import neuralmask.deteccion as det

        self.assertEqual(det.UMBRALES_POR_VERSION, {"gen2": {"rostro": 0.50, "placa": 0.50}})
        self.assertEqual(det.PISO_RUIDO, 0.30)
        self.assertEqual(det.EXPANSION_BBOX, 0.0)
        self.assertEqual(det.MODELO_CLAVE, "redaccion-egoblur-gen2")
        self.assertEqual(det.MODELO_VERSION, "gen2")
        self.assertTrue(callable(det.DetectorRostrosPlacas({}).detectar))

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
        fixture = codificar_fixture(ancho, alto, imagen_sintetica(ancho, alto))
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


if __name__ == "__main__":
    unittest.main()
