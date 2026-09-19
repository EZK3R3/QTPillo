"""Acceso auditado a originales y escritura de derivadas; credenciales solo en ejecución."""

from __future__ import annotations

import hashlib
import re
from typing import Any, Optional

RUTA_STORAGE_RE = re.compile(
    r"^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}"
    r"(_(redactada|miniatura|mapa_[a-z0-9_]{3,40}))?\.(jpg|jpeg|png|webp|heic)$"
)
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
MIMES_VALIDOS = ("image/jpeg", "image/png", "image/webp", "image/heic")
TIPOS_VALIDOS = ("redactada", "miniatura", "mapa_forense")
MAX_BYTES = 2097152


class AccesoNoAuditado(Exception):
    """Descarga sin registro previo: viola el acceso auditado."""


class ReferenciaNoRegistrada(Exception):
    """La referencia no está persistida hasta la confirmación de registro."""

    def __init__(self, ruta: str):
        super().__init__(f"referencia no persistida hasta registro: {ruta}")
        self.codigo = "referencia_no_registrada"


def validar_ruta_storage(ruta: str) -> str:
    if not isinstance(ruta, str) or not RUTA_STORAGE_RE.match(ruta):
        raise ValueError(f"ruta_storage inválida: {ruta!r}")
    return ruta


def validar_artefacto(arte: dict[str, Any]) -> dict[str, Any]:
    """Valida el DTO contractual del artefacto pre-registro.

    Acepta exactamente las claves de `resultado_antifraude.v1.json`
    (sin `derivada_de`: es columna interna de la fila, no del contrato).
    """
    for req in (
        "evidencia_id", "tipo", "ruta_storage", "sha256", "mime",
        "tamano_bytes", "ancho_px", "alto_px", "modelo_id",
        "regiones_redactadas",
    ):
        if req not in arte:
            raise ValueError(f"artefacto: falta {req}")
    if "derivada_de" in arte:
        raise ValueError("artefacto: derivada_de es interno, no contractual")
    if arte["tipo"] not in TIPOS_VALIDOS:
        raise ValueError(f"artefacto: tipo {arte['tipo']!r} inválido")
    validar_ruta_storage(arte["ruta_storage"])
    if not SHA256_RE.match(str(arte.get("sha256", ""))):
        raise ValueError("artefacto: sha256 inválido")
    if arte["mime"] not in MIMES_VALIDOS:
        raise ValueError(f"artefacto: mime {arte['mime']!r} inválido")
    if not 1 <= int(arte["tamano_bytes"]) <= MAX_BYTES:
        raise ValueError("artefacto: tamano_bytes fuera de rango")
    if not 1 <= int(arte["ancho_px"]) <= 4096:
        raise ValueError("artefacto: ancho_px fuera de rango")
    if not 1 <= int(arte["alto_px"]) <= 4096:
        raise ValueError("artefacto: alto_px fuera de rango")
    if arte["tipo"] != "miniatura" and arte.get("modelo_id") is None:
        raise ValueError("artefacto: modelo_id obligatorio salvo miniatura")
    return arte


def a_fila_derivada(arte: dict[str, Any]) -> dict[str, Any]:
    """Convierte el DTO contractual en fila interna (agrega `derivada_de`)."""
    validar_artefacto(arte)
    return {**arte, "derivada_de": arte["evidencia_id"]}


class AlmacenDerivadas:
    """Ownership de Storage del worker: lectura auditada + escritura/registro.

    Una referencia de artefacto NO se considera persistida hasta la confirmación
    de registro por el worker (pendientes → registradas).
    """

    def __init__(self) -> None:
        self.accesos: list[dict[str, Any]] = []
        self._auditados: set[str] = set()
        self.pendientes: dict[str, dict[str, Any]] = {}
        self.registradas: dict[str, dict[str, Any]] = {}

    def registrar_acceso(self, evidencia_id: str, motivo: str) -> dict[str, Any]:
        """Registra el acceso ANTES de descargar (service_role solo en ejecución)."""
        entrada = {"evidencia_id": evidencia_id, "motivo": motivo}
        self.accesos.append(entrada)
        self._auditados.add(evidencia_id)
        return entrada

    def descargar_origen(self, evidencia_id: str, contenido: Optional[bytes] = None) -> bytes:
        if evidencia_id not in self._auditados:
            raise AccesoNoAuditado(f"descarga sin registro: {evidencia_id}")
        return contenido if contenido is not None else b"\x89PNG" + bytes(32)

    def escribir_derivada(
        self, evidencia_id: str, tipo: str, contenido: bytes,
        ancho_px: int = 64, alto_px: int = 48,
        modelo_id: Optional[str] = None,
        *,
        mime: str = "image/jpeg",
        sufijo: str = "jpg",
    ) -> dict[str, Any]:
        """Escribe en el bucket de derivadas; queda pendiente hasta el registro.

        Retorna el DTO contractual (sin `derivada_de`). La fila interna se
        construye con `a_fila_derivada`. El MIME/sufijo se declaran explícitos:
        el mapa forense es PNG lossless y no se puede confirmar como JPEG.
        """
        if tipo not in TIPOS_VALIDOS:
            raise ValueError(f"derivada: tipo {tipo!r} inválido")
        if mime not in MIMES_VALIDOS:
            raise ValueError(f"derivada: mime {mime!r} inválido")
        if sufijo not in ("jpg", "jpeg", "png", "webp", "heic"):
            raise ValueError(f"derivada: sufijo {sufijo!r} inválido")
        if tipo == "mapa_forense" and mime != "image/png":
            raise ValueError("derivada: mapa_forense debe publicarse como PNG")
        if tipo == "mapa_forense" and max(ancho_px, alto_px) > 1024:
            raise ValueError("derivada: mapa_forense supera 1024 px")
        digest = hashlib.sha256(contenido).hexdigest()
        ruta = f"{evidencia_id}/{evidencia_id}/{evidencia_id}_{tipo}.{sufijo}"
        arte = {
            "evidencia_id": evidencia_id,
            "tipo": tipo,
            "ruta_storage": ruta,
            "sha256": digest,
            "mime": mime,
            "tamano_bytes": len(contenido),
            "ancho_px": ancho_px,
            "alto_px": alto_px,
            "modelo_id": modelo_id,
            "regiones_redactadas": None,
        }
        self.pendientes[ruta] = arte
        return arte

    def confirmar_registro(self, ruta_storage: str) -> dict[str, Any]:
        """Solo tras esta confirmación la referencia cuenta como persistida."""
        arte = self.pendientes.pop(ruta_storage, None)
        if arte is None:
            raise ReferenciaNoRegistrada(ruta_storage)
        validar_artefacto(arte)
        self.registradas[ruta_storage] = arte
        return arte

    def esta_persistida(self, ruta_storage: str) -> bool:
        return ruta_storage in self.registradas

    def exigir_persistida(self, ruta_storage: str) -> dict[str, Any]:
        arte = self.registradas.get(ruta_storage)
        if arte is None:
            raise ReferenciaNoRegistrada(ruta_storage)
        return arte

    def borrar_derivada(self, ruta_storage: str) -> None:
        """Compensación: descarta un objeto subido que no llegó a registrarse."""
        self.pendientes.pop(ruta_storage, None)
        self.registradas.pop(ruta_storage, None)


# Importación al final para conservar las primitivas puras disponibles durante
# la inicialización del adaptador HTTP.
from .supabase import SupabaseStorage  # noqa: E402,F401
