"""Demostración de entrega HTTP real (CA-avisos-envio-manual, T7).

Esta suite verifica la vía **real** de los adaptadores (`PublicadorHttp` con `httpx` sobre TCP) a través de la API,
contra un receptor HTTP alcanzable. NO usa el publicador mock in-process: el receptor es un servidor HTTP real en
loopback que registra la petición y las cabeceras `X-Qtpillo-*`.

Alcance declarado: acredita que la petición HTTP es efectiva y que la entrega recorre los adaptadores reales por la
API. **No** acredita interoperabilidad con el servicio externo SSDD/Dei. La demostración contra un destino `real`
desplegado (vía `.env.remota.local`) queda pendiente mientras no haya una URL alcanzable fuera del entorno local.

Marcada `integracion`: corre con `pytest -m integracion services/api/tests/test_demo_http_real.py`.
"""

from __future__ import annotations

import http.server
import json
import threading
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.composicion import crear_app
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt
from qtpillo_adaptadores.webhook_destino import PublicadorEnrutado, PublicadorHttp, PublicadorMock
from qtpillo_dominio.casos_uso.webhook_saliente import CABECERA_AVISO_ID, CABECERA_FIRMA, CABECERA_HASH, AvisoSaliente
from qtpillo_dominio.identidad import ClienteIntegracion

AVISO = UUID("22222222-2222-4222-8222-2222222222d1")


@dataclass
class ReceptorHttp:
    """Servidor HTTP real en loopback que registra cada petición recibida."""

    peticiones: list[dict[str, Any]] = field(default_factory=list)
    _servidor: http.server.ThreadingHTTPServer | None = None
    _hilo: threading.Thread | None = None

    def registrar(self, headers: Any, cuerpo: bytes) -> None:
        self.peticiones.append({"headers": dict(headers.items()), "cuerpo": cuerpo})

    def iniciar(self) -> str:
        receptor = self

        class Manejador(http.server.BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802
                largo = int(self.headers.get("Content-Length", 0))
                receptor.registrar(self.headers, self.rfile.read(largo))
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"recibido":true}')

            def log_message(self, *_: object) -> None:  # silencio
                return None

        servidor = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Manejador)
        hilo = threading.Thread(target=servidor.serve_forever, daemon=True)
        hilo.start()
        self._servidor, self._hilo = servidor, hilo
        return f"http://127.0.0.1:{servidor.server_address[1]}/v1/integracion/saliente/mock"

    def cerrar(self) -> None:
        if self._servidor is not None:
            self._servidor.shutdown()
            self._servidor.server_close()


def _aviso() -> AvisoSaliente:
    cuerpo = {
        "sobre": {"version": 1, "aviso_id": str(AVISO), "numero_expediente": "QTP-2026-000123",
                  "estado_notificado": "aprobado", "decidido_en": "2026-10-01T12:00:00+00:00"},
        "recomendacion": {"disponible": "no_disponible"},
        "decision": {"accion": "aprobar", "decidido_en": "2026-10-01T12:00:00+00:00"},
        "vehiculo": {"disponible": "no_disponible"},
        "integridad": {"evento_id": 1, "secuencia": 1, "hash": "a" * 64},
    }
    return AvisoSaliente(
        aviso_id=AVISO, reporte_id=d.REPORTE_ID, evento_id=1, numero_expediente="QTP-2026-000123",
        estado_notificado="aprobado", accion="aprobar", cuerpo=cuerpo, hash_cuerpo="c" * 64,
        firma_b64="ZmlybWE=", kid="custodia", huella="a" * 64, destino="real", url=None,
        resultado="pendiente", intentos=0,
    )


@dataclass
class AvisosDemoFalso:
    almacen: dict
    intervenciones: list = field(default_factory=list)
    config: dict = field(default_factory=dict)

    def aviso(self, aviso_id):  # noqa: ANN001
        return self.almacen.get(aviso_id)

    def configuracion(self):
        return dict(self.config)

    def registrar_intervencion_manual(self, aviso_id, lote_id, accion, actor_sub, actor_rol, ok, http_status, causa, error):  # noqa: ANN001
        self.intervenciones.append({"aviso_id": aviso_id, "ok": ok, "http_status": http_status, "causa": causa})

    def registrar_evento_masivo(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None

    def historial_aviso(self, aviso_id):  # noqa: ANN001
        return []

    def listar_avisos(self, **kwargs):  # noqa: ANN003
        return list(self.almacen.values())

    def conteos(self):
        return {"enviados": 0, "no_enviados": 0, "pendientes": 1}


def _app(config, mundo, *, avisos, publicador):  # noqa: ANN001
    base = mundo.adaptadores()
    adapt = replace(base, avisos=avisos, publicador=publicador)
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksEstatico(da.JWKS))
    return crear_app(config, adapt, verificador_jwt=verificador)


