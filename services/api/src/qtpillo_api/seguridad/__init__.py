"""Identidades de la API: JWT de Supabase Auth verificado con JWKS (DA-25) y api keys de integración `qtp_<64 hex>`."""

from qtpillo_api.seguridad.api_key import extraer_api_key
from qtpillo_api.seguridad.jwt import ClienteJwks, JwksEstatico, VerificadorJwt, extraer_bearer

__all__ = ["ClienteJwks", "JwksEstatico", "VerificadorJwt", "extraer_api_key", "extraer_bearer"]
