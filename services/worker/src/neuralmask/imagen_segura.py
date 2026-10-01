"""Decodificación segura de imágenes del ciudadano para todo el proceso del worker.

Una sola puerta para abrir bytes de imagen con Pillow:

- ``FORMATOS_ADMITIDOS``: JPEG, PNG y WebP, los mismos que acepta la ingesta y que
  el inspector de integridad reconoce por magic bytes. Pillow solo prueba esos
  decodificadores; un PSD, J2K, TIFF, ICO u otro formato declarado como
  ``image/jpeg`` se rechaza en la identificación, antes de decodificar un píxel.
- ``LIMITE_PIXELES``: 4096 × 4096, el mismo techo que la base exige a
  ``evidencias.ancho_px``/``alto_px`` y a las derivadas. Se fija una vez en
  ``Image.MAX_IMAGE_PIXELS`` al importar este módulo y ``DecompressionBombWarning``
  pasa a error; además ``abrir_imagen`` comprueba el tamaño de forma explícita,
  así que el rechazo no depende del filtro de warnings vigente (pytest, p. ej.,
  restaura los filtros entre pruebas).
- ``LIMITE_PIXELES_OPENCV``: el mismo valor, exportado como
  ``CV_IO_MAX_IMAGE_PIXELS`` para los runtimes que decodifican con OpenCV.

Vive en ``neuralmask`` porque es el paquete base del worker sin dependencias del
orquestador: ``qtpillo_worker`` y la redacción lo comparten.
"""

from __future__ import annotations

import io
import warnings
from typing import Any, Iterable

#: Formatos que el pipeline acepta (nombres de plugin de Pillow).
FORMATOS_ADMITIDOS: tuple[str, ...] = ("JPEG", "PNG", "WEBP")
#: Techo de píxeles por imagen: el lado máximo de 4096 px de la base, al cuadrado.
LADO_MAXIMO_PX = 4096
LIMITE_PIXELES = LADO_MAXIMO_PX * LADO_MAXIMO_PX
#: Variable de entorno que OpenCV lee para su propio techo de decodificación.
VARIABLE_LIMITE_OPENCV = "CV_IO_MAX_IMAGE_PIXELS"
LIMITE_PIXELES_OPENCV = LIMITE_PIXELES

_MIME_A_FORMATO = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}


class ImagenRechazada(ValueError):
    """Los bytes no son una imagen admitida o superan el techo de píxeles.

    El mensaje es un código fijo: nunca cita bytes, rutas ni metadatos.
    """

    def __init__(self, codigo: str) -> None:
        super().__init__(codigo)
        self.codigo = codigo


def _configurar_pillow() -> Any:
    try:
        from PIL import Image  # type: ignore[import-not-found]
    except Exception:  # noqa: BLE001 - sin Pillow cada consumidor falla cerrado
        return None
    Image.MAX_IMAGE_PIXELS = LIMITE_PIXELES
    warnings.simplefilter("error", Image.DecompressionBombWarning)
    return Image


_IMAGE = _configurar_pillow()


def formatos_para_mime(mime: str | None) -> tuple[str, ...]:
    """Formato único que corresponde a un MIME declarado; todos si no se declara."""
    if mime is None:
        return FORMATOS_ADMITIDOS
    formato = _MIME_A_FORMATO.get(str(mime).lower())
    if formato is None:
        raise ImagenRechazada("imagen_formato_no_admitido")
    return (formato,)


def abrir_imagen(
    datos: bytes | bytearray | memoryview,
    *,
    formatos: Iterable[str] = FORMATOS_ADMITIDOS,
) -> Any:
    """Abre bytes con Pillow restringido a ``formatos`` y al techo de píxeles.

    La apertura es perezosa (solo lee la cabecera); el llamador decide si
    convierte o carga. Cualquier rechazo es ``ImagenRechazada`` con un código fijo.
    """
    image = _IMAGE
    if image is None:
        raise ImagenRechazada("imagen_decodificador_ausente")
    if not datos:
        raise ImagenRechazada("imagen_vacia")
    permitidos = tuple(f for f in formatos if f in FORMATOS_ADMITIDOS)
    if not permitidos:
        raise ImagenRechazada("imagen_formato_no_admitido")
    # Sin `warnings.catch_warnings()`: no es seguro entre hilos. El filtro global se
    # fija al importar y la comprobación explícita de abajo cubre el resto.
    try:
        imagen = image.open(io.BytesIO(bytes(datos)), formats=list(permitidos))
    except image.DecompressionBombError as exc:
        raise ImagenRechazada("imagen_excede_pixeles") from exc
    except image.DecompressionBombWarning as exc:
        raise ImagenRechazada("imagen_excede_pixeles") from exc
    except Exception as exc:  # noqa: BLE001 - UnidentifiedImageError, OSError, SyntaxError
        raise ImagenRechazada("imagen_formato_no_admitido") from exc
    ancho, alto = imagen.size
    if imagen.format not in permitidos or ancho < 1 or alto < 1:
        imagen.close()
        raise ImagenRechazada("imagen_formato_no_admitido")
    if ancho * alto > LIMITE_PIXELES:
        imagen.close()
        raise ImagenRechazada("imagen_excede_pixeles")
    return imagen


