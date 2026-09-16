"""pHash determinista del Worker."""

import io

import pytest
from PIL import Image

from qtpillo_worker.duplicados import (
    PhashError,
    computar_phash,
    distancia_hamming,
    phash_a_hex,
    phash_desde_hex,
)


def _imagen(color=(0, 0, 0), formato="PNG"):
    salida = io.BytesIO()
    Image.new("RGB", (32, 32), color).save(salida, format=formato)
    return salida.getvalue()


def test_phash_golden_y_roundtrip():
    original = _imagen()
    valor = computar_phash(original)
    assert valor == 0
    assert computar_phash(original) == valor
    assert phash_desde_hex(phash_a_hex(valor)) == valor


def test_phash_hamming_xor_simetrico():
    assert distancia_hamming(0, 0) == 0
    assert distancia_hamming(0, 1) == distancia_hamming(1, 0) == 1


@pytest.mark.parametrize("contenido", [b"", b"truncado", b"not-an-image"])
def test_bytes_invalidos_no_producen_hash(contenido):
    with pytest.raises(PhashError):
        computar_phash(contenido)