def _cabeceras() -> dict[str, str]:
    return {**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"}


def test_el_publicador_mock_no_es_evidencia_http() -> None:
    """El publicador mock in-process no toca la red: no puede presentarse como prueba de HTTP real."""
    publicador = PublicadorMock()
    assert not hasattr(publicador, "_cliente"), "el mock in-process no debe tener cliente HTTP"


def test_publicador_http_arma_las_cabeceras_del_aviso() -> None:
    """Contrato del adaptador real: cuerpo canónico + las tres cabeceras `X-Qtpillo-*` en el cable."""
    capturado: dict[str, Any] = {}

    def manejador(peticion: httpx.Request) -> httpx.Response:
        capturado["headers"] = dict(peticion.headers)
        capturado["cuerpo"] = peticion.content
        return httpx.Response(200, json={"recibido": True})

    # Sin DNS real: el nombre resuelve a una IP pública fija (la defensa de red exige destino público).
    publicador = PublicadorHttp(
        cliente=httpx.Client(transport=httpx.MockTransport(manejador)),
        resolver=lambda host, puerto, type=0: [(2, 1, 6, "", ("93.184.216.34", puerto))],  # noqa: A006
        hosts_permitidos=(),
    )
    ok, status, error = publicador.publicar(
        "https://destino.example/avisos",
        b'{"a":1}',
        aviso_id=str(AVISO), firma_b64="ZmlybWE=", kid="custodia", huella="a" * 64, hash_cuerpo="c" * 64,
    )
    assert (ok, status, error) == (True, 200, None)
    cabeceras = {clave.lower(): valor for clave, valor in capturado["headers"].items()}
    assert cabeceras[CABECERA_AVISO_ID.lower()] == str(AVISO)
    assert cabeceras[CABECERA_HASH.lower()] == "c" * 64
    assert cabeceras[CABECERA_FIRMA.lower()].startswith("ed25519 kid=custodia")


@pytest.mark.integracion
def test_demo_http_real_contra_receptor_alcanzable(config, mundo) -> None:  # noqa: ANN001
    """Entrega HTTP efectiva vía API y adaptadores reales contra un receptor real en loopback."""
    receptor = ReceptorHttp()
    url = receptor.iniciar()
    avisos = AvisosDemoFalso(almacen={AVISO: _aviso()}, config={"version": 1, "destino": "real", "url_real": url, "timeout_ms": 5000})
    publicador = PublicadorEnrutado(real=PublicadorHttp(permitir_loopback=True, hosts_permitidos=()), mock=PublicadorMock())
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset())
    mundo.roles.roles[d.UID] = "validador"
    try:
        with TestClient(app, raise_server_exceptions=False) as cliente:
            respuesta = cliente.post(f"/v1/integracion/avisos/{AVISO}/enviar", headers=_cabeceras())
    finally:
        receptor.cerrar()

    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["ok"] is True
    assert len(receptor.peticiones) == 1
    peticion = receptor.peticiones[0]
    assert peticion["headers"].get(CABECERA_AVISO_ID) == str(AVISO)
    assert peticion["headers"].get(CABECERA_FIRMA, "").startswith("ed25519 kid=custodia")
    assert peticion["headers"].get(CABECERA_HASH) == "c" * 64
    assert json.loads(peticion["cuerpo"]) == _aviso().cuerpo
    assert avisos.intervenciones[0]["http_status"] == 200


def test_la_demo_desplegada_requiere_url_remota() -> None:
    """Sin `QTPILLO_DEMO_HTTP_URL` no se puede acreditar la demo desplegada: queda pendiente, no se finge."""
    import os

    pendiente = os.environ.get("QTPILLO_DEMO_HTTP_URL") is None
    assert pendiente or Path("/Users/saez/Proyects/QTPillo-corpus/variables/.env.remota.local").exists()
