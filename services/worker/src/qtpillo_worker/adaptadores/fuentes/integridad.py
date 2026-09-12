"""Inspector local de originales; no conoce Storage, red ni proveedores."""

from __future__ import annotations

import struct
import zlib
from typing import Any, Iterable

from qtpillo_pixelguard.contratos import HechosInspeccion


class AccesoTransitorio(Exception):
    """El lector no pudo entregar el original, pero puede reintentarse."""

    codigo = "error_ejecucion"


class OriginalInvalido(Exception):
    """El original no puede producir una corrida completa."""

    codigo = "senal_bloqueante_no_calculable"


def _jpeg_dimensiones(datos: bytes) -> tuple[int, int] | None:
    """Extrae dimensiones y comprueba la estructura mínima de un JPEG.

    No decodifica la imagen: recorre segmentos hasta cada SOS y el payload de
    cada scan, respetando byte stuffing y restart markers. Esto evita aceptar
    un SOI/SOF truncado como si fuera una imagen completa.
    """
    if not datos.startswith(b"\xff\xd8"):
        return None
    sof_markers = (
        set(range(0xC0, 0xC4)) | set(range(0xC5, 0xC8)) |
        set(range(0xC9, 0xCC)) | set(range(0xCD, 0xD0))
    )
    posicion = 2
    dimensiones: tuple[int, int] | None = None
    scans = 0

    def siguiente_marcador(indice: int) -> tuple[int, int] | None:
        if indice >= len(datos) or datos[indice] != 0xFF:
            return None
        while indice < len(datos) and datos[indice] == 0xFF:
            indice += 1
        if indice >= len(datos) or datos[indice] == 0:
            return None
        return indice, datos[indice]

    while posicion < len(datos):
        encontrado = siguiente_marcador(posicion)
        if encontrado is None:
            return None
        marcador_pos, marcador = encontrado
        posicion = marcador_pos + 1
        if marcador == 0xD9:
            return dimensiones if dimensiones is not None and scans else None
        if marcador in (0xD8,) or 0xD0 <= marcador <= 0xD7:
            return None
        if posicion + 2 > len(datos):
            return None
        longitud = struct.unpack(">H", datos[posicion:posicion + 2])[0]
        if longitud < 2 or posicion + longitud > len(datos):
            return None
        fin_segmento = posicion + longitud
        if marcador in sof_markers:
            if dimensiones is not None or longitud < 7:
                return None
            alto, ancho = struct.unpack(">HH", datos[posicion + 3:posicion + 7])
            if not ancho or not alto:
                return None
            dimensiones = (ancho, alto)
        if marcador != 0xDA:
            posicion = fin_segmento
            continue

        # SOS must follow a frame header and contain at least one component.
        if dimensiones is None or longitud < 8:
            return None
        componentes = datos[posicion + 2]
        if componentes < 1 or longitud != 6 + 2 * componentes:
            return None
        posicion = fin_segmento
        payload = 0
        while posicion < len(datos):
            if datos[posicion] != 0xFF:
                payload += 1
                posicion += 1
                continue
            if posicion + 1 >= len(datos):
                return None
            siguiente = datos[posicion + 1]
            if siguiente == 0x00:  # stuffed data byte
                payload += 1
                posicion += 2
                continue
            if 0xD0 <= siguiente <= 0xD7:  # restart marker inside scan
                posicion += 2
                continue
            if siguiente == 0xFF:  # fill bytes before a marker
                posicion += 1
                continue
            break
        if payload == 0:
            return None
        scans += 1
        # Leave the terminating marker for the outer segment loop. It may be
        # another SOS (progressive/multi-scan), a table segment, or EOI.
        if posicion >= len(datos):
            return None


def _png_dimensiones(datos: bytes) -> tuple[int, int] | None:
    firma = b"\x89PNG\r\n\x1a\n"
    if not datos.startswith(firma):
        return None
    posicion = len(firma)
    ihdr = None
    vio_iend = False
    while posicion < len(datos):
        if posicion + 12 > len(datos):
            return None
        longitud = struct.unpack(">I", datos[posicion:posicion + 4])[0]
        inicio = posicion + 4
        fin = inicio + 4 + longitud + 4
        if fin > len(datos):
            return None
        tipo = datos[inicio:inicio + 4]
        contenido = datos[inicio + 4:inicio + 4 + longitud]
        crc = struct.unpack(">I", datos[inicio + 4 + longitud:fin])[0]
        if (zlib.crc32(tipo + contenido) & 0xffffffff) != crc:
            return None
        if tipo == b"IHDR":
            if ihdr is not None or longitud != 13:
                return None
            ancho, alto = struct.unpack(">II", contenido[:8])
            if ancho < 1 or alto < 1:
                return None
            ihdr = (ancho, alto)
        elif tipo == b"IEND":
            if longitud != 0 or ihdr is None:
                return None
            vio_iend = True
            posicion = fin
            break
        posicion = fin
    return ihdr if vio_iend and posicion == len(datos) else None


