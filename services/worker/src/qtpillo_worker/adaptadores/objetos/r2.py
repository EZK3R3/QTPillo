"""Cliente mínimo de la API S3 de Cloudflare R2 sobre httpx, con la firma SigV4 propia de ``sigv4``.

Solo cuatro operaciones de objeto (PUT, HEAD, GET y DELETE) en estilo de ruta: ``https://<cuenta>.r2.
cloudflarestorage.com/<bucket>/<clave>``, región ``auto`` (https://developers.cloudflare.com/r2/api/s3/api/).

Garantías:
- Firma el SHA-256 real del cuerpo (``x-amz-content-sha256``): R2 rechaza un cuerpo alterado en tránsito. Cada
  objeto escrito lleva su SHA-256 en el metadato ``x-amz-meta-sha256``, que HEAD devuelve para comparar sin bajar
  el objeto.
- Sin redirecciones (una respuesta 3xx es un error) y con tiempo de espera fijo.
- Tres reintentos con espera exponencial ante un error de red, 429 o 5xx; cada intento se firma de nuevo. Un 4xx
  distinto de 404/408/429 no se reintenta.
- Nunca muestra el secreto ni el identificador de la clave: ``repr``, los mensajes de error y los registros solo
  llevan la operación, el primer segmento de la clave, el estado HTTP y el código S3.

Constantes técnicas de protocolo (no configuración de negocio): región, servicio, número de reintentos, espera
base, tiempo de espera y estados reintentables.
"""

from __future__ import annotations

import hashlib
import logging
import re
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import httpx

from .sigv4 import Credenciales, encabezados_s3, ruta_canonica

log = logging.getLogger(__name__)

REGION = "auto"
REINTENTOS = 3
ESPERA_BASE_S = 0.5
TIEMPO_ESPERA_S = 30.0
ESTADOS_REINTENTABLES = frozenset({408, 429, 500, 502, 503, 504})
AGENTE = "qtpillo-worker-r2"
MAX_CLAVE_BYTES = 1024
MAX_LECTURA_BYTES = 8 * 1024 * 1024

PATRON_CUENTA = re.compile(r"^[0-9a-f]{32}$")
# Nombre de bucket de R2: 3 a 63 caracteres, minúsculas, dígitos y guiones, sin guion al principio ni al final.
PATRON_BUCKET = re.compile(r"^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")
_PATRON_CODIGO_S3 = re.compile(r"<Code>([A-Za-z0-9]{1,64})</Code>")
_PATRON_SHA256 = re.compile(r"^[0-9a-f]{64}$")


class ErrorR2(Exception):
    """Fallo de una operación de R2. ``transitorio`` indica que se agotaron los reintentos de red o de 5xx."""

    def __init__(self, mensaje: str, *, estado: int | None = None, codigo: str | None = None,
                 transitorio: bool = False) -> None:
        super().__init__(mensaje)
        self.estado = estado
        self.codigo = codigo
        self.transitorio = transitorio


class ConfiguracionR2Invalida(ValueError):
    """Cuenta, bucket o credenciales con forma inválida: se detecta antes de abrir la red."""


@dataclass(frozen=True, slots=True)
class ConfiguracionR2:
    cuenta_id: str
    bucket: str
    id_clave: str = field(repr=False)
    secreto: str = field(repr=False)

    def __post_init__(self) -> None:
        if not PATRON_CUENTA.match(self.cuenta_id or ""):
            raise ConfiguracionR2Invalida("CLOUDFLARE_ACCOUNT_ID debe ser el identificador de 32 caracteres hexadecimales")
        if not PATRON_BUCKET.match(self.bucket or ""):
            raise ConfiguracionR2Invalida("R2_BUCKET debe ser un nombre de bucket de R2 (3-63: minúsculas, dígitos, guiones)")
        for nombre, valor in (("R2_ACCESS_KEY_ID", self.id_clave), ("R2_SECRET_ACCESS_KEY", self.secreto)):
            if not valor or any(c.isspace() or ord(c) < 32 for c in valor):
                raise ConfiguracionR2Invalida(f"{nombre} ausente o con espacios")

    @property
    def host(self) -> str:
        return f"{self.cuenta_id}.r2.cloudflarestorage.com"

    @property
    def credenciales(self) -> Credenciales:
        return Credenciales(self.id_clave, self.secreto)

    def __repr__(self) -> str:
        return f"ConfiguracionR2(cuenta_id={self.cuenta_id!r}, bucket={self.bucket!r}, credenciales=(definidas))"


