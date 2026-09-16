"""E7 — JWT con JWKS ES256 (`aud`, `iss`, `exp`, algoritmo) y api key `qtp_`: todo rechazo es 401 `problema.v1`.

A-05: `usuario_actual` aplica los topes de `extraer_bearer` (4096 bytes, tres segmentos, esquema Bearer) antes de
resolver la clave, así que un token fuera de forma nunca llega al JWKS.
"""

from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.seguridad.api_key import extraer_api_key
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt, extraer_bearer
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import AccesoEvidencia

RUTA_PROTEGIDA = f"/v1/evidencias/{d.EVIDENCIA_ID}/url"


def problema_401(respuesta) -> dict:  # noqa: ANN001
    assert respuesta.status_code == 401, respuesta.text
    assert respuesta.headers["content-type"].startswith("application/problem+json")
    assert respuesta.headers.get("www-authenticate") == "Bearer"
    cuerpo = respuesta.json()
    assert cuerpo["code"] == "token_invalido" and cuerpo["status"] == 401
    return cuerpo


def test_sin_cabecera_authorization_es_401(cliente: TestClient) -> None:
    problema_401(cliente.get(RUTA_PROTEGIDA))


@pytest.mark.parametrize("cabecera", ["Basic abc", "Bearer", "Bearer a.b", "Token x.y.z"])
def test_esquemas_o_formas_extranas_son_401(cliente: TestClient, cabecera: str) -> None:
    problema_401(cliente.get(RUTA_PROTEGIDA, headers={"Authorization": cabecera}))


@pytest.mark.parametrize(
    "token",
    [
        pytest.param(da.token(algoritmo="HS256", clave=da.SECRETO_HS256), id="hs256-secreto-compartido"),
        pytest.param(da.token(clave=da.PEM_PRIVADA_AJENA), id="firma-de-otra-clave"),
        pytest.param(da.token(kid=da.KID_AJENO), id="kid-desconocido"),
        pytest.param(da.token(aud="anon"), id="aud-incorrecta"),
        pytest.param(da.token(aud=None), id="sin-aud"),
        pytest.param(da.token(iss="https://otro.supabase.co/auth/v1"), id="iss-incorrecto"),
        pytest.param(da.token(iss=None), id="sin-iss"),
        pytest.param(da.token(exp=int(time.time()) - 120), id="expirado"),
        pytest.param(da.token(role="service_role"), id="role-no-authenticated"),
        pytest.param(da.token(extra={"sub": "no-es-uuid"}), id="sub-no-uuid"),
        pytest.param("a.b.c", id="basura"),
    ],
)
def test_tokens_invalidos_son_401_sin_eco_del_token(cliente: TestClient, token: str) -> None:
    respuesta = cliente.get(RUTA_PROTEGIDA, headers=da.bearer(token))
    cuerpo = problema_401(respuesta)
    assert token not in respuesta.text and "traceback" not in respuesta.text.lower()
    assert "detail" not in cuerpo or "eyJ" not in cuerpo["detail"]


@pytest.mark.parametrize(
    "token",
    [
        pytest.param("a.b." + "c" * 5000, id="5000-bytes"),
        pytest.param("a.b.c.d", id="tres-puntos"),
        pytest.param("a.b", id="un-punto"),
        pytest.param("eyJ" + "x" * 4094 + ".p.s", id="4097-bytes-justo-encima"),
    ],
)
def test_tokens_fuera_de_forma_son_401_sin_consultar_el_jwks(cliente_contando_jwks: TestClient, jwks_contador, token: str) -> None:  # noqa: ANN001
    respuesta = cliente_contando_jwks.get(RUTA_PROTEGIDA, headers=da.bearer(token))
    problema_401(respuesta)
    assert token not in respuesta.text
    assert jwks_contador.llamadas == 0


@pytest.mark.parametrize("ruta", [RUTA_PROTEGIDA, f"/v1/reportes/{d.REPORTE_ID}/decisiones", "/v1/reportes"])
def test_el_tope_del_bearer_aplica_en_toda_ruta_con_jwt(cliente_contando_jwks: TestClient, jwks_contador, ruta: str) -> None:  # noqa: ANN001
    metodo = cliente_contando_jwks.get if ruta == RUTA_PROTEGIDA else cliente_contando_jwks.post
    problema_401(metodo(ruta, headers=da.bearer("a.b." + "c" * 5000)))
    assert jwks_contador.llamadas == 0


def test_un_token_bien_formado_si_llega_al_jwks_una_vez(cliente_contando_jwks: TestClient, jwks_contador, mundo) -> None:  # noqa: ANN001
    mundo.repo.acceso = AccesoEvidencia(bucket="evidencias-derivadas", ruta_storage=f"{d.EVIDENCIA_ID}/{d.EVIDENCIA_ID}_redactada.jpg", ttl_segundos=300)
    respuesta = cliente_contando_jwks.get(RUTA_PROTEGIDA, headers=da.bearer(da.token()))
    assert respuesta.status_code == 200, respuesta.text
    assert jwks_contador.llamadas == 1


def test_un_token_a_punto_de_expirar_pasa_por_el_margen(verificador_jwt: VerificadorJwt) -> None:
    usuario = verificador_jwt.verificar(da.token(exp=int(time.time()) - 10))
    assert usuario.uid == d.UID and usuario.anonimo is False


def test_los_claims_minimos_que_llegan_a_la_base(verificador_jwt: VerificadorJwt) -> None:
    usuario = verificador_jwt.verificar(da.token(d.OTRO_UID, anonimo=True, extra={"email": "persona@example.org"}))
    assert usuario.uid == d.OTRO_UID and usuario.anonimo is True
    assert set(usuario.claims) == {"sub", "role", "aud", "exp", "is_anonymous"}
    assert usuario.claims["role"] == "authenticated" and usuario.claims["is_anonymous"] is True
    assert "email" not in usuario.claims
    assert "eyJ" not in repr(usuario)


def test_is_anonymous_no_booleano_se_rechaza(verificador_jwt: VerificadorJwt) -> None:
    with pytest.raises(ErrorDominio) as exc:
        verificador_jwt.verificar(da.token(extra={"is_anonymous": "true"}))
    assert exc.value.code == "token_invalido"


def test_el_verificador_solo_admite_los_algoritmos_configurados() -> None:
    verificador = VerificadorJwt(emisor=da.EMISOR, algoritmos=("RS256",), jwks=JwksEstatico(da.JWKS))
    with pytest.raises(ErrorDominio):
        verificador.verificar(da.token())


def test_extraer_bearer_y_api_key() -> None:
    assert extraer_bearer("Bearer a.b.c") == "a.b.c"
    assert extraer_bearer("bearer   a.b.c ") == "a.b.c"
    for invalido in (None, "", "Bearer", "Basic a.b.c", "Bearer a.b", "Bearer " + "x" * 5000):
        with pytest.raises(ErrorDominio):
            extraer_bearer(invalido)
    assert extraer_api_key(f"Bearer {d.API_KEY}") == d.API_KEY
    for invalido in (None, "Bearer qtp_corta", f"Basic {d.API_KEY}", "Bearer " + "0f" * 32, f"Bearer {d.API_KEY.upper()}"):
        with pytest.raises(ErrorDominio) as exc:
            extraer_api_key(invalido)
        assert exc.value.code == "api_key_invalida"
