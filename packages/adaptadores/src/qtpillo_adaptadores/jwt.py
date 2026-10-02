"""Verificación del JWT de Supabase Auth (DA-25): JWKS del proyecto, algoritmos asimétricos, `aud`, `iss` y `exp`.

El token se reenvía a PostgREST y Storage tal cual; a la conexión `qtpillo_api` solo llegan los claims mínimos ya
verificados (`sub`, `role`, `aud`, `exp`, `is_anonymous`). No se admite secreto compartido (HS*): el proyecto firma con
ES256 y la lista de algoritmos solo acepta asimétricos (`Configuracion.jwt_algoritmos`).

Un token que no se puede verificar es `token_invalido` (401), también si su cabecera o su cuerpo traen JSON tan
anidado que el decodificador agota la recursión. Si el JWKS del proyecto no responde (`PyJWKClientConnectionError`),
el token no es inválido: la dependencia no está disponible y el error es `autenticacion_no_disponible` (503), para que
el cliente reintente en lugar de descartar una sesión válida.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from typing import Protocol
from uuid import UUID

import jwt
from jwt import PyJWK, PyJWKClient, PyJWKSet

from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario

AUDIENCIA = "authenticated"
ROL_JWT = "authenticated"
MARGEN_SEGUNDOS = 30
VIDA_CACHE_JWKS_SEGUNDOS = 600
CLAIMS_REQUERIDOS = ("sub", "exp", "iat", "aud", "iss")
LONGITUD_MAXIMA_TOKEN = 4096
PATRON_BEARER = re.compile(r"^\s*[Bb][Ee][Aa][Rr][Ee][Rr]\s+(\S+)\s*$")
CODE_AUTENTICACION_NO_DISPONIBLE = "autenticacion_no_disponible"


def token_invalido(motivo: str) -> ErrorDominio:
    return ErrorDominio("token_invalido", "no_autenticado", {"motivo": motivo})


def autenticacion_no_disponible() -> ErrorDominio:
    """El JWKS no respondió: ni el token ni la sesión son inválidos, la verificación no se pudo hacer."""
    return ErrorDominio(CODE_AUTENTICACION_NO_DISPONIBLE, "dependencia")


def extraer_bearer(authorization: str | None) -> str:
    """Token de `Authorization: Bearer <token>`; ausente, otro esquema o forma extraña → `token_invalido`."""
    if not authorization:
        raise token_invalido("ausente")
    coincidencia = PATRON_BEARER.fullmatch(authorization)
    if coincidencia is None:
        raise token_invalido("esquema")
    token = coincidencia.group(1)
    if len(token) > LONGITUD_MAXIMA_TOKEN or token.count(".") != 2:
        raise token_invalido("formato")
    return token


class ClienteJwks(Protocol):
    """Lo que la API necesita de `jwt.PyJWKClient`: la clave pública que firma un token dado (por `kid`)."""

    def get_signing_key_from_jwt(self, token: str) -> PyJWK: ...


class JwksEstatico:
    """Conjunto de claves fijo (pruebas y herramientas): resuelve por `kid`, sin red."""

    def __init__(self, jwks: Mapping[str, object]) -> None:
        self._conjunto = PyJWKSet.from_dict(dict(jwks))

    def get_signing_key_from_jwt(self, token: str) -> PyJWK:
        cabecera = jwt.get_unverified_header(token)
        kid = cabecera.get("kid")
        if not kid:
            raise jwt.PyJWKClientError("kid ausente")
        return self._conjunto[kid]


class VerificadorJwt:
    def __init__(
        self,
        *,
        emisor: str,
        algoritmos: Sequence[str],
        jwks: ClienteJwks,
        audiencia: str = AUDIENCIA,
        margen_segundos: int = MARGEN_SEGUNDOS,
    ) -> None:
        self._emisor = emisor
        self._algoritmos = list(algoritmos)
        self._jwks = jwks
        self._audiencia = audiencia
        self._margen = margen_segundos

    @classmethod
    def desde_configuracion(cls, jwks_url: str, emisor: str, algoritmos: Sequence[str]) -> VerificadorJwt:
        cliente = PyJWKClient(jwks_url, cache_keys=True, cache_jwk_set=True, lifespan=VIDA_CACHE_JWKS_SEGUNDOS, timeout=5)
        return cls(emisor=emisor, algoritmos=algoritmos, jwks=cliente)

    def verificar(self, token: str) -> Usuario:
        """Devuelve el `Usuario` del token o lanza `token_invalido` (`autenticacion_no_disponible` si el JWKS no
        responde); nunca registra el token ni sus claims."""
        try:
            clave = self._jwks.get_signing_key_from_jwt(token)
            claims = jwt.decode(
                token,
                clave.key,
                algorithms=self._algoritmos,
                audience=self._audiencia,
                issuer=self._emisor,
                leeway=self._margen,
                options={"require": list(CLAIMS_REQUERIDOS)},
            )
        except jwt.PyJWKClientConnectionError as exc:
            # Hereda de `PyJWTError`: va antes para que una caída del JWKS no se vuelva un 401.
            raise autenticacion_no_disponible() from exc
        except (jwt.PyJWTError, ValueError, TypeError, KeyError, RecursionError) as exc:
            raise token_invalido("firma_o_claims") from exc

        try:
            uid = UUID(str(claims.get("sub")))
        except (ValueError, TypeError, AttributeError) as exc:
            raise token_invalido("sub") from exc
        if claims.get("role", ROL_JWT) != ROL_JWT:
            raise token_invalido("role")
        anonimo = claims.get("is_anonymous", False)
        if not isinstance(anonimo, bool):
            raise token_invalido("is_anonymous")

        minimos: dict[str, object] = {
            "sub": str(uid),
            "role": ROL_JWT,
            "aud": self._audiencia,
            "exp": int(claims["exp"]),
            "is_anonymous": anonimo,
        }
        return Usuario(uid=uid, anonimo=anonimo, jwt=token, claims=minimos)


__all__ = [
    "AUDIENCIA",
    "CLAIMS_REQUERIDOS",
    "CODE_AUTENTICACION_NO_DISPONIBLE",
    "ClienteJwks",
    "JwksEstatico",
    "LONGITUD_MAXIMA_TOKEN",
    "MARGEN_SEGUNDOS",
    "PATRON_BEARER",
    "ROL_JWT",
    "VIDA_CACHE_JWKS_SEGUNDOS",
    "VerificadorJwt",
    "autenticacion_no_disponible",
    "extraer_bearer",
    "token_invalido",
]
