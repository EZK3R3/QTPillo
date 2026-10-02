"""Lectura de la secuencia visual de un clip anonimizado (CA-backoffice-visor-secuencia, D4).

Devuelve los fotogramas anonimizados de `clips_fotogramas` en orden `(tipo, indice)`, con su
posición temporal derivada y una URL firmada corta por fotograma. Nunca expone el clip original,
ni su ruta, ni mezcla fotogramas de otro reporte: toda consulta filtra por `reporte_id`.

La posición temporal `t_ms` de un fotograma `clave i` es la fracción real con la que CA-3 lo
extrajo del clip (10/30/50/70/90 %); si CA-3 cambiara el número de fotogramas, cambia
`FRACCIONES_CLAVE` y con ello la línea de tiempo, sin inventar tiempos para los `recibida`.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from pydantic import BaseModel, ValidationError

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.casos_uso.evidencias import BUCKETS_EVIDENCIAS, PATRON_URL, TTL_PERMITIDOS
from qtpillo_dominio.casos_uso.video_temporal import ErrorVideoSecuencia
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import Auditor, FirmadorUrls, RepositorioUsuario

#: Fracciones de extracción de los fotogramas `clave` (espejo de `video_clip.ffmpeg.FRACCIONES_T`).
FRACCIONES_CLAVE: tuple[float, ...] = (0.1, 0.3, 0.5, 0.7, 0.9)
MENSAJE_SIN_FOTOGRAMAS = "sin_fotogramas"
ESTADO_NO_ENCONTRADO = "no_encontrado"
ESTADO_PROCESADO = "procesado"


class FotogramaSecuencia(BaseModel):
    """Un fotograma de la secuencia: identidad, posición temporal y URL firmada corta."""

    id: str
    tipo: str
    indice: int
    origen: str
    t_ms: int | None
    ancho_px: int
    alto_px: int
    url_firmada: str | None


class SecuenciaClipV1(BaseModel):
    """Respuesta de `GET /v1/reportes/{id}/secuencia`; 200 incluso sin fotogramas (nunca el original)."""

    reporte_id: str
    estado_clip: str
    mensaje: str | None
    fotogramas: list[FotogramaSecuencia]


def _t_ms(tipo: str, indice: int, duracion_ms: int) -> int | None:
    """Posición temporal del fotograma `clave i`; `recibida` no tiene tiempo inventado (`None`)."""
    if tipo != "clave":
        return None
    if 0 <= indice < len(FRACCIONES_CLAVE):
        return round(FRACCIONES_CLAVE[indice] * duracion_ms)
    return None


def _firmar(firmador_urls: FirmadorUrls, bucket: str, ruta: str, ttl: int) -> str:
    try:
        url = firmador_urls.firmar(bucket, ruta, ttl)
    except ErrorDominio:
        raise
    except Exception as exc:  # noqa: BLE001 — dependencia de Storage
        raise ErrorDominio("storage_no_disponible", "dependencia") from exc
    if not PATRON_URL.fullmatch(url):
        raise ErrorDominio("respuesta_invalida", "dependencia")
    return url


def obtener_secuencia_clip(
    usuario: Usuario,
    reporte_id: UUID,
    *,
    repo: RepositorioUsuario,
    firmador_urls: FirmadorUrls,
    auditor: Auditor,
) -> SecuenciaClipV1:
    """Lee la secuencia del reporte y firma una URL corta por fotograma tras registrar el acceso.

    Sin clip o sin fotogramas devuelve 200 con `mensaje='sin_fotogramas'` y lista vacía; nunca
    señala la existencia del original ni ofrece una ruta alternativa.
    """
    lectura: dict[str, Any] = dict(repo.leer_secuencia_clip(usuario, reporte_id) or {})
    estado = str(lectura.get("estado_clip") or ESTADO_NO_ENCONTRADO)
    base = {"reporte_id": str(reporte_id), "estado_clip": estado}

    if estado == ESTADO_NO_ENCONTRADO:
        return SecuenciaClipV1(**base, mensaje=MENSAJE_SIN_FOTOGRAMAS, fotogramas=[])

    filas = list(lectura.get("fotogramas") or [])
    filas.sort(key=lambda f: (str(f.get("tipo")), int(f.get("indice") or 0)))
    if estado != ESTADO_PROCESADO or not filas:
        return SecuenciaClipV1(**base, mensaje=MENSAJE_SIN_FOTOGRAMAS, fotogramas=[])

    duracion_ms = round(float(lectura.get("duracion_s") or 0.0) * 1000)
    fotogramas: list[FotogramaSecuencia] = []
    for fila in filas:
        try:
            fotograma_id = UUID(str(fila["id"]))
        except (KeyError, ValueError, TypeError) as exc:
            raise ErrorDominio("respuesta_invalida", "dependencia") from exc
        try:
            acceso = repo.registrar_acceso_fotograma_clip(usuario, fotograma_id)
        except ErrorVideoSecuencia:
            raise
        except ErrorDominio as exc:
            raise ErrorVideoSecuencia(exc.code, exc.tipo, detalle=exc.detalle) from exc
        if (
            acceso.bucket not in BUCKETS_EVIDENCIAS
            or acceso.ttl_segundos not in TTL_PERMITIDOS
            or not acceso.ruta_storage
        ):
            raise ErrorDominio("respuesta_invalida", "dependencia")
        url = _firmar(firmador_urls, acceso.bucket, acceso.ruta_storage, acceso.ttl_segundos)
        tipo = str(fila.get("tipo") or "")
        indice = int(fila.get("indice") or 0)
        try:
            fotogramas.append(
                FotogramaSecuencia(
                    id=str(fotograma_id),
                    tipo=tipo,
                    indice=indice,
                    origen="clave" if tipo == "clave" else "recibida",
                    t_ms=_t_ms(tipo, indice, duracion_ms),
                    ancho_px=int(fila.get("ancho_px") or 0),
                    alto_px=int(fila.get("alto_px") or 0),
                    url_firmada=url,
                )
            )
        except ValidationError as exc:
            raise ErrorDominio("respuesta_invalida", "dependencia") from exc

    auditar_sin_fallar(
        auditor,
        RegistroAuditoria(
            accion="api.secuencia_clip_leida",
            actor_tipo="sistema",
            resultado="ok",
            actor_id=usuario.uid,
            detalle={"reporte_id": str(reporte_id), "fotogramas": len(fotogramas)},
        ),
    )
    return SecuenciaClipV1(**base, mensaje=None, fotogramas=fotogramas)


__all__ = [
    "ESTADO_NO_ENCONTRADO",
    "ESTADO_PROCESADO",
    "FRACCIONES_CLAVE",
    "MENSAJE_SIN_FOTOGRAMAS",
    "FotogramaSecuencia",
    "SecuenciaClipV1",
    "obtener_secuencia_clip",
]
