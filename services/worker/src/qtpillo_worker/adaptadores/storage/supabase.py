"""Cliente HTTP mínimo de Storage; la service role nunca toca tablas."""

from __future__ import annotations

import hashlib
import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable

from . import validar_ruta_storage

log = logging.getLogger(__name__)


class AccesoTransitorio(IOError):
    codigo = "error_ejecucion"
    # Causa canónica opcional (`objeto_ya_existe`, `objeto_rechazado`) para que el
    # consumidor distinga un conflicto idempotente o un rechazo definitivo de una
    # caída real de Storage.
    causa: str | None = None


class _SinRedirecciones(urllib.request.HTTPRedirectHandler):
    """Una redirección es un error: urllib reenviaría `Authorization` (service_role)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        raise urllib.error.HTTPError(req.full_url, code, "redireccion_no_permitida", headers, fp)


def abrir_sin_redirecciones(peticion: urllib.request.Request, timeout: float | None = None):
    """`urlopen` sin seguir redirecciones: la credencial solo viaja al host pedido."""
    return urllib.request.build_opener(_SinRedirecciones).open(peticion, timeout=timeout)


class DerivadaRechazada(RuntimeError):
    """Storage rechazó la derivada por una causa de cliente: reintentar no la cambia."""

    codigo = "storage_objeto_rechazado"
    fase = "persistencia"
    reintentable = False

    def __init__(self, estado: str) -> None:
        super().__init__(f"{self.codigo} ({estado})")
        self.estado = estado


def _lanzar_rechazo_o_transitorio(codigo: str, exc: BaseException) -> None:
    """4xx de cliente → definitivo; 408, 429, 5xx y desconocidos → transitorio."""
    if codigo.startswith("4") and codigo not in ("408", "429"):
        raise DerivadaRechazada(codigo) from exc
    raise AccesoTransitorio("Storage no disponible temporalmente") from exc


def _codigo_error_storage(exc: urllib.error.HTTPError) -> str:
    """Código real de un error de Storage.

    Storage responde HTTP 400 a todo error de cliente (objeto duplicado, clave
    inválida, bucket inexistente, MIME o tamaño no admitidos) y deja el código
    real en el campo `statusCode` del cuerpo JSON.
    """
    try:
        cuerpo = json.loads(exc.read() or b"{}")
    except (ValueError, OSError, AttributeError):
        cuerpo = None
    codigo = cuerpo.get("statusCode") if isinstance(cuerpo, dict) else None
    return str(codigo or exc.code)


class SupabaseStorage:
    def __init__(self, url: str, service_role_key: str, *, request: Callable[..., object] | None = None):
        self.url = url.rstrip("/")
        self._key = service_role_key
        # Sin redirecciones: urllib reenviaría la service_role a otro host.
        self._request = request or abrir_sin_redirecciones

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
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            # Solo la clase y el estado HTTP: el mensaje puede traer la URL.
            log.warning("storage_sonda_fallida clase=%s estado_http=%s",
                        type(exc).__name__, getattr(exc, "code", None) or "-")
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

    def subir_derivada(self, bucket: str, ruta: str, contenido: bytes, mime: str) -> str:
        """Sube una derivada con ruta determinista (`x-upsert: false`); idempotente.

        La derivada solo se sube si la base no la tiene registrada, así que un objeto
        ya presente en la ruta es el huérfano de un intento que murió entre la subida
        y el registro:

        - mismos bytes (sha256) → se adopta sin volver a subir (``"adoptada"``);
        - bytes distintos → se borra el huérfano y se sube de nuevo (``"reemplazada"``).

        Un rechazo de cliente (400, 403, 404, 413, 415…) es definitivo
        (``DerivadaRechazada``); solo red, 408, 429 y 5xx son transitorios.
        """
        validar_ruta_storage(ruta)
        try:
            self._post_derivada(bucket, ruta, contenido, mime)
            return "subida"
        except urllib.error.HTTPError as exc:
            codigo = _codigo_error_storage(exc)
            if codigo != "409":
                _lanzar_rechazo_o_transitorio(codigo, exc)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
        existente = self.descargar_origen(bucket, ruta)
        if hashlib.sha256(existente).digest() == hashlib.sha256(bytes(contenido)).digest():
            log.info("derivada_huerfana_adoptada bucket=%s", bucket)
            return "adoptada"
        log.warning("derivada_huerfana_reemplazada bucket=%s", bucket)
        self.borrar_derivada(bucket, ruta)
        try:
            self._post_derivada(bucket, ruta, contenido, mime)
        except urllib.error.HTTPError as exc:
            _lanzar_rechazo_o_transitorio(_codigo_error_storage(exc), exc)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
        return "reemplazada"

    def _post_derivada(self, bucket: str, ruta: str, contenido: bytes, mime: str) -> None:
        req = urllib.request.Request(
            f"{self.url}/storage/v1/object/{bucket}/{ruta}", data=contenido, method="POST",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key,
                     "Content-Type": mime, "x-upsert": "false"},
        )
        self._request(req, timeout=30).read()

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
    # La clave va codificada en la URL (un espacio, `#` o `?` no la trunca).

    def _url_objeto(self, bucket: str, ruta: str) -> str:
        if not ruta or any(s in ("", ".", "..") for s in ruta.split("/")):
            raise ValueError(f"clave de objeto inválida: {ruta!r}")
        return (f"{self.url}/storage/v1/object/{urllib.parse.quote(bucket, safe='')}/"
                f"{urllib.parse.quote(ruta, safe='/')}")

    def subir_objeto(self, bucket: str, ruta: str, contenido: bytes, mime: str, *,
                     sobrescribir: bool = False) -> None:
        """Sube un objeto genérico al bucket; idempotente por defecto.

        Con `sobrescribir=False` (`x-upsert: false`) un objeto existente se
        reporta como `AccesoTransitorio` con causa `objeto_ya_existe` en vez de
        pisarlo. Un rechazo definitivo (clave, MIME o tamaño no admitidos por el
        bucket, bucket inexistente, credencial) lleva causa `objeto_rechazado`.
        No valida la ruta contra el patrón de evidencia.
        """
        req = urllib.request.Request(
            self._url_objeto(bucket, ruta), data=contenido, method="POST",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key,
                     "Content-Type": mime, "x-upsert": "true" if sobrescribir else "false"},
        )
        try:
            self._request(req, timeout=30).read()
        except urllib.error.HTTPError as exc:
            codigo = _codigo_error_storage(exc)
            if codigo == "409" and not sobrescribir:
                conflicto = AccesoTransitorio("objeto ya existe en storage")
                conflicto.causa = "objeto_ya_existe"
                raise conflicto from exc
            if codigo.startswith("4") and codigo not in ("408", "429"):
                rechazo = AccesoTransitorio(f"Storage rechazó el objeto ({codigo})")
                rechazo.causa = "objeto_rechazado"
                raise rechazo from exc
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc

    def descargar_objeto(self, bucket: str, ruta: str, *, timeout: float = 30) -> bytes:
        """Descarga un objeto genérico sin la validación de ruta de evidencia."""
        req = urllib.request.Request(
            self._url_objeto(bucket, ruta),
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key},
        )
        try:
            response = self._request(req, timeout=timeout)
            return response.read()
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc

    def eliminar_objeto(self, bucket: str, ruta: str) -> None:
        """Elimina un objeto genérico con DELETE; idempotente ante 404.

        Un 404 (el objeto ya no existe) NO es error: el retiro es idempotente y una
        reejecución no debe fallar. Un rechazo definitivo (clave inválida, credencial)
        lleva causa `objeto_rechazado`; una caída real queda como `AccesoTransitorio`
        sin causa. No valida la ruta contra el patrón de evidencia.
        """
        req = urllib.request.Request(
            self._url_objeto(bucket, ruta), method="DELETE",
            headers={"Authorization": f"Bearer {self._key}", "apikey": self._key},
        )
        try:
            self._request(req, timeout=30).read()
        except urllib.error.HTTPError as exc:
            codigo = _codigo_error_storage(exc)
            if codigo == "404":
                return
            if codigo.startswith("4") and codigo not in ("408", "429"):
                rechazo = AccesoTransitorio(f"Storage rechazó la eliminación ({codigo})")
                rechazo.causa = "objeto_rechazado"
                raise rechazo from exc
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise AccesoTransitorio("Storage no disponible temporalmente") from exc