def _detectar(datos: bytes) -> tuple[str, str, int, int] | None:
    png = _png_dimensiones(datos)
    if png:
        ancho, alto = png
        return "png", "image/png", ancho, alto
    dimensiones = _jpeg_dimensiones(datos)
    if dimensiones:
        ancho, alto = dimensiones
        return "jpeg", "image/jpeg", ancho, alto
    if len(datos) >= 12 and datos[:4] == b"RIFF" and datos[8:12] == b"WEBP":
        dimensiones = _webp_dimensiones(datos)
        if dimensiones:
            ancho, alto = dimensiones
            return "webp", "image/webp", ancho, alto
    return None


def _webp_dimensiones(datos: bytes) -> tuple[int, int] | None:
    """Valida la estructura RIFF/WebP y exige un bitstream de imagen.

    Un chunk VP8X solo describe capacidades y dimensiones; no contiene píxeles.
    Por eso se recorre todo RIFF, incluyendo tamaños y padding, y se exige VP8,
    VP8L o un ANMF que contenga uno de esos bitstreams.
    """
    if len(datos) < 12 or datos[:4] != b"RIFF" or datos[8:12] != b"WEBP":
        return None
    if int.from_bytes(datos[4:8], "little") + 8 != len(datos):
        return None

    def chunks(desde: int, hasta: int) -> list[tuple[bytes, bytes]] | None:
        encontrados: list[tuple[bytes, bytes]] = []
        posicion = desde
        while posicion < hasta:
            if posicion + 8 > hasta:
                return None
            tipo = datos[posicion:posicion + 4]
            tamano = int.from_bytes(datos[posicion + 4:posicion + 8], "little")
            inicio = posicion + 8
            fin = inicio + tamano
            fin_alineado = fin + (tamano & 1)
            if fin > hasta or fin_alineado > hasta:
                return None
            if tamano & 1 and datos[fin] != 0:
                return None
            encontrados.append((tipo, datos[inicio:fin]))
            posicion = fin_alineado
        return encontrados if posicion == hasta else None

    encontrados = chunks(12, len(datos))
    if encontrados is None:
        return None

    dimensiones: tuple[int, int] | None = None
    bitstreams: list[tuple[int, int]] = []
    frames_con_bitstream = 0

    def bitstream(payload: bytes) -> tuple[int, int] | None:
        if payload.startswith(b"VP8 "):
            cuerpo = payload[4:]
            if len(cuerpo) <= 10 or cuerpo[3:6] != b"\x9d\x01\x2a":
                return None
            ancho, alto = struct.unpack_from("<HH", cuerpo, 6)
            return ancho & 0x3fff, alto & 0x3fff
        if payload.startswith(b"VP8L"):
            cuerpo = payload[4:]
            if len(cuerpo) <= 5 or cuerpo[0] != 0x2f:
                return None
            ancho = 1 + ((cuerpo[1] | (cuerpo[2] << 8)) & 0x3fff)
            alto = 1 + (((cuerpo[2] >> 6) | (cuerpo[3] << 2) |
                         (cuerpo[4] << 10)) & 0x3fff)
            return ancho, alto
        return None

    for tipo, payload in encontrados:
        if tipo == b"VP8X":
            if len(payload) != 10:
                return None
            dimensiones = (
                1 + int.from_bytes(payload[4:7], "little"),
                1 + int.from_bytes(payload[7:10], "little"),
            )
        elif tipo in (b"VP8 ", b"VP8L"):
            medidas = bitstream(tipo + payload)
            if medidas is None or not all(medidas):
                return None
            bitstreams.append(medidas)
        elif tipo == b"ANMF":
            if len(payload) < 16:
                return None
            # ANMF subchunks are local to this payload, not to the RIFF buffer.
            posicion = 16
            encontrados_frame: list[tuple[bytes, bytes]] = []
            while posicion < len(payload):
                if posicion + 8 > len(payload):
                    return None
                subtipo = payload[posicion:posicion + 4]
                tamano = int.from_bytes(payload[posicion + 4:posicion + 8], "little")
                inicio = posicion + 8
                fin = inicio + tamano
                fin_alineado = fin + (tamano & 1)
                if fin > len(payload) or fin_alineado > len(payload):
                    return None
                if tamano & 1 and payload[fin] != 0:
                    return None
                encontrados_frame.append((subtipo, payload[inicio:fin]))
                posicion = fin_alineado
            if posicion != len(payload):
                return None
            frame_bitstreams = [bitstream(subtipo + cuerpo)
                                for subtipo, cuerpo in encontrados_frame
                                if subtipo in (b"VP8 ", b"VP8L")]
            if not frame_bitstreams or any(m is None or not all(m) for m in frame_bitstreams):
                return None
            frames_con_bitstream += 1
            if dimensiones is None:
                bitstreams.extend(m for m in frame_bitstreams if m is not None)

    # VP8X metadata without image data is deliberately not a readable image.
    if not bitstreams and not frames_con_bitstream:
        return None
    if dimensiones is None:
        dimensiones = bitstreams[0] if bitstreams else None
    if dimensiones is None or not all(dimensiones):
        return None
    return dimensiones