def decodificar_rgb(
    datos: bytes | bytearray | memoryview,
    *,
    formatos: Iterable[str] = FORMATOS_ADMITIDOS,
) -> Any:
    """Imagen RGB ya cargada en memoria; cierra el archivo origen."""
    with abrir_imagen(datos, formatos=formatos) as imagen:
        return imagen.convert("RGB")


def mime_por_firma(datos: bytes) -> str | None:
    """MIME real por magic bytes (JPEG, PNG o WebP); ``None`` para cualquier otro."""
    if datos[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if datos[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(datos) >= 12 and datos[:4] == b"RIFF" and datos[8:12] == b"WEBP":
        return "image/webp"
    return None


#: Lista blanca JPEG: solo lo necesario para decodificar (DQT, DHT, DAC, DRI, SOFn y
#: SOS con sus datos). De los APPn se conservan, reconstruidos o tal cual, APP0 JFIF
#: (sin miniatura), APP2 ICC_PROFILE (color) y APP14 Adobe (transformación de color).
_JPEG_SOF = frozenset(set(range(0xC0, 0xC4)) | set(range(0xC5, 0xC8))
                      | set(range(0xC9, 0xCC)) | set(range(0xCD, 0xD0)))
_JPEG_CONSERVAR = frozenset({0xDB, 0xC4, 0xCC, 0xDD, 0xDA}) | _JPEG_SOF
#: Lista blanca PNG: imagen, paleta, transparencia y gestión de color.
_PNG_CONSERVAR = frozenset({b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS",
                            b"gAMA", b"cHRM", b"sRGB", b"iCCP", b"sBIT"})
#: Lista blanca WebP: bitstreams, alfa, color y animación.
_WEBP_CONSERVAR = frozenset({b"VP8 ", b"VP8L", b"VP8X", b"ALPH", b"ICCP", b"ANIM", b"ANMF"})
#: Bits de VP8X que anuncian EXIF (0x08) y XMP (0x04), que ya no viajan.
_VP8X_BITS_METADATOS = 0x08 | 0x04


def _jpeg_app_conservado(marcador: int, cuerpo: bytes) -> bytes | None:
    """APPn que se conserva (segmento completo) o ``None``."""
    if marcador == 0xE0 and cuerpo.startswith(b"JFIF\x00") and len(cuerpo) >= 14:
        # Cabecera JFIF sin la miniatura embebida (ancho y alto de miniatura en 0).
        jfif = cuerpo[:12] + b"\x00\x00"
        return b"\xff\xe0" + (len(jfif) + 2).to_bytes(2, "big") + jfif
    if marcador == 0xE2 and cuerpo.startswith(b"ICC_PROFILE\x00"):
        return b"\xff\xe2" + (len(cuerpo) + 2).to_bytes(2, "big") + cuerpo
    if marcador == 0xEE and cuerpo.startswith(b"Adobe"):
        return b"\xff\xee" + (len(cuerpo) + 2).to_bytes(2, "big") + cuerpo
    return None


def _jpeg_sin_metadatos(datos: bytes) -> bytes:
    """Copia solo los segmentos de la lista blanca (``_JPEG_CONSERVAR`` y APPn de color).

    Los datos de cada scan (entropía, byte stuffing, RSTn) se copian sin tocar:
    los píxeles y las tablas de cuantización son los mismos. EXIF, XMP, IPTC, MPF,
    C2PA/JUMBF (APP11), los APPn de fabricante, COM y todo lo que siga al EOI
    (imágenes secundarias, videos «motion photo») quedan fuera.
    """
    salida = bytearray(b"\xff\xd8")
    pos = 2
    n = len(datos)
    while pos < n:
        if datos[pos] != 0xFF:
            raise ImagenRechazada("imagen_estructura_invalida")
        while pos < n and datos[pos] == 0xFF:
            pos += 1
        if pos >= n:
            raise ImagenRechazada("imagen_estructura_invalida")
        marcador = datos[pos]
        pos += 1
        if marcador == 0xD9:
            salida += b"\xff\xd9"
            return bytes(salida)
        if marcador == 0x01 or 0xD0 <= marcador <= 0xD7:
            salida += bytes((0xFF, marcador))
            continue
        if pos + 2 > n:
            raise ImagenRechazada("imagen_estructura_invalida")
        longitud = int.from_bytes(datos[pos:pos + 2], "big")
        if longitud < 2 or pos + longitud > n:
            raise ImagenRechazada("imagen_estructura_invalida")
        segmento = datos[pos - 2:pos + longitud]
        cuerpo = datos[pos + 2:pos + longitud]
        pos += longitud
        if marcador in _JPEG_CONSERVAR:
            salida += segmento
        elif 0xE0 <= marcador <= 0xEF:
            conservado = _jpeg_app_conservado(marcador, cuerpo)
            if conservado is not None:
                salida += conservado
        if marcador != 0xDA:
            continue
        # Datos del scan hasta el siguiente marcador que no sea relleno ni RSTn.
        inicio = pos
        while pos < n:
            if datos[pos] != 0xFF:
                pos += 1
                continue
            if pos + 1 >= n:
                raise ImagenRechazada("imagen_estructura_invalida")
            siguiente = datos[pos + 1]
            if siguiente == 0x00 or 0xD0 <= siguiente <= 0xD7:
                pos += 2
                continue
            break
        salida += datos[inicio:pos]
    raise ImagenRechazada("imagen_estructura_invalida")


def _png_sin_metadatos(datos: bytes) -> bytes:
    salida = bytearray(datos[:8])
    pos = 8
    n = len(datos)
    while pos + 12 <= n:
        longitud = int.from_bytes(datos[pos:pos + 4], "big")
        fin = pos + 12 + longitud
        if fin > n:
            raise ImagenRechazada("imagen_estructura_invalida")
        tipo = datos[pos + 4:pos + 8]
        if tipo in _PNG_CONSERVAR:
            salida += datos[pos:fin]
        pos = fin
        if tipo == b"IEND":
            return bytes(salida)
    raise ImagenRechazada("imagen_estructura_invalida")


def _webp_sin_metadatos(datos: bytes) -> bytes:
    n = min(len(datos), 8 + int.from_bytes(datos[4:8], "little"))
    cuerpo = bytearray()
    pos = 12
    while pos + 8 <= n:
        tipo = datos[pos:pos + 4]
        longitud = int.from_bytes(datos[pos + 4:pos + 8], "little")
        fin = pos + 8 + longitud + (longitud & 1)
        if pos + 8 + longitud > n:
            raise ImagenRechazada("imagen_estructura_invalida")
        chunk = bytearray(datos[pos:min(fin, n)])
        if tipo == b"VP8X" and longitud >= 1:
            chunk[8] &= ~_VP8X_BITS_METADATOS & 0xFF
        if tipo in _WEBP_CONSERVAR:
            cuerpo += chunk
        pos = fin
    return b"RIFF" + (len(cuerpo) + 4).to_bytes(4, "little") + b"WEBP" + bytes(cuerpo)


def quitar_metadatos(datos: bytes | bytearray | memoryview) -> tuple[bytes, str]:
    """Bytes sin metadatos (EXIF, XMP, IPTC, comentarios, texto) y su MIME real.

    No reencodifica: los datos de imagen se copian byte a byte, así que una señal
    forense que mida la compresión ve la misma imagen. Es una lista blanca: solo
    pasan los segmentos/chunks necesarios para decodificar y gestionar el color
    (``_JPEG_CONSERVAR``, ``_PNG_CONSERVAR``, ``_WEBP_CONSERVAR``); en WebP se apagan
    los bits EXIF/XMP de VP8X. Un formato no admitido o una estructura rota es
    ``ImagenRechazada``: nunca se envían los bytes originales.
    """
    crudo = bytes(datos)
    mime = mime_por_firma(crudo)
    if mime == "image/jpeg":
        return _jpeg_sin_metadatos(crudo), mime
    if mime == "image/png":
        return _png_sin_metadatos(crudo), mime
    if mime == "image/webp":
        return _webp_sin_metadatos(crudo), mime
    raise ImagenRechazada("imagen_formato_no_admitido")


def entorno_opencv() -> dict[str, str]:
    """Variables que acotan la decodificación de OpenCV en un proceso hijo."""
    return {VARIABLE_LIMITE_OPENCV: str(LIMITE_PIXELES_OPENCV)}


__all__ = [
    "FORMATOS_ADMITIDOS",
    "ImagenRechazada",
    "LADO_MAXIMO_PX",
    "LIMITE_PIXELES",
    "LIMITE_PIXELES_OPENCV",
    "VARIABLE_LIMITE_OPENCV",
    "abrir_imagen",
    "decodificar_rgb",
    "entorno_opencv",
    "formatos_para_mime",
    "mime_por_firma",
    "quitar_metadatos",
]
