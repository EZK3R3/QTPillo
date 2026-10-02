"""Cálculo pHash local del Worker.

La implementación es deliberadamente pequeña y determinista: Pillow solo
decodifica/orienta/redimensiona; la DCT-II y la codificación de bits usan
stdlib para que PixelGuard no adquiera dependencias de imagen o NumPy.
"""

from __future__ import annotations

import math

from PIL import Image, ImageOps

from neuralmask.imagen_segura import abrir_imagen


class PhashError(ValueError):
    """Los bytes no permiten calcular un pHash reproducible."""


def _dct8(pix: object) -> list[float]:
    valores = [[float(pix[x, y]) for x in range(32)] for y in range(32)]  # type: ignore[index]
    resultado: list[float] = []
    for u in range(8):
        for v in range(8):
            suma = 0.0
            for x in range(32):
                for y in range(32):
                    suma += (
                        valores[y][x]
                        * math.cos(math.pi * (2 * y + 1) * u / 64.0)
                        * math.cos(math.pi * (2 * x + 1) * v / 64.0)
                    )
            escala_u = math.sqrt(1.0 / 32.0) if u == 0 else math.sqrt(2.0 / 32.0)
            escala_v = math.sqrt(1.0 / 32.0) if v == 0 else math.sqrt(2.0 / 32.0)
            resultado.append(escala_u * escala_v * suma)
    return resultado


def computar_phash(contenido: bytes | bytearray) -> int:
    """Calcula el entero pHash de 64 bits definido por CA4."""
    if not isinstance(contenido, (bytes, bytearray)) or not contenido:
        raise PhashError("bytes de imagen vacíos")
    try:
        # Solo JPEG/PNG/WebP y dentro del techo de píxeles del worker.
        with abrir_imagen(contenido) as imagen:
            orientada = ImageOps.exif_transpose(imagen)
            gris = orientada.convert("L").resize((32, 32), Image.Resampling.LANCZOS)
            coeficientes = _dct8(gris.load())
    except Exception as exc:  # Pillow exposes several decoder-specific errors.
        raise PhashError("imagen no decodificable") from exc
    mediana = (sorted(coeficientes)[31] + sorted(coeficientes)[32]) / 2.0
    valor = 0
    for coeficiente in coeficientes:
        valor = (valor << 1) | int(coeficiente > mediana)
    return valor


def phash_a_hex(valor: int) -> str:
    if isinstance(valor, bool) or not isinstance(valor, int) or not 0 <= valor < (1 << 64):
        raise ValueError("pHash debe ser un entero de 64 bits")
    return f"{valor:016x}"


def phash_desde_hex(valor: str) -> int:
    if not isinstance(valor, str) or len(valor) != 16:
        raise ValueError("pHash hexadecimal debe tener 16 caracteres")
    try:
        resultado = int(valor, 16)
    except ValueError as exc:
        raise ValueError("pHash hexadecimal inválido") from exc
    if not 0 <= resultado < (1 << 64):
        raise ValueError("pHash fuera de rango")
    return resultado


def distancia_hamming(a: int, b: int) -> int:
    # Reuse the same strict domain checks as the serialization helpers.
    phash_a_hex(a)
    phash_a_hex(b)
    return (a ^ b).bit_count()


__all__ = ["PhashError", "computar_phash", "phash_a_hex", "phash_desde_hex", "distancia_hamming"]
