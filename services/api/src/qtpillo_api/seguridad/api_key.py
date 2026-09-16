"""Api key de integración en `Authorization: Bearer qtp_<64 hex>`; la clave solo se compara en la base (E6)."""

from __future__ import annotations

from qtpillo_dominio.casos_uso.integracion import PATRON_API_KEY
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_api.seguridad.jwt import PATRON_BEARER


def api_key_invalida() -> ErrorDominio:
    return ErrorDominio("api_key_invalida", "no_autenticado")


def extraer_api_key(authorization: str | None) -> str:
    """Devuelve la api key con la forma `qtp_<64 hex>`; cualquier otra cosa → `api_key_invalida` sin tocar la base."""
    if not authorization:
        raise api_key_invalida()
    coincidencia = PATRON_BEARER.fullmatch(authorization)
    if coincidencia is None or not PATRON_API_KEY.fullmatch(coincidencia.group(1)):
        raise api_key_invalida()
    return coincidencia.group(1)


__all__ = ["api_key_invalida", "extraer_api_key"]
