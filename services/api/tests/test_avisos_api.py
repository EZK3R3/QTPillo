"""Avisos salientes (CA-webhook-saliente-ssdd): hook post-decisión, destino mock y auditoría REST."""

from __future__ import annotations

import base64
import random
from dataclasses import dataclass, field, replace

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.composicion import crear_app
from qtpillo_api.dependencias import Adaptadores
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt
from qtpillo_dominio.identidad import ClienteIntegracion

NUMERO = "QTP-2026-000123"
RUTA_DECISION = f"/v1/reportes/{d.REPORTE_ID}/decisiones"
SOLICITUD = {"accion": "aprobar", "motivo": "Evidencia clara del vehiculo mal estacionado.", "codigo_confirmado": "C.02"}


@dataclass
class AvisosFalso:
    creados: list = field(default_factory=list)
    intentos: list = field(default_factory=list)
    resultados: list = field(default_factory=list)
    config: dict = field(default_factory=lambda: {"version": 1, "destino": "mock", "timeout_ms": 5000})

    def aviso_por_evento(self, reporte_id, evento_id):  # noqa: ANN001
        for aviso in self.creados:
            if aviso.reporte_id == reporte_id and aviso.evento_id == evento_id:
                return aviso
        return None

    def crear_aviso(self, aviso, *, firma):  # noqa: ANN001
        persistido = replace(
            aviso,
            firma_b64=None if firma is None else base64.b64encode(firma).decode("ascii"),
            huella=aviso.huella if firma is not None else None,
        )
        self.creados.append(persistido)
        return persistido

    def numero_por_reporte(self, reporte_id):  # noqa: ANN001
        return NUMERO

    def configuracion(self):
        return dict(self.config)

    def registrar_intento(self, aviso_id, http_status, ok, error):  # noqa: ANN001
        self.intentos.append((aviso_id, http_status, ok, error))

    def marcar_resultado(self, aviso_id, resultado):  # noqa: ANN001
        self.resultados.append((aviso_id, resultado))

    def listar_avisos(self, **kwargs):  # noqa: ANN003
        return list(self.creados)

    def conteos(self):
        return {"enviados": len(self.creados), "no_enviados": 0, "pendientes": 0}


@dataclass
class PublicadorFalso:
    entregas: list = field(default_factory=list)
    ok: bool = True

    def publicar(self, destino, url, cuerpo, **kwargs):  # noqa: ANN001, ANN003
        self.entregas.append((destino, url, cuerpo, kwargs))
        return (self.ok, 200 if self.ok else 500, None if self.ok else "destino_no_disponible")


@dataclass
class FirmadorAvisoFalso:
    huella: str = "b" * 64

    def kid(self):
        return "kid-1"

    def firmar(self, mensaje):
        return b"F" * 64


def _app(config, mundo, *, avisos, publicador, firmador):  # noqa: ANN001
    base = mundo.adaptadores()
    adapt = replace(base, avisos=avisos, publicador=publicador, firmador_aviso=firmador)
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksEstatico(da.JWKS))
    return crear_app(config, adapt, verificador_jwt=verificador)


def _expediente() -> dict:
    return {
        "clasificacion": {"codigo": "C.02", "literal": "Estacionar en zona prohibida", "confianza": 0.9},
        "score": {"score": 82, "decision_umbral": "aceptar"},
        "vehiculo": {"tipo": "carro", "placa": "ABC123", "placa_legible": True},
        "decision": {"accion": "aprobar", "codigo_confirmado": "C.02", "categoria_motivo": None},
    }


