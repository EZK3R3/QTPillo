"""Tests de anonimizacion por fotograma de video (T3): EgoBlur por fotograma, fail-closed.

Inyecta detecciones (sin cargar el runtime JIT) y verifica la politica de placas
(rostro siempre oculto; placa objetivo solo con vinculo inequivoco; ambigua ->
todas ocultas), el limite de regiones, el envelope de error y la identidad de
pixeles fuera de las regiones en la transformacion pura.
"""

from __future__ import annotations

import io

import pytest
from PIL import Image

from neuralmask.redaccion import (
    NeuralMaskError,
    aplicar_redaccion_rgb,
    decidir_regiones,
)
from qtpillo_worker.video_clip.anonimizacion import (
    anonimizar_fotograma_clip,
    motivo_no_vinculo,
    regiones_ocultas,
)
from qtpillo_worker.video_clip.errores import ErrorVideoClip


def _jpeg(ancho: int = 64, alto: int = 48) -> bytes:
    img = Image.new("RGB", (ancho, alto))
    px = img.load()
    for y in range(alto):
        for x in range(ancho):
            px[x, y] = ((x * 3) % 256, (y * 5) % 256, ((x + y) * 2) % 256)
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


def _detector(detecciones):
    return lambda _jpeg, ref_ejecucion="": list(detecciones)


ROSTRO = {"clase": "rostro", "bbox": [0.1, 0.1, 0.2, 0.2], "confianza": 0.9}
PLACA_OBJETIVO = {"clase": "placa", "bbox": [0.5, 0.5, 0.2, 0.1], "confianza": 0.9, "vehiculo_id": "v1"}
PLACA_OTRA = {"clase": "placa", "bbox": [0.1, 0.6, 0.2, 0.1], "confianza": 0.9, "vehiculo_id": "v2"}


class TestPoliticaPlacas:
    def test_rostro_siempre_oculto(self):
        regiones = regiones_ocultas(_jpeg(), detector=_detector([ROSTRO]))
        assert {"tipo": "rostro", "bbox": [0.1, 0.1, 0.2, 0.2]} in regiones

    def test_placa_sin_vinculo_se_oculta(self):
        regiones = regiones_ocultas(_jpeg(), detector=_detector([PLACA_OBJETIVO]))
        assert len(regiones) == 1
        assert regiones[0]["tipo"] == "placa"

    def test_vinculo_inequivoco_conserva_la_placa_objetivo(self):
        regiones = regiones_ocultas(
            _jpeg(),
            vehiculos=[{"id": "v1", "es_objetivo": True}],
            detector=_detector([ROSTRO, PLACA_OBJETIVO, PLACA_OTRA]),
        )
        # Rostro + la placa ajena; la del objetivo (v1) NO entra en regiones.
        assert regiones == [
            {"tipo": "rostro", "bbox": [0.1, 0.1, 0.2, 0.2]},
            {"tipo": "placa", "bbox": [0.1, 0.6, 0.2, 0.1]},
        ]

    @pytest.mark.parametrize("vehiculos", [
        [{"id": "v1", "es_objetivo": True}, {"id": "v2", "es_objetivo": True}],  # dos objetivos
        [{"id": "", "es_objetivo": True}],  # id vacio
        [{"id": None, "es_objetivo": True}],  # id nulo
    ])
    def test_placa_ambigua_oculta_todas(self, vehiculos):
        regiones = regiones_ocultas(
            _jpeg(),
            vehiculos=vehiculos,
            detector=_detector([PLACA_OBJETIVO, PLACA_OTRA]),
        )
        assert {r["tipo"] for r in regiones} == {"placa"}
        assert len(regiones) == 2


class TestLimiteRegiones:
    def test_mas_de_64_regiones_es_salida_invalida(self):
        detecciones = [
            {"clase": "rostro", "bbox": [0.01, 0.01, 0.05, 0.05], "confianza": 0.9}
            for _ in range(65)
        ]
        with pytest.raises(ErrorVideoClip) as exc:
            anonimizar_fotograma_clip(_jpeg(), detector=_detector(detecciones))
        assert exc.value.codigo == "salida_invalida"
        assert exc.value.reintentable is False


class TestEnvelopeErrores:
    def test_detector_timeout_es_egoblur_fallo_reintentable(self):
        def detector(_jpeg, ref_ejecucion=""):
            raise NeuralMaskError("TIMEOUT", True, "ref-det")

        with pytest.raises(ErrorVideoClip) as exc:
            anonimizar_fotograma_clip(_jpeg(), detector=detector)
        assert exc.value.codigo == "egoblur_fallo"
        assert exc.value.reintentable is True

    def test_jpeg_vacio_es_salida_invalida_sin_fila(self):
        with pytest.raises(ErrorVideoClip) as exc:
            anonimizar_fotograma_clip(b"", detector=_detector([ROSTRO]))
        assert exc.value.codigo == "salida_invalida"


