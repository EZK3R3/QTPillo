"""Adaptadores del aviso saliente: publicadores, firma detached y repositorio (dobles, sin red ni base)."""

from __future__ import annotations

import base64
import random
import socket
import threading
import time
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
    entrega_no_intentada,
    firma_b64,
    hosts_permitidos_de_entorno,
    ip_publica,
)

IP_PUBLICA = "93.184.216.34"


def resolver_a(*ips: str):
    """`getaddrinfo` simulado: el nombre resuelve a `ips` (sin DNS real)."""
    vistos: list[str] = []

    def resolver(host, puerto, type=0):  # noqa: A002 — firma de socket.getaddrinfo
        vistos.append(host)
        return [(socket.AF_INET6 if ":" in ip else socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, puerto))
                for ip in ips]

    resolver.vistos = vistos  # type: ignore[attr-defined]
    return resolver


def publicador_con(handler, **opciones) -> PublicadorHttp:
    opciones.setdefault("resolver", resolver_a(IP_PUBLICA))
    opciones.setdefault("hosts_permitidos", ())
    return PublicadorHttp(transporte=httpx.MockTransport(handler), **opciones)


ARGS = dict(aviso_id="20000000-0000-4000-8000-000000000001", firma_b64="c2ln", kid="kid-1", huella="b" * 64,
            hash_cuerpo="d" * 64)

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

    publicador = PublicadorHttp(
        cliente=httpx.Client(transport=httpx.MockTransport(handler)), resolver=resolver_a(IP_PUBLICA),
        hosts_permitidos=(),
    )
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

    publicador = publicador_con(timeout)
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
        real=publicador_con(handler),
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


# ----------------------------------------------------------------------------- defensa de red del publicador real


def test_conecta_a_la_ip_validada_con_host_y_sni_del_nombre():
    visto = {}

    def handler(request: httpx.Request) -> httpx.Response:
        visto["url"] = str(request.url)
        visto["host"] = request.headers["host"]
        visto["sni"] = request.extensions.get("sni_hostname")
        return httpx.Response(204)

    resolver = resolver_a(IP_PUBLICA)
    publicador = publicador_con(handler, resolver=resolver)
    assert publicador.publicar("https://ssdd.example:8443/hook?x=1", CUERPO, **ARGS) == (True, 204, None)
    assert visto == {"url": f"https://{IP_PUBLICA}:8443/hook?x=1", "host": "ssdd.example", "sni": "ssdd.example"}
    assert resolver.vistos == ["ssdd.example"]


@pytest.mark.parametrize("url", [
    "http://ssdd.example/hook",
    "https://127.0.0.1/hook",
    "https://localhost/hook",
    "https://10.0.0.5/hook",
    "https://172.16.0.1/hook",
    "https://192.168.1.10/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://100.64.0.1/hook",
    "https://0.0.0.0/hook",
    "https://224.0.0.1/hook",
    "https://240.0.0.1/hook",
    "https://[::1]/hook",
    "https://[fe80::1]/hook",
    "https://[fc00::1]/hook",
    "https://[ff02::1]/hook",
    "https://[::ffff:127.0.0.1]/hook",
    "https://[::ffff:10.0.0.1]/hook",
    "https://[fec0::1]/hook",
    "https://[64:ff9b::7f00:1]/hook",
    "https://[::7f00:1]/hook",
    "https://[2002:7f00:1::1]/hook",
    "https://[2001:0:4136:e378:8000:63bf:80ff:fffe]/hook",
    "https://user:pw@ssdd.example/hook",
    "https://ssdd.example:99999/hook",
    "ftp://ssdd.example/hook",
])
def test_destinos_no_publicos_o_mal_formados_no_tocan_la_red(url):
    llamadas = []
    publicador = publicador_con(lambda r: llamadas.append(r) or httpx.Response(200))
    ok, status, error = publicador.publicar(url, CUERPO, **ARGS)
    assert (ok, status) == (False, None)
    assert error in {"url_insegura", "destino_prohibido"}
    assert llamadas == []


@pytest.mark.parametrize("ips", [("10.1.2.3",), ("169.254.169.254",), (IP_PUBLICA, "192.168.0.7"), ("::ffff:127.0.0.1",)])
def test_un_nombre_que_resuelve_a_una_direccion_no_publica_se_rechaza(ips):
    llamadas = []
    publicador = publicador_con(lambda r: llamadas.append(r) or httpx.Response(200), resolver=resolver_a(*ips))
    assert publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS) == (False, None, "destino_prohibido")
    assert llamadas == []


def test_dns_que_falla_es_dns_invalido():
    def falla(*_a, **_k):
        raise socket.gaierror("no resuelve")

    publicador = publicador_con(lambda r: httpx.Response(200), resolver=falla)
    assert publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS) == (False, None, "dns_invalido")