def test_hook_aprobado_crea_aviso_y_entrega(config, mundo) -> None:  # noqa: ANN001
    avisos, publicador = AvisosFalso(), PublicadorFalso()
    app = _app(config, mundo, avisos=avisos, publicador=publicador, firmador=FirmadorAvisoFalso())
    mundo.servicio.decision = d.decision_base("aprobado")
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    mundo.servicio.expediente_int = _expediente()
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(RUTA_DECISION, json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201, respuesta.text
    assert len(avisos.creados) == 1
    aviso = avisos.creados[0]
    assert aviso.estado_notificado == "aprobado" and aviso.accion == "aprobar"
    assert aviso.cuerpo["vehiculo"]["placa"] == "ABC123"
    assert aviso.cuerpo["recomendacion"]["codigo"] == "C.02"
    assert aviso.cuerpo["decision"]["codigo_confirmado"] == "C.02"
    assert publicador.entregas and publicador.entregas[0][0] == "mock"
    assert avisos.intentos and avisos.intentos[0][2] is True


def test_hook_estado_no_notificable_no_crea_aviso(config, mundo) -> None:  # noqa: ANN001
    avisos, publicador = AvisosFalso(), PublicadorFalso()
    app = _app(config, mundo, avisos=avisos, publicador=publicador, firmador=FirmadorAvisoFalso())
    mundo.servicio.decision = d.decision_base("devuelto")
    cuerpo = {"accion": "devolver", "motivo": "Faltan datos de ubicacion del vehiculo.", "categoria_motivo": "datos_incompletos"}
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(RUTA_DECISION, json=cuerpo, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201, respuesta.text
    assert avisos.creados == [] and publicador.entregas == []


def test_hook_sin_firmador_marca_no_enviado(config, mundo) -> None:  # noqa: ANN001
    avisos, publicador = AvisosFalso(), PublicadorFalso()
    app = _app(config, mundo, avisos=avisos, publicador=publicador, firmador=None)
    mundo.servicio.decision = d.decision_base("aprobado")
    mundo.servicio.claves[d.HUELLA_CLAVE] = d.CLAVE_FIRMA_ID
    mundo.servicio.expediente_int = _expediente()
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(RUTA_DECISION, json=SOLICITUD, headers=da.bearer(da.token()))
    assert respuesta.status_code == 201, respuesta.text
    assert avisos.creados and avisos.creados[0].firma_b64 is None
    assert avisos.resultados and avisos.resultados[0][1] == "no_enviado"
    assert publicador.entregas == []


def test_mock_aleatorio(monkeypatch, cliente: TestClient, mundo) -> None:  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset())
    cuerpo = {"sobre": {"version": 1, "aviso_id": "20000000-0000-4000-8000-000000000001",
                        "numero_expediente": NUMERO, "estado_notificado": "aprobado",
                        "decidido_en": "2026-10-01T12:30:00Z"},
              "recomendacion": {"disponible": "no_disponible"},
              "decision": {"accion": "aprobar", "decidido_en": "2026-10-01T12:29:00Z"},
              "vehiculo": {"disponible": "no_disponible"},
              "integridad": {"evento_id": 42, "secuencia": 7, "hash": "a" * 64}}
    cabeceras = {**da.bearer(d.API_KEY), "X-Qtpillo-Aviso-Id": "20000000-0000-4000-8000-000000000001",
                 "X-Qtpillo-Firma": "ed25519 kid=k huella=h sig=s", "X-Qtpillo-Hash-Cuerpo": "d" * 64}
    monkeypatch.setattr(random, "random", lambda: 0.1)
    assert cliente.post("/v1/integracion/saliente/mock", json=cuerpo, headers=cabeceras).status_code == 200
    monkeypatch.setattr(random, "random", lambda: 0.9)
    fallo = cliente.post("/v1/integracion/saliente/mock", json=cuerpo, headers=cabeceras)
    assert fallo.status_code == 500 and fallo.json()["code"] == "destino_no_disponible"
    # Sin cabeceras del aviso se rechaza antes de sortear.
    sin_cabeceras = cliente.post("/v1/integracion/saliente/mock", json=cuerpo, headers=da.bearer(d.API_KEY))
    assert sin_cabeceras.status_code == 422


def test_auditoria_requiere_validador(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosFalso()
    app = _app(config, mundo, avisos=avisos, publicador=PublicadorFalso(), firmador=FirmadorAvisoFalso())
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset({"expedientes:leer"}))
    mundo.roles.roles[d.UID] = "validador"
    with TestClient(app, raise_server_exceptions=False) as cliente:
        solo_api_key = cliente.get("/v1/integracion/avisos", headers=da.bearer(d.API_KEY))
        assert solo_api_key.status_code == 403 and solo_api_key.json()["code"] == "validador_invalido"
        con_validador = cliente.get(
            "/v1/integracion/avisos", headers={**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"}
        )
        assert con_validador.status_code == 200
        conteos = cliente.get(
            "/v1/integracion/avisos/conteos", headers={**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"}
        )
        assert conteos.status_code == 200 and set(conteos.json()) == {"enviados", "no_enviados", "pendientes"}