@dataclass(frozen=True, slots=True)
class MetadatosObjeto:
    tamano: int
    etag: str
    sha256: str | None
    tipo_contenido: str | None


def validar_clave(clave: str) -> str:
    """Clave de objeto segura: sin barra inicial, sin segmentos vacíos, ``.`` ni ``..`` y sin caracteres de control."""
    if not isinstance(clave, str) or not clave or clave.startswith("/"):
        raise ValueError("clave de objeto inválida")
    if len(clave.encode("utf-8")) > MAX_CLAVE_BYTES or any(ord(c) < 32 or ord(c) == 127 for c in clave):
        raise ValueError("clave de objeto inválida")
    if any(segmento in ("", ".", "..") for segmento in clave.split("/")):
        raise ValueError("clave de objeto inválida")
    return clave


def _prefijo(clave: str) -> str:
    """Solo el primer segmento de la clave, para registros y mensajes: nunca el seudónimo ni el hash."""
    return clave.split("/", 1)[0] + "/…"


def _codigo_s3(respuesta: httpx.Response) -> str | None:
    try:
        coincidencia = _PATRON_CODIGO_S3.search(respuesta.text[:4096])
    except Exception:  # noqa: BLE001 - cuerpo ilegible: sin código
        return None
    return coincidencia.group(1) if coincidencia else None


