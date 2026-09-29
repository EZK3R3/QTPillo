"""Dobles propios de la API: clave EC P-256 con JWKS estático, fábrica de tokens, conexión psycopg falsa y transportes httpx.

Reutiliza los dobles de los puertos de `packages/dominio/tests/dobles_dominio.py` (la carpeta la añade `conftest.py`
a `sys.path`). Nada aquí abre sockets ni toca una base: `httpx.MockTransport` y `ConexionFalsa` registran lo que la
API les pide y responden lo que la prueba decide.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

import httpx
import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

import dobles_dominio as d
from jwt import PyJWK

from qtpillo_api.seguridad.jwt import JwksEstatico
from qtpillo_dominio.asistente import cargar_conocimiento
from qtpillo_dominio.identidad import Usuario

# ----------------------------------------------------------------------------- entorno de prueba

SUPABASE_URL = "http://127.0.0.1:54321"
ANON_KEY = "anon-de-prueba"
SERVICE_ROLE_KEY = "service-role-de-prueba"
CLAVE_RECIBOS_B64 = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="  # 32 bytes en base64 (solo pruebas)
ENTORNO_PRUEBA = {
    "SUPABASE_URL": SUPABASE_URL,
    "SUPABASE_ANON_KEY": ANON_KEY,
    "SUPABASE_SERVICE_ROLE_KEY": SERVICE_ROLE_KEY,
    "SUPABASE_API_DB_URL": "postgresql://qtpillo_api:clave@127.0.0.1:54322/postgres",
    "QTPILLO_API_RECIBO_CLAVE": CLAVE_RECIBOS_B64,
    "QTPILLO_API_CORS_ORIGENES": "http://localhost:4200,https://backoffice.qtpillo.test",
}
ORIGEN_PERMITIDO = "http://localhost:4200"
ORIGEN_AJENO = "https://otro.example.org"

# ----------------------------------------------------------------------------- JWT ES256

KID = "clave-prueba-1"
KID_AJENO = "clave-ajena-9"
_PRIVADA = ec.generate_private_key(ec.SECP256R1())
_PRIVADA_AJENA = ec.generate_private_key(ec.SECP256R1())
PEM_PRIVADA = _PRIVADA.private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
)
PEM_PRIVADA_AJENA = _PRIVADA_AJENA.private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
)
SECRETO_HS256 = "secreto-compartido-que-no-se-admite"


def _jwk(privada: ec.EllipticCurvePrivateKey, kid: str) -> dict[str, Any]:
    publico = jwt.algorithms.ECAlgorithm.to_jwk(privada.public_key(), as_dict=True)
    return {**publico, "kid": kid, "alg": "ES256", "use": "sig"}


JWKS = {"keys": [_jwk(_PRIVADA, KID)]}
EMISOR = f"{SUPABASE_URL}/auth/v1"


def token(
    uid: UUID = d.UID,
    *,
    anonimo: bool = False,
    role: str = "authenticated",
    aud: str | None = "authenticated",
    iss: str | None = EMISOR,
    exp: int | None = None,
    algoritmo: str = "ES256",
    kid: str = KID,
    clave: bytes | str = PEM_PRIVADA,
    extra: dict[str, Any] | None = None,
) -> str:
    ahora = int(time.time())
    claims: dict[str, Any] = {"sub": str(uid), "role": role, "iat": ahora, "exp": ahora + 3600 if exp is None else exp}
    if aud is not None:
        claims["aud"] = aud
    if iss is not None:
        claims["iss"] = iss
    if anonimo:
        claims["is_anonymous"] = True
    claims.update(extra or {})
    return jwt.encode(claims, clave, algorithm=algoritmo, headers={"kid": kid})


def bearer(valor: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {valor}"}


class JwksContador:
    """`ClienteJwks` que cuenta las resoluciones de clave: demuestra qué tokens nunca llegan al JWKS (ni a la red)."""

    def __init__(self, jwks: dict[str, Any] | None = None) -> None:
        self._real = JwksEstatico(jwks or JWKS)
        self.llamadas = 0

    def get_signing_key_from_jwt(self, token: str) -> PyJWK:
        self.llamadas += 1
        return self._real.get_signing_key_from_jwt(token)


def usuario(uid: UUID = d.UID, *, anonimo: bool = False) -> Usuario:
    return Usuario(uid=uid, anonimo=anonimo, jwt=token(uid, anonimo=anonimo), claims={"sub": str(uid), "role": "authenticated", "is_anonymous": anonimo})


# ----------------------------------------------------------------------------- asistente

#: Conocimiento de prueba del asistente (el real lo mantiene el contenido curado del dominio).
CONOCIMIENTO_MINIMO = cargar_conocimiento(Path(__file__).resolve().parents[3] / "packages/dominio/tests/fixtures/conocimiento_minimo.json")


@dataclass
class RolesFalsos:
    """`ConsultorRoles`: rol por uid (sin entrada → `None`); cuenta las consultas para probar la caché."""

    roles: dict[UUID, str] = field(default_factory=dict)
    llamadas: list[UUID] = field(default_factory=list)
    falla: bool = False

    def rol_de(self, usuario: Usuario) -> str | None:
        self.llamadas.append(usuario.uid)
        if self.falla:
            raise RuntimeError("base no disponible")
        return self.roles.get(usuario.uid)


@dataclass
class MotorGuionadoApi:
    """`MotorConversacional` de prueba: cada petición consume un guion de fragmentos (o excepciones)."""

    guiones: list[list[Any]] = field(default_factory=list)
    modelo: str = "innti-dev"
    peticiones: list[Any] = field(default_factory=list)

    def transmitir(self, peticion: Any):  # noqa: ANN201 — generador de FragmentoMotor
        self.peticiones.append(peticion)
        for paso in self.guiones.pop(0):
            if isinstance(paso, BaseException):
                raise paso
            yield paso


# ----------------------------------------------------------------------------- psycopg falso

Responder = Callable[[str, tuple[Any, ...] | None], Any]


class CursorFalso:
    def __init__(self, conexion: ConexionFalsa) -> None:
        self._conexion = conexion
        self._fila: Any = None

    def execute(self, sql: str, params: tuple[Any, ...] | None = None) -> None:
        self._conexion.actual.append((sql, params))
        self._fila = self._conexion.responder(sql, params)

    def fetchone(self) -> Any:
        return self._fila

    def __enter__(self) -> CursorFalso:
        return self

    def __exit__(self, *_: object) -> None:
        return None


@dataclass
class ConexionFalsa:
    """Imita `psycopg.Connection`: `with conexion:` confirma sin excepción y deshace con ella; luego cierra."""

    responder: Responder
    kwargs: dict[str, Any] = field(default_factory=dict)
    actual: list[tuple[str, tuple[Any, ...] | None]] = field(default_factory=list)
    transacciones: list[list[tuple[str, tuple[Any, ...] | None]]] = field(default_factory=list)
    estados: list[str] = field(default_factory=list)
    cerrada: bool = False

    def cursor(self) -> CursorFalso:
        return CursorFalso(self)

    def commit(self) -> None:
        self.estados.append("commit")
        self.transacciones.append(list(self.actual))
        self.actual = []

    def rollback(self) -> None:
        self.estados.append("rollback")
        self.transacciones.append(list(self.actual))
        self.actual = []

    def close(self) -> None:
        self.cerrada = True

    def __enter__(self) -> ConexionFalsa:
        return self

    def __exit__(self, tipo: object, *_: object) -> None:
        if tipo is None:
            self.commit()
        else:
            self.rollback()
        self.close()


def fabrica_conexiones(responder: Responder) -> tuple[Callable[..., ConexionFalsa], list[ConexionFalsa]]:
    conexiones: list[ConexionFalsa] = []

    def conectar(dsn: str, **kwargs: Any) -> ConexionFalsa:
        conexion = ConexionFalsa(responder, kwargs={"dsn": dsn, **kwargs})
        conexiones.append(conexion)
        return conexion

    return conectar, conexiones


def error_pg(sqlstate: str, mensaje: str):  # noqa: ANN201 — instancia de la clase psycopg del SQLSTATE
    import psycopg.errors

    return psycopg.errors.lookup(sqlstate)(mensaje)


# ----------------------------------------------------------------------------- transportes httpx


@dataclass
class Registro:
    """Peticiones que llegaron al transporte falso, en orden."""

    peticiones: list[httpx.Request] = field(default_factory=list)

    def rutas(self) -> list[str]:
        return [f"{p.method} {p.url.path}" for p in self.peticiones]


def transporte(manejador: Callable[[httpx.Request], httpx.Response], registro: Registro | None = None) -> httpx.MockTransport:
    reg = registro or Registro()

    def envolver(peticion: httpx.Request) -> httpx.Response:
        reg.peticiones.append(peticion)
        return manejador(peticion)

    mock = httpx.MockTransport(envolver)
    mock.registro = reg  # type: ignore[attr-defined]
    return mock


def cliente_http(manejador: Callable[[httpx.Request], httpx.Response]) -> tuple[httpx.Client, Registro]:
    registro = Registro()
    return httpx.Client(transport=transporte(manejador, registro)), registro


def respuesta_json(status: int, datos: Any) -> httpx.Response:
    return httpx.Response(status, content=json.dumps(datos).encode("utf-8"), headers={"Content-Type": "application/json"})


def cuerpo_json(peticion: httpx.Request) -> Any:
    return json.loads(peticion.content.decode("utf-8"))


__all__ = [
    "CONOCIMIENTO_MINIMO",
    "MotorGuionadoApi",
    "RolesFalsos",
    "ANON_KEY",
    "CLAVE_RECIBOS_B64",
    "EMISOR",
    "ENTORNO_PRUEBA",
    "JWKS",
    "KID",
    "KID_AJENO",
    "ORIGEN_AJENO",
    "ORIGEN_PERMITIDO",
    "PEM_PRIVADA",
    "PEM_PRIVADA_AJENA",
    "SECRETO_HS256",
    "SERVICE_ROLE_KEY",
    "SUPABASE_URL",
    "ConexionFalsa",
    "CursorFalso",
    "JwksContador",
    "Registro",
    "bearer",
    "cliente_http",
    "cuerpo_json",
    "error_pg",
    "fabrica_conexiones",
    "respuesta_json",
    "token",
    "transporte",
    "usuario",
]
