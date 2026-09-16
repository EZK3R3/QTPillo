"""Adaptador para verificar C2PA localmente usando c2pa-python.

Este módulo vive en Worker, no en PixelGuard. Usa c2pa-python para verificar
manifiestos C2PA localmente (sin trust roots remotos).

El resumen C2PA se pasa al evaluador puro evaluar_c2pa() de PixelGuard.
Nunca guarda el manifiesto completo, certificados privados o credenciales.
"""

from __future__ import annotations

import io
import json
from typing import Any, Optional

from qtpillo_pixelguard.contratos import HechosC2PA


def verificar_c2pa(
    imagen_bytes: bytes,
    *,
    origen_dato: str = "real",
) -> HechosC2PA:
    """Verifica C2PA localmente y produce resumen seguro.
    
    No descarga trust roots ni manifiestos remotos. Solo verifica localmente.
    Ausencia de manifiesto es neutral (no penaliza), no falsedad.
    
    Args:
        imagen_bytes: Bytes de la imagen.
        origen_dato: "real" o "simulado".
        
    Returns:
        HechosC2PA con resumen seguro (sin manifiesto completo).
        
    Los errores del verificador se reportan como hechos ``fallida`` y nunca se
    confunden con una imagen sin manifiesto.
    """
    try:
        from c2pa import Context, Reader, Settings
    except ImportError:
        # Dependencia ausente: fallo operativo, no manifiesto ausente.
        return HechosC2PA(
            estado_verificacion="fallida",
            presente=False,
            valida=None,
            emisor=None,
            claim_generator=None,
            fuente="c2pa-python-no-disponible",
            nota="c2pa-python no instalado",
            confianza=None,
            origen_dato=origen_dato,
        )
    
    try:
        mime = _detectar_mime(imagen_bytes)
        settings = Settings.from_dict(
            {"verify": {"remote_manifest_fetch": False}}
        )
        with Context(settings) as context:
            with Reader(mime, io.BytesIO(imagen_bytes), context=context) as reader:
                reporte = json.loads(reader.json())

        active_label = reporte.get("active_manifest")
        manifests = reporte.get("manifests") or {}
        active = manifests.get(active_label) if active_label else None
        if not active:
            return HechosC2PA(
                presente=False,
                valida=None,
                emisor=None,
                claim_generator=None,
                fuente=None,
                nota=None,
                confianza=None,
                origen_dato=origen_dato,
            )
        
        estados = active.get("validation_status") or reporte.get("validation_status") or []
        valida = len(estados) == 0
        firma = active.get("signature_info") or {}
        emisor = _safe_str(firma.get("issuer"))
        claim_generator = _safe_str(active.get("claim_generator"))
        nota = "manifiesto C2PA válido" if valida else "manifiesto C2PA inválido"
        
        return HechosC2PA(
            presente=True,
            valida=valida,
            emisor=emisor,
            claim_generator=claim_generator,
            fuente="c2pa-python",
            nota=nota,
            confianza=1.0 if valida else 0.0,
            origen_dato=origen_dato,
        )
    
    except Exception as exc:
        # c2pa-python representa la ausencia de JUMBF con un C2paError
        # ManifestNotFound. Es ausencia neutral, no un fallo operativo.
        if str(exc).startswith("ManifestNotFound:"):
            return HechosC2PA(
                presente=False,
                valida=None,
                emisor=None,
                claim_generator=None,
                fuente="c2pa-python",
                nota=None,
                confianza=None,
                origen_dato=origen_dato,
            )
        # Cualquier otro error del verificador es no evaluable. El resumen no
        # incluye el texto de la excepción para evitar filtrar rutas o secretos.
        return HechosC2PA(
            estado_verificacion="fallida",
            presente=False,
            valida=None,
            emisor=None,
            claim_generator=None,
            fuente="c2pa-python",
            nota="error local del verificador C2PA",
            confianza=None,
            origen_dato=origen_dato,
        )


def _detectar_mime(imagen_bytes: bytes) -> str:
    if imagen_bytes.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if imagen_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if imagen_bytes.startswith(b"RIFF") and imagen_bytes[8:12] == b"WEBP":
        return "image/webp"
    if len(imagen_bytes) >= 12 and imagen_bytes[4:12] in {
        b"ftypheic", b"ftypheix", b"ftypmif1", b"ftypmsf1"
    }:
        return "image/heic"
    raise ValueError("formato de imagen C2PA no reconocido")


def _safe_str(valor: Any) -> Optional[str]:
    """Convierte a string de forma segura, limitando longitud."""
    if valor is None:
        return None
    try:
        s = str(valor).strip()
        return s if s and len(s) <= 100 else None
    except Exception:
        return None


__all__ = ["verificar_c2pa"]
