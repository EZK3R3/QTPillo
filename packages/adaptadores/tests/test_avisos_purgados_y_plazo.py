"""Aviso purgado con `hash_cuerpo` NULL → `None` (nunca el texto "None"); y el hilo de entrega no envía nada si el plazo
total ya venció cuando termina de resolver el destino."""

from __future__ import annotations

import socket
import time
from contextlib import contextmanager
from typing import Any
from uuid import UUID

import httpx

from qtpillo_adaptadores.avisos_postgres import SQL_POR_ID, RepositorioAvisosPostgres
from qtpillo_adaptadores.webhook_destino import PublicadorHttp

AVISO = UUID("20000000-0000-4000-8000-000000000001")
IP_PUBLICA = "93.184.216.34"


def fila_purgada() -> dict[str, object]:
    return {
        "aviso_id": str(AVISO), "reporte_id": "22222222-2222-4222-8222-222222222222", "evento_id": 42,
        "numero_expediente": "QTP-2026-000123", "estado_notificado": "aprobado", "accion": "aprobar", "cuerpo": {},
        "hash_cuerpo": None, "firma_b64": None, "kid": "custodia", "huella": None, "destino": "mock", "url": None,
        "resultado": "no_enviado", "intentos": 3, "proximo_intento_en": None, "ultimo_error": None,
        "actualizado_en": "2026-10-01T12:00:00+00:00",
    }


class CursorFalso:
    def __init__(self) -> None:
        self._fila: Any = None

    def execute(self, sql: str, params: Any = None) -> None:
        self._fila = (fila_purgada(),) if sql == SQL_POR_ID else None

    def fetchone(self) -> Any:
        return self._fila

    def __enter__(self) -> CursorFalso:
        return self

    def __exit__(self, *_: object) -> None:
        return None


class ConexionFalsa:
    def cursor(self) -> CursorFalso:
        return CursorFalso()


@contextmanager
def conexion():  # noqa: ANN201
    yield ConexionFalsa()


def test_el_hash_nulo_de_un_aviso_purgado_es_none() -> None:
    repo = RepositorioAvisosPostgres("postgresql://qtpillo_api:x@127.0.0.1:54322/postgres", conexiones=conexion)
    aviso = repo.aviso(AVISO)
    assert aviso is not None and aviso.hash_cuerpo is None
    assert aviso.huella is None and aviso.firma_b64 is None


def test_el_hilo_no_envia_si_el_plazo_vencio_mientras_resolvia() -> None:
    def lento(host, puerto, type=0):  # noqa: A002, ANN001, ANN202
        time.sleep(0.6)
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (IP_PUBLICA, puerto))]

    llamadas: list[httpx.Request] = []
    transporte = httpx.MockTransport(lambda r: llamadas.append(r) or httpx.Response(200))

    class ClienteQueNoSeCierra(httpx.Client):
        """Aísla la comprobación del plazo: el cierre del cliente desde el hilo principal no basta para cortar un envío
        que ya empezó, así que aquí no corta nada."""

        def close(self) -> None:
            return None

    class PublicadorSinCierre(PublicadorHttp):
        def _cliente(self) -> httpx.Client:
            return ClienteQueNoSeCierra(transport=transporte)

    publicador = PublicadorSinCierre(transporte=transporte, resolver=lento, hosts_permitidos=(), timeout_ms=200)
    args = dict(aviso_id=str(AVISO), firma_b64="c2ln", kid="kid-1", huella="b" * 64, hash_cuerpo="d" * 64)
    assert publicador.publicar("https://ssdd.example/hook", b"{}", **args) == (False, None, "timeout")
    time.sleep(1.0)  # el hilo de entrega termina de resolver después del plazo
    assert llamadas == [], "una entrega dada por vencida no sale después"
