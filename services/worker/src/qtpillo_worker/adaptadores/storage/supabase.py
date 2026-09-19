"""Cliente HTTP mínimo de Storage; la service role nunca toca tablas."""

from __future__ import annotations

import urllib.error
import urllib.request
from typing import Callable

from . import validar_ruta_storage


class AccesoTransitorio(IOError):
    codigo = "error_ejecucion"


class SupabaseStorage:
    def __init__(self, url: str, service_role_key: str, *, request: Callable[..., object] | None = None):
        self.url = url.rstrip("/")
        self._key = service_role_key
        self._request = request or urllib.request.urlopen

    def comprobar_disponibilidad(self) -> bool:
        req = urllib.request.Request(
            f"{self.url}/storage/v1/bucket",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key},
            method="GET",
        )
        try:
            response = self._request(req, timeout=5)
            close = getattr(response, "close", None)
            if close:
                close()
            return True
        except (urllib.error.URLError, TimeoutError, OSError):
            return False

    def descargar_origen(self, bucket: str, ruta: str, *, timeout: float = 30) -> bytes:
        validar_ruta_storage(ruta)
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/{bucket}/{ruta}",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key},
        )
        try:
            response = self._request(req, timeout=timeout)
            return response.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc

    def subir_derivada(self, bucket: str, ruta: str, contenido: bytes, mime: str) -> None:
        validar_ruta_storage(ruta)
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/{bucket}/{ruta}", data=contenido, method="POST",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key,
                     "Content-Type": mime, "x-upsert": "false"},
        )
        try:
            self._request(req, timeout=30).read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc

    def borrar_derivada(self, bucket: str, ruta: str) -> None:
        """Compensación best-effort: elimina un objeto subido sin registro."""
        validar_ruta_storage(ruta)
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/{bucket}/{ruta}", method="DELETE",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key},
        )
        try:
            self._request(req, timeout=30).read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
