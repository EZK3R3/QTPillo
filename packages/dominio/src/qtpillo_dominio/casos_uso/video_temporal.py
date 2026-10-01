"""Video anonimizado temporal bajo demanda (CA-backoffice-visor-secuencia, D3/D7/D9).

Solo un validador autorizado puede pedir el video completo anonimizado; la generación pesada la
hace el worker (no cabe en el timeout HTTP), por eso la API es asíncrona con polling. La copia
temporal tiene TTL configurable (15 min por defecto) y vence de forma lógica: una solicitud
vencida no se re-firma ni se extiende; un nuevo pedido crea una nueva fila/ruta.

Autorización y auditoría las decide la base (RPC `solicitar_video_temporal`/`url_video_temporal`
con el JWT reenviado); este módulo traduce sus fallos al envelope cerrado `ErrorVideoSecuencia`
(sin PII) y firma la URL corta solo DESPUÉS de que la RPC autorizó y auditó.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ValidationError

from qtpillo_dominio.casos_uso.evidencias import BUCKETS_EVIDENCIAS, PATRON_URL
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import AccesoVideoTemporal, SolicitudVideoTemporal, a_iso8601
from qtpillo_dominio.puertos import FirmadorUrls, Reloj, RepositorioUsuario

BUCKET_VIDEOS_TEMPORALES = "evidencias-videos-temporales"
BUCKETS_FIRMABLES = frozenset(BUCKETS_EVIDENCIAS | {BUCKET_VIDEOS_TEMPORALES})

TTL_DEFAULT_S = 900
TTL_MIN_S = 60
TTL_MAX_S = 3600
#: Tope de la URL firmada de Storage (el vencimiento lógico lo impone `expira_en`, no solo la firma).
FIRMA_TOPE_S = 300
CLAVE_CONFIG_TTL = "video_temporal_ttl_s"
ENV_TTL = "QTPILLO_VIDEO_TEMPORAL_TTL_S"

#: Códigos del envelope cerrado (D9).
CODIGOS = frozenset(
    {
        "sin_fotogramas",
        "no_autorizado",
        "video_no_disponible",
        "video_vencido",
        "video_en_proceso",
        "clip_no_verificable",
        "anonimizacion_fallida",
        "storage_no_disponible",
        "respuesta_invalida",
    }
)

_REINTENTABLES = frozenset({"video_en_proceso", "storage_no_disponible"})


class ErrorVideoSecuencia(ErrorDominio):
    """Fallo de la secuencia/video temporal: `code`/`tipo` del dominio + si conviene reintentar."""

    def __init__(
        self,
        codigo: str,
        tipo: str = "dependencia",
        *,
        reintentable: bool | None = None,
        detalle: Mapping[str, object] | None = None,
    ) -> None:
        super().__init__(codigo, tipo, detalle)  # type: ignore[arg-type]
        self.reintentable = codigo in _REINTENTABLES if reintentable is None else reintentable


class SolicitudVideoTemporalV1(BaseModel):
    """Respuesta de `POST /v1/reportes/{id}/video-temporal` (202)."""

    solicitud_id: str
    estado: str


class EstadoVideoTemporalV1(BaseModel):
    """Respuesta de `GET /v1/reportes/{id}/video-temporal/estado`."""

    solicitud_id: str
    estado: str
    expira_en: str | None


class UrlVideoTemporalV1(BaseModel):
    """Respuesta de `GET /v1/reportes/{id}/video-temporal/url` (solo listo y vigente)."""

    url: str
    ttl_segundos: int
    expira_en: str


def resolver_ttl(config: Mapping[str, object] | None = None, env: Mapping[str, str] | None = None) -> int:
    """TTL del video temporal: config de backoffice → env → 900 s (rango válido 60..3600)."""
    crudo: object = None
    if config is not None:
        crudo = config.get(CLAVE_CONFIG_TTL)
    if crudo is None and env is not None:
        crudo = env.get(ENV_TTL)
    try:
        valor = int(crudo)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return TTL_DEFAULT_S
    if TTL_MIN_S <= valor <= TTL_MAX_S:
        return valor
    return TTL_DEFAULT_S


def _envolver(exc: ErrorDominio) -> ErrorVideoSecuencia:
    """Traduce un `ErrorDominio` de la RPC al envelope cerrado, conservando código y familia."""
    return ErrorVideoSecuencia(exc.code, exc.tipo, detalle=exc.detalle)


def _llamar(fn, codigo_dependencia: str = "storage_no_disponible"):
    try:
        return fn()
    except ErrorVideoSecuencia:
        raise
    except ErrorDominio as exc:
        raise _envolver(exc) from exc
    except Exception as exc:  # noqa: BLE001 — dependencia no disponible
        raise ErrorVideoSecuencia(codigo_dependencia, "dependencia") from exc


def _firmar(firmador_urls: FirmadorUrls, bucket: str, ruta: str, ttl: int) -> str:
    try:
        url = firmador_urls.firmar(bucket, ruta, ttl)
    except ErrorDominio:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ErrorVideoSecuencia("storage_no_disponible", "dependencia") from exc
    if not PATRON_URL.fullmatch(url):
        raise ErrorVideoSecuencia("respuesta_invalida", "dependencia")
    return url


def solicitar_video(
    usuario: Usuario, reporte_id: UUID, *, repo: RepositorioUsuario
) -> SolicitudVideoTemporal:
    """Crea o reutiliza la solicitud activa del reporte; la autorización/auditoría las hace la RPC."""
    return _llamar(lambda: repo.solicitar_video_temporal(usuario, reporte_id))


def estado_video(
    usuario: Usuario,
    reporte_id: UUID,
    solicitud_id: UUID | None = None,
    *,
    repo: RepositorioUsuario,
) -> EstadoVideoTemporalV1:
    """Estado de la solicitud activa del reporte (o de una concreta) para el polling del visor."""
    sid, estado, expira_en = _llamar(lambda: repo.estado_video_temporal(usuario, reporte_id, solicitud_id))
    if expira_en is not None and (expira_en.tzinfo is None or expira_en.utcoffset() is None):
        raise ErrorVideoSecuencia("respuesta_invalida", "dependencia")
    return EstadoVideoTemporalV1(
        solicitud_id=sid,
        estado=estado,
        expira_en=None if expira_en is None else a_iso8601(expira_en),
    )


def url_video(
    usuario: Usuario,
    solicitud_id: UUID,
    *,
    repo: RepositorioUsuario,
    firmador_urls: FirmadorUrls,
    reloj: Reloj,
) -> UrlVideoTemporalV1:
    """Firma la URL corta de una solicitud `listo` y vigente; nunca re-firma una vencida."""
    acceso: AccesoVideoTemporal = _llamar(lambda: repo.url_video_temporal(usuario, solicitud_id))
    if (
        acceso.bucket not in BUCKETS_FIRMABLES
        or not (1 <= acceso.ttl_segundos <= FIRMA_TOPE_S)
        or not acceso.ruta_storage
    ):
        raise ErrorVideoSecuencia("respuesta_invalida", "dependencia")
    url = _firmar(firmador_urls, acceso.bucket, acceso.ruta_storage, acceso.ttl_segundos)
    expira_en: datetime = acceso.expira_en
    if expira_en.tzinfo is None or expira_en.utcoffset() is None:
        raise ErrorVideoSecuencia("respuesta_invalida", "dependencia")
    try:
        return UrlVideoTemporalV1(
            url=url, ttl_segundos=acceso.ttl_segundos, expira_en=a_iso8601(expira_en)
        )
    except ValidationError as exc:
        raise ErrorVideoSecuencia("respuesta_invalida", "dependencia") from exc


__all__ = [
    "BUCKET_VIDEOS_TEMPORALES",
    "BUCKETS_FIRMABLES",
    "CLAVE_CONFIG_TTL",
    "CODIGOS",
    "ENV_TTL",
    "FIRMA_TOPE_S",
    "TTL_DEFAULT_S",
    "TTL_MAX_S",
    "TTL_MIN_S",
    "ErrorVideoSecuencia",
    "EstadoVideoTemporalV1",
    "SolicitudVideoTemporalV1",
    "UrlVideoTemporalV1",
    "resolver_ttl",
    "solicitar_video",
    "estado_video",
    "url_video",
]
