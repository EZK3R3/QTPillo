"""Cliente HTTP mínimo de Storage; la service role nunca toca tablas."""

from __future__ import annotations

import urllib.error
import urllib.request
from typing import Callable

from . import validar_ruta_storage


class AccesoTransitorio(IOError):
    codigo = "error_ejecucion"
    # Causa canónica opcional (p. ej. `objeto_ya_existe`) para que el consumidor
    # distinga un conflicto idempotente de una caída real de Storage.
    causa: str | None = None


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

    # --- objetos genéricos (corpus) -----------------------------------------
    # A diferencia de los métodos de evidencia, estos NO aplican
    # `validar_ruta_storage`: el corpus usa claves deterministas
    # `<version>/<categoria>/<nombre_archivo>`, no el patrón uuid de evidencia.

    def subir_objeto(self, bucket: str, ruta: str, contenido: bytes, mime: str, *,
                     sobrescribir: bool = False) -> None:
        """Sube un objeto genérico al bucket; idempotente por defecto.

        Con `sobrescribir=False` (`x-upsert: false`) un objeto existente se
        reporta como `AccesoTransitorio` con causa `objeto_ya_existe` en vez de
        pisarlo. No valida la ruta contra el patrón de evidencia.
        """
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/{bucket}/{ruta}", data=contenido, method="POST",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key,
                     "Content-Type": mime, "x-upsert": "true" if sobrescribir else "false"},
        )
        try:
            self._request(req, timeout=30).read()
        except urllib.error.HTTPError as exc:
            if not sobrescribir and exc.code in (400, 409):
                conflicto = AccesoTransitorio("objeto ya existe en storage")
                conflicto.causa = "objeto_ya_existe"
                raise conflicto from exc
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc

    def descargar_objeto(self, bucket: str, ruta: str, *, timeout: float = 30) -> bytes:
        """Descarga un objeto genérico sin la validación de ruta de evidencia."""
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/{bucket}/{ruta}",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key},
        )
        try:
            response = self._request(req, timeout=timeout)
            return response.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
