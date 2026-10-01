"""Adaptadores del aviso saliente: publicadores, firma detached y repositorio (dobles, sin red ni base)."""

from __future__ import annotations

import base64
import random
from datetime import UTC, datetime
from uuid import uuid4

import httpx
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from qtpillo_dominio.casos_uso.webhook_saliente import CABECERA_AVISO_ID, CABECERA_FIRMA, CABECERA_HASH

from qtpillo_adaptadores.firma import FirmadorEd25519
from qtpillo_adaptadores.webhook_destino import (
    FirmadorAvisoEd25519,
    PublicadorEnrutado,
    PublicadorHttp,
    PublicadorMock,
    firma_b64,
)

CUERPO = (
    b'{"decision":{"accion":"aprobar","decidido_en":"2026-10-01T12:29:00Z"},'
    b'"integridad":{"evento_id":42,"hash":"' + b"a" * 64 + b'","secuencia":7},'
    b'"recomendacion":{"disponible":"no_disponible"},'
    b'"sobre":{"aviso_id":"20000000-0000-4000-8000-000000000001","decidido_en":"2026-10-01T12:30:00Z",'
    b'"estado_notificado":"aprobado","numero_expediente":"QTP-2026-000123","version":1},'
    b'"vehiculo":{"disponible":"no_disponible"}}'
)


def _firmador():
    privada = Ed25519PrivateKey.generate()
    return FirmadorAvisoEd25519(FirmadorEd25519(privada), "kid-1")


def test_firmador_aviso_firma_verificable_y_reutiliza_huella():
    firmador = _firmador()
    mensaje = b"qtpillo.webhook.v1:" + b"x" * 32
    firma = firmador.firmar(mensaje)
    assert len(firma) == 64
    assert firmador.kid() == "kid-1"
    assert firmador.huella == firmador._firmador.huella  # type: ignore[attr-defined]
    # La firma detached se codifica en base64 solo al entregar/persistir.
    assert base64.b64decode(firma_b64(firma)) == firma
    assert firma_b64(None) is None


def test_publicador_http_envia_cabeceras_y_cuerpo_canonico():
    visto = {}

    def handler(request: httpx.Request) -> httpx.Response:
        visto["headers"] = dict(request.headers)
        visto["body"] = request.read()
        return httpx.Response(200, json={"recibido": True})

    publicador = PublicadorHttp(cliente=httpx.Client(transport=httpx.MockTransport(handler)))
    ok, status, error = publicador.publicar(
        "https://ssdd.example/hook", CUERPO,
        aviso_id="20000000-0000-4000-8000-000000000001", firma_b64="c2ln", kid="kid-1",
        huella="b" * 64, hash_cuerpo="d" * 64,
    )
    assert (ok, status, error) == (True, 200, None)
    assert visto["body"] == CUERPO
    assert visto["headers"][CABECERA_AVISO_ID.lower()] == "20000000-0000-4000-8000-000000000001"
    assert visto["headers"][CABECERA_HASH.lower()] == "d" * 64
    assert visto["headers"][CABECERA_FIRMA.lower()] == f"ed25519 kid=kid-1 huella={'b' * 64} sig=c2ln"


def test_publicador_http_timeout_y_url_insegura():
    def timeout(_: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("agotado")

    publicador = PublicadorHttp(cliente=httpx.Client(transport=httpx.MockTransport(timeout)))
    assert publicador.publicar(
        "https://ssdd.example/hook", CUERPO, aviso_id="a", firma_b64="c2ln", kid="k", huella="b" * 64,
        hash_cuerpo="d" * 64,
    ) == (False, None, "timeout")
    # http:// fuera de loopback se rechaza antes de tocar la red.
    assert publicador.publicar(
        "http://ssdd.example/hook", CUERPO, aviso_id="a", firma_b64="c2ln", kid="k", huella="b" * 64,
        hash_cuerpo="d" * 64,
    ) == (False, None, "url_insegura")


def test_publicador_mock_aleatorio_determinista_y_sin_fallback():
    exitoso = PublicadorMock(rng=random.Random(1))
    fallido = PublicadorMock(rng=random.Random(2))
    args = dict(aviso_id="a", firma_b64="c2ln", kid="k", huella="b" * 64, hash_cuerpo="d" * 64)
    a = exitoso.publicar("", CUERPO, **args)
    b = fallido.publicar("", CUERPO, **args)
    assert a[0] is True and a[1] == 200
    assert b == (False, 500, "destino_no_disponible")
    # Cuerpo inválido o cabeceras faltantes se rechazan antes de sortear.
    assert PublicadorMock(rng=random.Random(1)).publicar("", b"{}", **args) == (False, 422, "contrato_invalido")
    assert PublicadorMock(rng=random.Random(1)).publicar("", CUERPO, **{**args, "firma_b64": ""}) == (
        False, 422, "cabeceras_incompletas"
    )


def test_enrutado_no_redirige_al_real_cuando_el_mock_falla():
    reales = []

    def handler(_: httpx.Request) -> httpx.Response:
        reales.append(1)
        return httpx.Response(200, json={"recibido": True})

    enrutado = PublicadorEnrutado(
        real=PublicadorHttp(cliente=httpx.Client(transport=httpx.MockTransport(handler))),
        mock=PublicadorMock(rng=random.Random(2)),
    )
    args = dict(aviso_id="a", firma_b64="c2ln", kid="k", huella="b" * 64, hash_cuerpo="d" * 64)
    assert enrutado.publicar("mock", "https://ssdd.example/hook", CUERPO, **args) == (
        False, 500, "destino_no_disponible"
    )
    assert reales == []


def _clave_publica_base64(firmador: FirmadorAvisoEd25519) -> str:
    privada: Ed25519PrivateKey = firmador._firmador._privada  # type: ignore[attr-defined]
    publica = privada.public_key()
    return base64.b64encode(
        publica.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    ).decode("ascii")


def test_firma_detached_verifica_con_clave_publica():
    firmador = _firmador()
    mensaje = b"qtpillo.webhook.v1:" + b"y" * 32
    firma = firmador.firmar(mensaje)
    publica = Ed25519PrivateKey  # placeholder type
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    bytes_publica = base64.b64decode(_clave_publica_base64(firmador))
    clave = Ed25519PublicKey.from_public_bytes(bytes_publica)
    clave.verify(firma, mensaje)  # no lanza = firma válida