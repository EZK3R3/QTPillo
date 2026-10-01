"""Supabase Storage: subida del original con el JWT del usuario y firma de URLs con `service_role` (DA-20, DA-06).

- `AlmacenStorage.subir`: `POST {SUPABASE_URL}/storage/v1/object/evidencias-originales/<ruta>` con `Authorization`
  del usuario, `apikey` anon, `Content-Type` y `x-upsert: false`. La política del bucket decide si la ruta es suya.
- `FirmadorUrlsStorage.firmar`: `POST {SUPABASE_URL}/storage/v1/object/sign/<bucket>/<ruta>` `{expiresIn}` con
  `service_role`. Es el ÚNICO lugar del servicio que usa esa clave, y solo se llama después de
  `registrar_acceso_evidencia()` (lo garantiza el caso de uso `url_evidencia`).
[No verificado: código exacto del conflicto de subida (HTTP 409 o 400 con statusCode "409"/"Duplicate") y forma de
`signedURL`; se aceptan ambas variantes.]
"""

from __future__ import annotations

from collections.abc import Mapping
from urllib.parse import quote

import httpx

from qtpillo_dominio.casos_uso.evidencias import BUCKET_ORIGINALES, BUCKETS_EVIDENCIAS
from qtpillo_dominio.casos_uso.ingesta_clip import BUCKET_CLIPS_ORIGINALES
from qtpillo_dominio.casos_uso.video_temporal import BUCKETS_FIRMABLES
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.puertos import ResultadoSubida

TIMEOUT_SUBIDA = httpx.Timeout(30.0, connect=5.0)
TIMEOUT_FIRMA = httpx.Timeout(10.0, connect=5.0)
MARCAS_DUPLICADO = ("duplicate", "already exists")
MARCAS_RLS = ("row-level security", "unauthorized", "not authorized")


def _cuerpo(respuesta: httpx.Response) -> Mapping[str, object]:
    try:
        datos = respuesta.json()
    except ValueError:
        return {}
    return datos if isinstance(datos, Mapping) else {}


def _ruta_segura(ruta: str) -> str:
    if not ruta or ruta.startswith("/") or ".." in ruta.split("/"):
        raise ErrorDominio("respuesta_invalida", "dependencia")
    return quote(ruta, safe="/")


class AlmacenStorage:
    def __init__(self, supabase_url: str, anon_key: str, cliente: httpx.Client | None = None) -> None:
        self._url = supabase_url.rstrip("/")
        self._anon = anon_key
        self._cliente = cliente or httpx.Client(timeout=TIMEOUT_SUBIDA)

    def subir(self, usuario: Usuario, ruta: str, contenido: bytes, mime: str) -> ResultadoSubida:
        bucket = BUCKET_CLIPS_ORIGINALES if mime.startswith("video/") else BUCKET_ORIGINALES
        try:
            respuesta = self._cliente.post(
                f"{self._url}/storage/v1/object/{bucket}/{_ruta_segura(ruta)}",
                content=contenido,
                headers={
                    "Authorization": f"Bearer {usuario.jwt}",
                    "apikey": self._anon,
                    "Content-Type": mime,
                    "x-upsert": "false",
                },
                timeout=TIMEOUT_SUBIDA,
            )
        except httpx.HTTPError as exc:
            raise ErrorDominio("storage_no_disponible", "dependencia") from exc
        if respuesta.status_code in (200, 201):
            return "creado"
        cuerpo = _cuerpo(respuesta)
        codigo = str(cuerpo.get("statusCode") or cuerpo.get("code") or "")
        texto = f"{cuerpo.get('error', '')} {cuerpo.get('message', '')}".lower()
        if respuesta.status_code == 409 or codigo == "409" or any(marca in texto for marca in MARCAS_DUPLICADO):
            return "existente"
        if respuesta.status_code == 401 or codigo == "401":
            raise ErrorDominio("token_invalido", "no_autenticado")
        if respuesta.status_code == 403 or codigo in {"403", "42501"} or any(marca in texto for marca in MARCAS_RLS):
            raise ErrorDominio("ruta_ajena", "prohibido")
        raise ErrorDominio("storage_no_disponible", "dependencia")


class FirmadorUrlsStorage:
    """Única clase del servicio que conoce `service_role`; solo llama a `/storage/v1/object/sign/…`."""

    def __init__(self, supabase_url: str, service_role_key: str, cliente: httpx.Client | None = None) -> None:
        self._url = supabase_url.rstrip("/")
        self._service_role = service_role_key
        self._cliente = cliente or httpx.Client(timeout=TIMEOUT_FIRMA)

    def firmar(self, bucket: str, ruta: str, ttl_segundos: int) -> str:
        if bucket not in BUCKETS_FIRMABLES:
            raise ErrorDominio("respuesta_invalida", "dependencia")
        try:
            respuesta = self._cliente.post(
                f"{self._url}/storage/v1/object/sign/{bucket}/{_ruta_segura(ruta)}",
                json={"expiresIn": int(ttl_segundos)},
                headers={"Authorization": f"Bearer {self._service_role}", "apikey": self._service_role},
                timeout=TIMEOUT_FIRMA,
            )
        except httpx.HTTPError as exc:
            raise ErrorDominio("storage_no_disponible", "dependencia") from exc
        if respuesta.status_code != 200:
            raise ErrorDominio("storage_no_disponible", "dependencia")
        firmada = _cuerpo(respuesta).get("signedURL") or _cuerpo(respuesta).get("signedUrl")
        if not isinstance(firmada, str) or not firmada:
            raise ErrorDominio("respuesta_invalida", "dependencia")
        if firmada.startswith(("http://", "https://")):
            return firmada
        if firmada.startswith("/storage/v1/"):
            return f"{self._url}{firmada}"
        return f"{self._url}/storage/v1/{firmada.lstrip('/')}"


__all__ = ["AlmacenStorage", "FirmadorUrlsStorage"]
