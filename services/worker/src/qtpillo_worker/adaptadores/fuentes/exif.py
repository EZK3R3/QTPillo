"""Adaptador para extraer EXIF saneado usando Pillow.

Este módulo vive en Worker, no en PixelGuard. Usa Pillow para leer EXIF
y aplica la whitelist de 8 campos definida en exif_saneado.v1.json.

El EXIF extraído se pasa al evaluador puro evaluar_exif() de PixelGuard.
"""

from __future__ import annotations

from typing import Any, Optional

from qtpillo_pixelguard.contratos import HechosExif


def extraer_exif_saneado(
    imagen_bytes: bytes,
    *,
    origen_dato: str = "real",
) -> HechosExif:
    """Extrae EXIF saneado de una imagen usando Pillow.
    
    Solo conserva los 8 campos de la whitelist exif_saneado.v1.json.
    No modifica el binario original, no guarda el EXIF crudo.
    
    Args:
        imagen_bytes: Bytes de la imagen (JPEG/PNG/WebP).
        origen_dato: "real" o "simulado".
        
    Returns:
        HechosExif con los 8 campos saneados (o None si no hay EXIF).
        
    Los errores operativos se materializan como ``estado_fuente=fallida``;
    nunca se confunden con ausencia neutral de EXIF.
    """
    try:
        from PIL.ExifTags import TAGS, GPSTAGS
        from neuralmask.imagen_segura import abrir_imagen
    except ImportError:
        # Dependencia ausente: fallo operativo, no EXIF ausente.
        return HechosExif(
            estado_fuente="fallida",
            motivo_fallo="Pillow no disponible",
            make=None,
            model=None,
            datetime_original=None,
            gps_lat=None,
            gps_lon=None,
            gps_alt=None,
            orientation=None,
            software=None,
        )
    
    try:
        # Formatos admitidos y techo de píxeles: un PSD/J2K declarado como JPEG
        # se rechaza en la identificación, sin decodificar (estado_fuente=fallida).
        with abrir_imagen(imagen_bytes) as img:
            exif_data = img._getexif()
        
        if not exif_data:
            return HechosExif(
                estado_fuente="ausente",
                make=None,
                model=None,
                datetime_original=None,
                gps_lat=None,
                gps_lon=None,
                gps_alt=None,
                orientation=None,
                software=None,
            )
        
        # Mapear tag IDs a nombres
        exif_parsed = {}
        for tag_id, value in exif_data.items():
            tag_name = TAGS.get(tag_id, tag_id)
            exif_parsed[tag_name] = value
        
        # Extraer GPS si existe
        gps_lat = None
        gps_lon = None
        gps_alt = None
        
        gps_info = exif_parsed.get("GPSInfo")
        if gps_info:
            gps_decoded = {}
            for key in gps_info.keys():
                decode = GPSTAGS.get(key, key)
                gps_decoded[decode] = gps_info[key]
            
            # Latitud
            gps_lat_raw = gps_decoded.get("GPSLatitude")
            gps_lat_ref = gps_decoded.get("GPSLatitudeRef")
            if gps_lat_raw and gps_lat_ref:
                try:
                    # Convertir de grados/minutos/segundos a decimal
                    lat = _convertir_gps_a_decimal(gps_lat_raw)
                    if gps_lat_ref == "S":
                        lat = -lat
                    gps_lat = lat
                except (ValueError, TypeError):
                    pass
            
            # Longitud
            gps_lon_raw = gps_decoded.get("GPSLongitude")
            gps_lon_ref = gps_decoded.get("GPSLongitudeRef")
            if gps_lon_raw and gps_lon_ref:
                try:
                    lon = _convertir_gps_a_decimal(gps_lon_raw)
                    if gps_lon_ref == "W":
                        lon = -lon
                    gps_lon = lon
                except (ValueError, TypeError):
                    pass
            
            # Altitud
            gps_alt_raw = gps_decoded.get("GPSAltitude")
            if gps_alt_raw is not None:
                try:
                    gps_alt = float(gps_alt_raw)
                except (ValueError, TypeError):
                    pass
        
        # Construir HechosExif con la whitelist
        return HechosExif(
            make=_safe_str(exif_parsed.get("Make")),
            model=_safe_str(exif_parsed.get("Model")),
            datetime_original=_safe_str(exif_parsed.get("DateTimeOriginal")),
            gps_lat=gps_lat,
            gps_lon=gps_lon,
            gps_alt=gps_alt,
            orientation=_safe_int(exif_parsed.get("Orientation")),
            software=_safe_str(exif_parsed.get("Software")),
        )
    
    except Exception:
        # Error de parser: fallo no evaluable, no ausencia neutral.
        return HechosExif(
            estado_fuente="fallida",
            motivo_fallo="parser EXIF no pudo leer la imagen",
            make=None,
            model=None,
            datetime_original=None,
            gps_lat=None,
            gps_lon=None,
            gps_alt=None,
            orientation=None,
            software=None,
        )


def _convertir_gps_a_decimal(gps_valor: tuple) -> float:
    """Convierte GPS en formato grados/minutos/segundos a decimal.
    
    Args:
        gps_valor: Tupla de (grados, minutos, segundos) como fracciones.
        
    Returns:
        Coordenada en grados decimales.
    """
    grados = float(gps_valor[0]) if gps_valor[0] else 0.0
    minutos = float(gps_valor[1]) if len(gps_valor) > 1 and gps_valor[1] else 0.0
    segundos = float(gps_valor[2]) if len(gps_valor) > 2 and gps_valor[2] else 0.0
    
    return grados + (minutos / 60.0) + (segundos / 3600.0)


def _safe_str(valor: Any) -> Optional[str]:
    """Convierte a string de forma segura, limitando longitud."""
    if valor is None:
        return None
    try:
        s = str(valor).strip()
        return s if s and len(s) <= 200 else None
    except Exception:
        return None


def _safe_int(valor: Any) -> Optional[int]:
    """Convierte a int de forma segura."""
    if valor is None:
        return None
    try:
        return int(valor)
    except (ValueError, TypeError):
        return None


__all__ = ["extraer_exif_saneado"]