def inspeccionar_original(
    original: bytes | bytearray | None,
    *,
    metadatos: dict[str, Any] | None = None,
    origen_dato: str = "simulado",
) -> HechosInspeccion:
    """Inspecciona formato, tamaño y dimensiones sin decodificar contenido semántico."""
    if origen_dato not in ("real", "simulado"):
        raise ValueError("origen_dato: real|simulado")
    if original is None:
        return HechosInspeccion(estado="ausente", legible=False, origen_dato=origen_dato,
                                metadatos=dict(metadatos or {}), motivo="original ausente")
    if not isinstance(original, (bytes, bytearray)):
        raise TypeError("original debe ser bytes en memoria")
    datos = bytes(original)
    detectado = _detectar(datos)
    if not detectado:
        return HechosInspeccion(estado="ilegible", legible=False, origen_dato=origen_dato,
                                tamano_bytes=len(datos), metadatos=dict(metadatos or {}),
                                motivo="formato no reconocido")
    formato, mime, ancho, alto = detectado
    declarados = dict(metadatos or {})
    inconsistencias = []
    if declarados.get("mime") is not None and declarados["mime"] != mime:
        inconsistencias.append("mime")
    if declarados.get("formato") is not None and declarados["formato"] != formato:
        inconsistencias.append("formato")
    if declarados.get("ancho_px") is not None and declarados["ancho_px"] != ancho:
        inconsistencias.append("ancho")
    if declarados.get("alto_px") is not None and declarados["alto_px"] != alto:
        inconsistencias.append("alto")
    declarados["coherentes"] = not inconsistencias
    return HechosInspeccion(
        # El original sigue siendo legible: la inconsistencia solo afecta la
        # señal de metadatos, no convierte toda la corrida en inválida.
        estado="valida", formato=formato, mime=mime,
        tamano_bytes=len(datos), ancho_px=ancho, alto_px=alto, legible=True,
        origen_dato=origen_dato, metadatos=declarados,
        motivo="metadatos inconsistentes" if inconsistencias else None,
    )


def inspeccionar_evidencias(
    originales: Iterable[bytes | bytearray | None],
    metadatos: Iterable[dict[str, Any] | None] | None = None,
    *, origen_dato: str = "simulado", origenes_dato: Iterable[str] | None = None,
) -> list[HechosInspeccion]:
    originales = list(originales)
    if not 1 <= len(originales) <= 3:
        raise OriginalInvalido("evidencias: 1..3")
    datos = list(metadatos or [])
    fuentes = list(origenes_dato) if origenes_dato is not None else [origen_dato] * len(originales)
    if len(fuentes) != len(originales) or any(f not in ("real", "simulado") for f in fuentes):
        raise ValueError("origenes_dato debe contener un origen por evidencia")
    return [inspeccionar_original(original, metadatos=datos[i] if i < len(datos) else None,
                                   origen_dato=fuentes[i])
            for i, original in enumerate(originales)]


__all__ = ["AccesoTransitorio", "OriginalInvalido", "inspeccionar_original", "inspeccionar_evidencias"]
