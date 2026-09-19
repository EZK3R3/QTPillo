"""Tests de generación controlada de fixtures de splicing/copy-move (CA9, Task 4)."""

from __future__ import annotations

import hashlib
import io
import random

import pytest

from qtpillo_worker.splicing_fixtures import (
    ObjetivoAutentico,
    generar_copy_move,
    generar_manifiesto,
    generar_splicing,
    rectangulo_valido,
    semilla_derivada,
    zona_normalizada,
)

PIL = pytest.importorskip("PIL")
from PIL import Image  # noqa: E402


def _jpeg(color, size=(128, 128)) -> bytes:
    imagen = Image.new("RGB", size, color)
    buffer = io.BytesIO()
    imagen.save(buffer, format="JPEG", quality=95)
    return buffer.getvalue()


def _objetivo(color, nombre) -> ObjetivoAutentico:
    contenido = _jpeg(color)
    return ObjetivoAutentico(
        nombre=nombre, sha256=hashlib.sha256(contenido).hexdigest(), contenido=contenido
    )


class TestRectangulo:
    def test_dentro_de_limites(self):
        rng = random.Random(1)
        rect = rectangulo_valido(128, 128, rng)
        assert rect is not None
        x, y, w, h = rect
        assert w >= 32 and h >= 32
        assert x + w <= 128 and y + h <= 128
        assert w <= 64 and h <= 64

    def test_imagen_muy_pequena_rechazada(self):
        assert rectangulo_valido(40, 40, random.Random(1)) is None


class TestDeterminismo:
    def test_copy_move_repetible(self):
        objetivo = _objetivo((10, 20, 30), "a.jpg")
        primera = generar_copy_move(objetivo, semilla=42)
        segunda = generar_copy_move(objetivo, semilla=42)
        assert primera is not None and segunda is not None
        assert primera.sha256 == segunda.sha256
        assert primera.zona == segunda.zona

    def test_semilla_distinta_cambia(self):
        objetivo = _objetivo((10, 20, 30), "a.jpg")
        a = generar_copy_move(objetivo, semilla=42)
        b = generar_copy_move(objetivo, semilla=43)
        assert a is not None and b is not None
        assert a.sha256 != b.sha256 or a.zona != b.zona

    def test_semilla_derivada_es_estable(self):
        assert semilla_derivada(1, "a" * 64, "b" * 64, "splicing") == semilla_derivada(
            1, "a" * 64, "b" * 64, "splicing"
        )


class TestSplicing:
    def test_splicing_usa_otra_imagen(self):
        objetivo = _objetivo((10, 20, 30), "a.jpg")
        fuente = _objetivo((200, 100, 50), "b.jpg")
        item = generar_splicing(objetivo, fuente, semilla=7)
        assert item is not None
        assert item.tipo == "splicing"
        assert item.sha256_fuente == fuente.sha256

    def test_variantes_cerradas(self):
        objetivo = _objetivo((10, 20, 30), "a.jpg")
        for variante in (
            "sin_variante", "recompresion_jpeg_q85", "redimensionado_075", "recorte_centrado_090",
        ):
            item = generar_copy_move(objetivo, semilla=5, variante=variante)
            assert item is not None
            assert item.variante == variante
            for valor in item.zona.values():
                assert 0 <= valor <= 1


class TestManifiesto:
    def test_manifiesto_sin_rutas_y_con_etiquetas(self):
        objetivo = _objetivo((10, 20, 30), "a.jpg")
        fuente = _objetivo((200, 100, 50), "b.jpg")
        generadas, manifiesto = generar_manifiesto(
            [objetivo], [fuente], semilla=1, version="ds-2026-09-v1",
            variantes=("sin_variante",),
        )
        assert generadas
        assert manifiesto["origen_dato"] == "simulado"
        for muestra in manifiesto["muestras"]:
            assert muestra["categoria"] == "editada"
            assert muestra["etiqueta_fraude"] is True
            etiquetas = muestra["etiquetas_splicing"]
            assert etiquetas["metodo"] == "splicing-controlado.v1"
            assert etiquetas["tipo"] in ("splicing", "copy_move")
            assert etiquetas["origen_dato"] == "simulado"
            assert "/" not in muestra["nombre_archivo"]

    def test_geometria_normalizada(self):
        zona = zona_normalizada(10, 20, 30, 40, 100, 200)
        assert zona == {"x": 0.1, "y": 0.1, "ancho": 0.3, "alto": 0.2}
