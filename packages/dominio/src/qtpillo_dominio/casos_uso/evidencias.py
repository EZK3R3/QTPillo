"""E3: URL firmada de una evidencia (DA-06, DA-34). El acceso queda en la cadena de custodia ANTES de firmar.

`registrar_acceso_evidencia()` decide con el JWT del usuario quién puede ver qué (validador y `qtpillo_api` nunca abren
originales); solo cuando emitió `evidencia_accedida` el dominio pide la URL firmada. La ruta del bucket no sale nunca.
"""

from __future__ import annotations

import re
from datetime import timedelta
from uuid import UUID

from pydantic import ValidationError

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import RegistroAuditoria, UrlEvidenciaV1, a_iso8601
from qtpillo_dominio.puertos import Auditor, FirmadorUrls, Reloj, RepositorioUsuario

MOTIVOS_ACCESO = frozenset({"peritaje_judicial", "auditoria_custodia", "investigacion_fraude"})
BUCKET_ORIGINALES = "evidencias-originales"
BUCKETS_EVIDENCIAS = frozenset({BUCKET_ORIGINALES, "evidencias-derivadas"})
TTL_PERMITIDOS = frozenset({60, 300})
PATRON_URL = re.compile(r"^https?://[^\s/?#]+[^\s]*$")


def url_evidencia(
    usuario: Usuario,
    evidencia_id: UUID,
    motivo: str | None,
    *,
    repo: RepositorioUsuario,
    firmador_urls: FirmadorUrls,
    reloj: Reloj,
    auditor: Auditor,
) -> UrlEvidenciaV1:
    """Registra el acceso con el JWT del usuario y, solo después, firma la URL con `ttl_segundos` de la base."""
    if motivo is not None and motivo not in MOTIVOS_ACCESO:
        raise ErrorDominio("motivo_invalido", "invalido")

    acceso = repo.registrar_acceso_evidencia(usuario, evidencia_id, motivo)
    if acceso.bucket not in BUCKETS_EVIDENCIAS or acceso.ttl_segundos not in TTL_PERMITIDOS or not acceso.ruta_storage:
        raise ErrorDominio("respuesta_invalida", "dependencia")

    ahora = reloj.ahora()
    try:
        url = firmador_urls.firmar(acceso.bucket, acceso.ruta_storage, acceso.ttl_segundos)
    except ErrorDominio:
        raise
    except Exception as exc:
        raise ErrorDominio("storage_no_disponible", "dependencia") from exc
    if not PATRON_URL.fullmatch(url):
        raise ErrorDominio("respuesta_invalida", "dependencia")

    original = acceso.bucket == BUCKET_ORIGINALES
    try:
        respuesta = UrlEvidenciaV1(
            evidencia_id=str(evidencia_id),
            original=original,
            url=url,
            ttl_segundos=acceso.ttl_segundos,
            expira_en=a_iso8601(ahora + timedelta(seconds=acceso.ttl_segundos)),
        )
    except ValidationError as exc:
        raise ErrorDominio("respuesta_invalida", "dependencia") from exc

    auditar_sin_fallar(
        auditor,
        RegistroAuditoria(
            accion="api.url_evidencia_firmada",
            actor_tipo="sistema",
            resultado="ok",
            actor_id=usuario.uid,
            detalle={"original": original, "ttl_segundos": acceso.ttl_segundos},
        ),
    )
    return respuesta


__all__ = ["BUCKETS_EVIDENCIAS", "BUCKET_ORIGINALES", "MOTIVOS_ACCESO", "PATRON_URL", "TTL_PERMITIDOS", "url_evidencia"]
