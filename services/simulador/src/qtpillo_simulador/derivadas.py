"""Derivadas sintéticas (`redactada`, `miniatura`) de una corrida simulada (DA-35).

El objeto se sube con `service_role` SOLO contra la API de Storage y SOLO en rutas
construidas con los identificadores de las evidencias de la corrida tomada; las filas de
`evidencias` las escribe `qtpillo_simulador` (módulo `persistencia`). `service_role` no
entra en ninguna sentencia SQL: este módulo no conoce la base.

La imagen es un JPEG 16×16 gris fijo (283 bytes) generado una vez con Pillow y embebido
en base64; su sha256 es constante.
"""

from __future__ import annotations

import base64
import hashlib
import re
from typing import Any, Literal

import httpx

BUCKET = "evidencias-derivadas"
MIME = "image/jpeg"
ANCHO_PX = 16
ALTO_PX = 16
TIPOS: tuple[str, ...] = ("redactada", "miniatura")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

JPEG_SINTETICO: bytes = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERX"
    "RTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2Nj"
    "Y2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAQABADASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAA"
    "AP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAA"
    "AP/aAAwDAQACEQMRAD8AAA//2Q=="
)
SHA256_JPEG = hashlib.sha256(JPEG_SINTETICO).hexdigest()
TAMANO_BYTES = len(JPEG_SINTETICO)


class StorageNoDisponible(IOError):
    """Storage rechazó la subida por algo distinto de un conflicto."""


def ruta_derivada(evidencia_id: str, tipo: str) -> str:
    """`{ev}/{ev}/{ev}_{tipo}.jpg`: solo identificadores, nunca el autor (DA-34)."""
    if not UUID_RE.match(evidencia_id or ""):
        raise ValueError("evidencia_id inválido para construir la ruta")
    if tipo not in TIPOS:
        raise ValueError(f"tipo de derivada {tipo!r} fuera de {TIPOS}")
    return f"{evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.jpg"


def _es_conflicto(respuesta: httpx.Response) -> bool:
    """[No verificado] Storage responde 409, o 400 con `statusCode` "409" / `error` "Duplicate"."""
    if respuesta.status_code == 409:
        return True
    if respuesta.status_code == 400:
        try:
            cuerpo = respuesta.json()
        except ValueError:
            return False
        return str(cuerpo.get("statusCode")) == "409" or str(cuerpo.get("error", "")).lower() == "duplicate"
    return False


def subir_derivada(
    cliente: httpx.Client, supabase_url: str, service_role_key: str, ruta: str
) -> Literal["creada", "existente"]:
    """`POST /storage/v1/object/evidencias-derivadas/<ruta>` con `x-upsert: false`."""
    respuesta = cliente.post(
        f"{supabase_url.rstrip('/')}/storage/v1/object/{BUCKET}/{ruta}",
        headers={"Authorization": f"Bearer {service_role_key}", "apikey": service_role_key,
                 "Content-Type": MIME, "x-upsert": "false"},
        content=JPEG_SINTETICO,
    )
    if 200 <= respuesta.status_code < 300:
        return "creada"
    if _es_conflicto(respuesta):
        return "existente"
    raise StorageNoDisponible(f"Storage respondió HTTP {respuesta.status_code} al subir una derivada")


def subir_todas(
    cliente: httpx.Client, supabase_url: str, service_role_key: str, evidencias: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Sube redactada y miniatura de cada original; devuelve `{evidencia_id, tipo, ruta, resultado}`."""
    subidas: list[dict[str, Any]] = []
    for evidencia in evidencias:
        for tipo in TIPOS:
            ruta = ruta_derivada(str(evidencia["id"]), tipo)
            resultado = subir_derivada(cliente, supabase_url, service_role_key, ruta)
            subidas.append({"evidencia_id": str(evidencia["id"]), "tipo": tipo, "ruta": ruta, "resultado": resultado})
    return subidas


def filas_derivadas(evidencias: list[dict[str, Any]], modelo_id: str) -> list[dict[str, Any]]:
    """Filas de `evidencias` (tipo redactada|miniatura) para `persistencia.insertar_derivadas`.

    `modelo_id` es el modelo de redacción del perfil [I]; `regiones_redactadas = []`.
    """
    filas: list[dict[str, Any]] = []
    for evidencia in evidencias:
        for tipo in TIPOS:
            filas.append({
                "tipo": tipo, "orden": int(evidencia.get("orden") or 1),
                "ruta_storage": ruta_derivada(str(evidencia["id"]), tipo),
                "mime": MIME, "tamano_bytes": TAMANO_BYTES, "ancho_px": ANCHO_PX, "alto_px": ALTO_PX,
                "sha256": SHA256_JPEG, "derivada_de": str(evidencia["id"]), "modelo_id": modelo_id,
                "regiones_redactadas": [],
            })
    return filas


__all__ = [
    "BUCKET", "MIME", "ANCHO_PX", "ALTO_PX", "TIPOS", "JPEG_SINTETICO", "SHA256_JPEG", "TAMANO_BYTES",
    "StorageNoDisponible", "ruta_derivada", "subir_derivada", "subir_todas", "filas_derivadas",
]