class TestSalidaProtegida:
    def test_devuelve_jpeg_y_miniatura_validos(self):
        salida = anonimizar_fotograma_clip(
            _jpeg(), vehiculos=[{"id": "v1", "es_objetivo": True}],
            detector=_detector([ROSTRO, PLACA_OBJETIVO]),
        )
        assert salida["anonimizada_jpg"].startswith(b"\xff\xd8")
        assert salida["miniatura_webp"][:4] == b"RIFF"
        assert salida["meta"]["ancho_px"] == 64 and salida["meta"]["alto_px"] == 48
        assert len(salida["regiones"]) == 1  # solo el rostro (placa objetivo conservada)

    def test_meta_sin_pii(self):
        salida = anonimizar_fotograma_clip(_jpeg(), detector=_detector([ROSTRO, PLACA_OTRA]))
        serializado = repr(salida["meta"]).lower()
        assert "placa" not in serializado
        assert "http" not in serializado
        # Las regiones solo portan tipo+bbox, nunca texto de placa.
        for region in salida["regiones"]:
            assert set(region) == {"tipo", "bbox"}


class TestMotivoNoVinculo:
    """T3/D4: motivo cerrado de no-vinculacion (sin PII), sin fallar el clip."""

    def test_vinculo_inequivoco_no_registra_motivo(self):
        assert motivo_no_vinculo(
            [{"id": "v1", "es_objetivo": True}], [PLACA_OBJETIVO, PLACA_OTRA]
        ) is None

    @pytest.mark.parametrize("vehiculos,motivo", [
        ([], "sin_objetivo"),
        ([{"id": "v1", "es_objetivo": True}, {"id": "v2", "es_objetivo": True}], "multiples_objetivos"),
        ([{"id": "", "es_objetivo": True}], "id_vacio"),
        ([{"id": None, "es_objetivo": True}], "id_vacio"),
    ])
    def test_ambiguedad_registra_motivo(self, vehiculos, motivo):
        assert motivo_no_vinculo(vehiculos, [PLACA_OBJETIVO, PLACA_OTRA]) == motivo

    def test_objetivo_sin_vinculo_de_deteccion(self):
        # Un unico objetivo valido, placas detectadas, ninguna vinculada a su id.
        assert motivo_no_vinculo(
            [{"id": "v9", "es_objetivo": True}], [PLACA_OBJETIVO, PLACA_OTRA]
        ) == "sin_vinculo_deteccion"

    def test_sin_placas_no_registra_motivo(self):
        assert motivo_no_vinculo([{"id": "v1", "es_objetivo": True}], [ROSTRO]) is None

    def test_resultado_de_anonimizar_incluye_motivo(self):
        salida = anonimizar_fotograma_clip(
            _jpeg(), vehiculos=[], detector=_detector([ROSTRO, PLACA_OTRA])
        )
        assert salida["motivo_no_vinculo"] == "sin_objetivo"
        # Ambiguedad nunca deja una placa sin difuminar.
        assert {r["tipo"] for r in salida["regiones"]} == {"rostro", "placa"}


class TestTransformacionPixeles:
    def test_pixeles_fuera_de_regiones_identicos_dentro_difieren(self):
        ancho, alto = 64, 48
        img = Image.new("RGB", (ancho, alto))
        px = img.load()
        for y in range(alto):
            for x in range(ancho):
                px[x, y] = ((x * 3) % 256, (y * 5) % 256, ((x + y) * 2) % 256)
        rgb = img.tobytes()
        regiones = decidir_regiones([ROSTRO], None, None)
        fuera_de_region = [
            (x, y)
            for y in range(alto)
            for x in range(ancho)
            if not (int(0.1 * ancho) <= x < int(0.3 * ancho) and int(0.1 * alto) <= y < int(0.3 * alto))
        ]
        salida = aplicar_redaccion_rgb(ancho, alto, rgb, regiones)
        assert len(salida) == len(rgb)
        for x, y in fuera_de_region:
            o = (y * ancho + x) * 3
            assert salida[o:o + 3] == rgb[o:o + 3]
        dentro_difieren = 0
        for y in range(int(0.1 * alto), int(0.3 * alto)):
            for x in range(int(0.1 * ancho), int(0.3 * ancho)):
                o = (y * ancho + x) * 3
                if salida[o:o + 3] != rgb[o:o + 3]:
                    dentro_difieren += 1
        assert dentro_difieren > 0