def test_lista_de_hosts_permitidos(monkeypatch):
    monkeypatch.setenv("QTPILLO_WEBHOOK_HOSTS_PERMITIDOS", " SSDD.example , dei.example.")
    assert hosts_permitidos_de_entorno() == frozenset({"ssdd.example", "dei.example"})
    llamadas = []
    publicador = PublicadorHttp(transporte=httpx.MockTransport(lambda r: llamadas.append(r) or httpx.Response(200)),
                                resolver=resolver_a(IP_PUBLICA))
    assert publicador.publicar("https://otro.example/hook", CUERPO, **ARGS) == (False, None, "destino_no_permitido")
    assert publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS) == (True, 200, None)
    assert len(llamadas) == 1


def test_no_sigue_redirecciones():
    llamadas = []

    def handler(request: httpx.Request) -> httpx.Response:
        llamadas.append(str(request.url))
        return httpx.Response(302, headers={"Location": "http://169.254.169.254/latest/meta-data"})

    assert publicador_con(handler).publicar("https://ssdd.example/hook", CUERPO, **ARGS) == (
        False, 302, "destino_no_disponible"
    )
    assert len(llamadas) == 1


def test_respuesta_mayor_que_el_tope_se_corta():
    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * (64 * 1024 + 1))

    assert publicador_con(handler).publicar("https://ssdd.example/hook", CUERPO, **ARGS) == (
        False, 200, "respuesta_excede_limite"
    )


class _Goteo(httpx.SyncByteStream):
    """Cuerpo que entrega un byte cada `pausa` segundos durante `total` trozos."""

    def __init__(self, pausa: float, total: int) -> None:
        self.pausa = pausa
        self.total = total

    def __iter__(self):
        for _ in range(self.total):
            time.sleep(self.pausa)
            yield b"x"


def test_destino_que_gotea_no_retiene_mas_que_el_plazo_total():
    publicador = publicador_con(lambda _: httpx.Response(200, stream=_Goteo(0.1, 50)), timeout_ms=400)
    inicio = time.monotonic()
    resultado = publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS)
    transcurrido = time.monotonic() - inicio
    assert resultado == (False, None, "timeout")
    assert transcurrido < 1.0


def test_cabeceras_que_no_llegan_no_retienen_mas_que_el_plazo_total():
    liberar = threading.Event()

    def handler(_: httpx.Request) -> httpx.Response:
        liberar.wait(5)
        return httpx.Response(200)

    publicador = publicador_con(handler, timeout_ms=300)
    inicio = time.monotonic()
    try:
        assert publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS) == (False, None, "timeout")
        assert time.monotonic() - inicio < 1.0
    finally:
        liberar.set()


def test_entregas_en_curso_acotadas():
    liberar = threading.Event()
    dentro = threading.Event()

    def handler(_: httpx.Request) -> httpx.Response:
        dentro.set()
        liberar.wait(5)
        return httpx.Response(200)

    publicador = publicador_con(handler, timeout_ms=300, max_en_curso=1)
    primera = threading.Thread(target=lambda: publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS))
    primera.start()
    try:
        assert dentro.wait(2)
        resultado = publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS)
        assert resultado == (False, None, "destino_ocupado")
        # Sin turno la entrega no se intentó: quien publica no debe consumir un intento automático.
        assert entrega_no_intentada(resultado[2]) is True
        assert entrega_no_intentada("timeout") is False
    finally:
        liberar.set()
        primera.join(5)


def test_loopback_solo_si_se_permite_explicitamente():
    llamadas = []
    handler = lambda r: llamadas.append(str(r.url)) or httpx.Response(200)  # noqa: E731
    assert publicador_con(handler).publicar("http://127.0.0.1:8765/hook", CUERPO, **ARGS) == (
        False, None, "url_insegura"
    )
    assert publicador_con(handler, permitir_loopback=True).publicar("http://127.0.0.1:8765/hook", CUERPO, **ARGS) == (
        True, 200, None
    )
    assert llamadas == ["http://127.0.0.1:8765/hook"]



@pytest.mark.parametrize("ip", [
    "fec0::1",                     # site-local (Python lo marca global)
    "64:ff9b::7f00:1",             # NAT64 hacia loopback
    "64:ff9b::a00:1",              # NAT64 hacia red privada
    "::7f00:1",                    # IPv4 compatible hacia loopback
    "2002:a00:1::1",               # 6to4 hacia red privada
    "2001:0:4136:e378:8000:63bf:80ff:fffe",  # Teredo con cliente en loopback
])
def test_ipv6_que_transporta_una_ipv4_no_publica_se_rechaza(ip):
    with pytest.raises(Exception) as excinfo:
        ip_publica(ip)
    assert getattr(excinfo.value, "codigo", None) == "destino_prohibido"


def test_ipv6_publica_se_admite():
    assert ip_publica("2606:4700::1111") == "2606:4700::1111"


def test_la_resolucion_dns_cuenta_en_el_plazo_total():
    def lento(host, puerto, type=0):  # noqa: A002
        time.sleep(2)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (IP_PUBLICA, puerto))]

    llamadas = []
    publicador = publicador_con(lambda r: llamadas.append(r) or httpx.Response(200), resolver=lento, timeout_ms=300)
    inicio = time.monotonic()
    assert publicador.publicar("https://ssdd.example/hook", CUERPO, **ARGS) == (False, None, "timeout")
    assert time.monotonic() - inicio < 1.0
    assert llamadas == []