class ClienteR2:
    """PUT, HEAD, GET y DELETE de objetos en un bucket de R2. El transporte httpx es inyectable para las pruebas."""

    def __init__(
        self,
        configuracion: ConfiguracionR2,
        *,
        transporte: httpx.BaseTransport | None = None,
        reloj: Callable[[], datetime] | None = None,
        dormir: Callable[[float], None] = time.sleep,
        reintentos: int = REINTENTOS,
        espera_base_s: float = ESPERA_BASE_S,
        tiempo_espera_s: float = TIEMPO_ESPERA_S,
    ) -> None:
        self._configuracion = configuracion
        self._reloj = reloj or (lambda: datetime.now(UTC))
        self._dormir = dormir
        self._reintentos = max(0, int(reintentos))
        self._espera_base_s = espera_base_s
        self._http = httpx.Client(
            base_url=f"https://{configuracion.host}",
            transport=transporte,
            timeout=tiempo_espera_s,
            follow_redirects=False,
            headers={"User-Agent": AGENTE},
        )

    def __enter__(self) -> ClienteR2:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def close(self) -> None:
        self._http.close()

    def __repr__(self) -> str:
        return f"ClienteR2(bucket={self._configuracion.bucket!r})"

    @property
    def bucket(self) -> str:
        return self._configuracion.bucket

    # ------------------------------------------------------------------
    def _solicitar(
        self,
        metodo: str,
        clave: str,
        *,
        cuerpo: bytes = b"",
        extra: Mapping[str, str] | None = None,
        aceptados: tuple[int, ...] = (200,),
        ausente_es_valido: bool = False,
        bucket: str | None = None,
    ) -> httpx.Response | None:
        validar_clave(clave)
        ruta = f"/{bucket or self._configuracion.bucket}/{clave}"
        url = ruta_canonica(ruta)
        intento = 0
        while True:
            encabezados = encabezados_s3(
                metodo, self._configuracion.host, ruta, cuerpo, self._configuracion.credenciales,
                region=REGION, ahora=self._reloj(), extra=extra,
            )
            try:
                respuesta = self._http.request(metodo, url, content=cuerpo if cuerpo else None, headers=encabezados)
            except httpx.HTTPError as exc:
                if intento < self._reintentos:
                    self._esperar(metodo, clave, intento, f"red:{type(exc).__name__}")
                    intento += 1
                    continue
                raise ErrorR2(f"{metodo} {_prefijo(clave)}: {type(exc).__name__} tras {intento + 1} intentos",
                              transitorio=True) from None
            if respuesta.status_code in aceptados:
                return respuesta
            if respuesta.status_code == 404 and ausente_es_valido:
                return None
            if respuesta.status_code in ESTADOS_REINTENTABLES and intento < self._reintentos:
                self._esperar(metodo, clave, intento, str(respuesta.status_code))
                intento += 1
                continue
            codigo = _codigo_s3(respuesta)
            redireccion = 300 <= respuesta.status_code < 400
            raise ErrorR2(
                f"{metodo} {_prefijo(clave)}: HTTP {respuesta.status_code}"
                + (f" {codigo}" if codigo else "") + (" (redirección no admitida)" if redireccion else ""),
                estado=respuesta.status_code, codigo=codigo,
                transitorio=respuesta.status_code in ESTADOS_REINTENTABLES,
            )

    def _esperar(self, metodo: str, clave: str, intento: int, motivo: str) -> None:
        espera = self._espera_base_s * (2 ** intento)
        log.warning("r2_reintento operacion=%s prefijo=%s motivo=%s intento=%d espera_s=%.1f",
                    metodo, _prefijo(clave), motivo, intento + 1, espera)
        self._dormir(espera)

    # ------------------------------------------------------------------
    def poner(self, clave: str, contenido: bytes, *, tipo_contenido: str, sha256: str | None = None) -> str:
        """PUT del objeto con su SHA-256 en ``x-amz-meta-sha256``. Devuelve el ETag. Sobrescribe si ya existe."""
        calculado = hashlib.sha256(contenido).hexdigest()
        if sha256 is not None and sha256 != calculado:
            raise ValueError("el sha256 declarado no coincide con el contenido")
        respuesta = self._solicitar("PUT", clave, cuerpo=contenido, extra={
            "content-type": tipo_contenido, "x-amz-meta-sha256": calculado})
        assert respuesta is not None
        return respuesta.headers.get("etag", "").strip('"')

    def metadatos(self, clave: str) -> MetadatosObjeto | None:
        """HEAD: tamaño, ETag, SHA-256 declarado y tipo; ``None`` si el objeto no existe."""
        respuesta = self._solicitar("HEAD", clave, ausente_es_valido=True)
        if respuesta is None:
            return None
        sha = (respuesta.headers.get("x-amz-meta-sha256") or "").strip().lower()
        try:
            tamano = int(respuesta.headers.get("content-length", "0"))
        except ValueError:
            tamano = 0
        return MetadatosObjeto(
            tamano=tamano,
            etag=respuesta.headers.get("etag", "").strip('"'),
            sha256=sha if _PATRON_SHA256.match(sha) else None,
            tipo_contenido=respuesta.headers.get("content-type"),
        )

    def obtener(self, clave: str, *, max_bytes: int = MAX_LECTURA_BYTES) -> bytes | None:
        """GET del objeto completo; ``None`` si no existe. Rechaza un objeto mayor que ``max_bytes``."""
        respuesta = self._solicitar("GET", clave, ausente_es_valido=True)
        if respuesta is None:
            return None
        contenido = respuesta.content
        if len(contenido) > max_bytes:
            raise ErrorR2(f"GET {_prefijo(clave)}: objeto mayor que el límite de lectura")
        return contenido

    def borrar(self, clave: str) -> None:
        """DELETE idempotente: un objeto que ya no existe (404) no es error."""
        self._solicitar("DELETE", clave, aceptados=(200, 204), ausente_es_valido=True)

    def sondear_bucket(self, bucket: str, clave: str, contenido: bytes) -> tuple[int, str | None]:
        """PUT a OTRO bucket para medir el alcance del token: devuelve (estado HTTP, código S3) sin lanzar por 4xx.

        Con un token limitado a ``R2_BUCKET`` debe responder 403 ``AccessDenied``. Si la escritura llega a hacerse
        (2xx: el token alcanza ese bucket), el objeto de prueba se borra antes de volver. Red caída o 5xx tras los
        reintentos → ``ErrorR2``.
        """
        if not PATRON_BUCKET.match(bucket or "") or bucket == self._configuracion.bucket:
            raise ValueError("el bucket sondeado debe ser otro nombre de bucket válido")
        cuatro = tuple(estado for estado in range(400, 500) if estado not in ESTADOS_REINTENTABLES)
        respuesta = self._solicitar("PUT", clave, cuerpo=contenido, bucket=bucket,
                                    extra={"content-type": "text/plain"}, aceptados=(200, 201, 204, *cuatro))
        assert respuesta is not None
        if 200 <= respuesta.status_code < 300:
            self._solicitar("DELETE", clave, bucket=bucket, aceptados=(200, 204), ausente_es_valido=True)
        return respuesta.status_code, _codigo_s3(respuesta)


def describir(objeto: Any) -> str:
    """Texto seguro de un error de R2 para registros y salida: nunca incluye secretos ni la clave completa."""
    if isinstance(objeto, ErrorR2):
        return str(objeto)[:300]
    return type(objeto).__name__
