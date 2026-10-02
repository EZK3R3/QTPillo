"""`VerificadorJwt`: un JWKS que no responde es una dependencia caída (`autenticacion_no_disponible`), no un token
inválido; un JSON que agota la recursión es `token_invalido`. Con `PyJWKClient` real contra un puerto cerrado."""

from __future__ import annotations

import base64

import jwt
import pytest

from qtpillo_adaptadores.jwt import CODE_AUTENTICACION_NO_DISPONIBLE, VerificadorJwt
from qtpillo_dominio.errores import ErrorDominio

EMISOR = "http://127.0.0.1:54321/auth/v1"
TOKEN = "eyJhbGciOiJFUzI1NiIsImtpZCI6ImsxIn0.e30.c2ln"  # gitleaks:allow (JWT sintético; la prueba fija su forma)


class JwksQueFalla:
    def __init__(self, error: BaseException) -> None:
        self._error = error

    def get_signing_key_from_jwt(self, token: str):  # noqa: ANN201
        raise self._error


def verificador(jwks) -> VerificadorJwt:  # noqa: ANN001
    return VerificadorJwt(emisor=EMISOR, algoritmos=["ES256"], jwks=jwks)


def test_jwks_sin_conexion_es_dependencia_y_no_token_invalido() -> None:
    with pytest.raises(ErrorDominio) as exc:
        verificador(JwksQueFalla(jwt.PyJWKClientConnectionError("Fail to fetch data"))).verificar(TOKEN)
    assert (exc.value.code, exc.value.tipo) == (CODE_AUTENTICACION_NO_DISPONIBLE, "dependencia")
    assert "fetch" not in str(exc.value.detalle)


def test_pyjwkclient_real_contra_un_puerto_cerrado_es_dependencia() -> None:
    cliente = jwt.PyJWKClient("http://127.0.0.1:9/auth/v1/.well-known/jwks.json", timeout=1)
    with pytest.raises(ErrorDominio) as exc:
        verificador(cliente).verificar(TOKEN)
    assert exc.value.code == CODE_AUTENTICACION_NO_DISPONIBLE


@pytest.mark.parametrize(
    "error", [RecursionError("maximum recursion depth exceeded"), jwt.PyJWKClientError("kid desconocido")]
)
def test_recursion_o_clave_desconocida_es_token_invalido(error: BaseException) -> None:
    with pytest.raises(ErrorDominio) as exc:
        verificador(JwksQueFalla(error)).verificar(TOKEN)
    assert (exc.value.code, exc.value.tipo) == ("token_invalido", "no_autenticado")


def test_una_cabecera_muy_anidada_es_token_invalido() -> None:
    from cryptography.hazmat.primitives.asymmetric import ec

    from qtpillo_adaptadores.jwt import JwksEstatico

    publica = jwt.algorithms.ECAlgorithm.to_jwk(ec.generate_private_key(ec.SECP256R1()).public_key(), as_dict=True)
    jwks = JwksEstatico({"keys": [{**publica, "kid": "k1", "alg": "ES256", "use": "sig"}]})
    anidado = base64.urlsafe_b64encode(b"[" * 1500).rstrip(b"=").decode()
    with pytest.raises(ErrorDominio) as exc:
        verificador(jwks).verificar(f"{anidado}.e30.c2ln")
    assert exc.value.code == "token_invalido"
