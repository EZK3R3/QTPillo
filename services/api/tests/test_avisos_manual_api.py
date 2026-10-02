"""Vía manual de avisos (CA-avisos-envio-manual, T3): envío individual, masivo confirmado, reintento y autorización."""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.composicion import crear_app
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt
from qtpillo_dominio.casos_uso.webhook_saliente import AvisoSaliente
from qtpillo_dominio.identidad import ClienteIntegracion

AVISO = UUID("22222222-2222-4222-8222-222222222201")
AVISO2 = UUID("22222222-2222-4222-8222-222222222202")
AVISO_ENVIADO = UUID("22222222-2222-4222-8222-222222222203")


def _aviso(
    aviso_id: UUID = AVISO,
    *,
    resultado: str = "pendiente",
    intentos: int = 0,
    firma_b64: str | None = "ZmlybWE=",
    ultimo_error: str | None = None,
) -> AvisoSaliente:
    return AvisoSaliente(
        aviso_id=aviso_id,
        reporte_id=d.REPORTE_ID,
        evento_id=1,
        numero_expediente="QTP-2026-000123",
        estado_notificado="aprobado",
        accion="aprobar",
        cuerpo={
            "sobre": {"version": 1, "aviso_id": str(aviso_id), "numero_expediente": "QTP-2026-000123",
                      "estado_notificado": "aprobado", "decidido_en": "2026-10-01T12:00:00+00:00"},
            "recomendacion": {"disponible": "no_disponible"},
            "decision": {"accion": "aprobar", "decidido_en": "2026-10-01T12:00:00+00:00"},
            "vehiculo": {"disponible": "no_disponible"},
            "integridad": {"evento_id": 1, "secuencia": 1, "hash": "a" * 64},
        },
        hash_cuerpo="c" * 64,
        firma_b64=firma_b64,
        kid="custodia",
        huella="a" * 64,
        destino="mock",
        url=None,
        resultado=resultado,
        intentos=intentos,
        ultimo_error=ultimo_error,
        actualizado_en=datetime(2026, 10, 1, 12, 0, tzinfo=UTC),
    )


@dataclass
class AvisosManualFalso:
    almacen: dict = field(default_factory=dict)
    intervenciones: list = field(default_factory=list)
    eventos: list = field(default_factory=list)
    config: dict = field(default_factory=lambda: {"version": 1, "destino": "mock", "timeout_ms": 5000})

    def aviso(self, aviso_id):  # noqa: ANN001
        return self.almacen.get(aviso_id)

    def configuracion(self):
        return dict(self.config)

    def registrar_intervencion_manual(self, aviso_id, lote_id, accion, actor_sub, actor_rol, ok, http_status, causa, error):  # noqa: ANN001
        actual = self.almacen[aviso_id]
        nuevo = replace(
            actual,
            resultado="enviado" if ok else actual.resultado,
            ultimo_error=None if ok else error,
            proximo_intento_en=None if ok else actual.proximo_intento_en,
        )
        self.almacen[aviso_id] = nuevo
        self.intervenciones.append({
            "aviso_id": aviso_id, "lote_id": lote_id, "accion": accion, "actor_sub": actor_sub,
            "actor_rol": actor_rol, "ok": ok, "http_status": http_status, "causa": causa, "error": error,
        })
        return nuevo

    def registrar_evento_masivo(self, lote_id, actor_sub, actor_rol, fase, total, exitos, fallos):  # noqa: ANN001
        self.eventos.append({"lote_id": lote_id, "fase": fase, "total": total, "exitos": exitos, "fallos": fallos})

    def historial_aviso(self, aviso_id):  # noqa: ANN001
        return [
            {"origen": "manual", "intento_n": None, "iniciado_en": "2026-10-01T12:00:00+00:00", "ok": i["ok"],
             "http_status": i["http_status"], "causa_visible": i["causa"], "error_visible": i["error"],
             "actor_sub": i["actor_sub"], "actor_rol": i["actor_rol"], "accion": i["accion"], "lote_id": None}
            for i in self.intervenciones if i["aviso_id"] == aviso_id
        ]

    def listar_avisos(self, **kwargs):  # noqa: ANN003
        return list(self.almacen.values())

    def conteos(self):
        valores = list(self.almacen.values())
        return {
            "enviados": sum(1 for a in valores if a.resultado == "enviado"),
            "no_enviados": sum(1 for a in valores if a.resultado == "no_enviado"),
            "pendientes": sum(1 for a in valores if a.resultado == "pendiente"),
        }


@dataclass
class PublicadorSecuencia:
    respuestas: list = field(default_factory=list)
    entregas: list = field(default_factory=list)

    def publicar(self, destino, url, cuerpo, **kwargs):  # noqa: ANN001, ANN003
        self.entregas.append((destino, url, cuerpo, kwargs))
        if self.respuestas:
            return self.respuestas.pop(0)
        return (True, 200, None)


@dataclass
class FirmadorAvisoFalso:
    huella: str = "b" * 64

    def kid(self):
        return "kid-1"

    def firmar(self, mensaje):
        return b"F" * 64


def _app(config, mundo, *, avisos, publicador, firmador=None):  # noqa: ANN001
    base = mundo.adaptadores()
    adapt = replace(base, avisos=avisos, publicador=publicador, firmador_aviso=firmador)
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksEstatico(da.JWKS))
    return crear_app(config, adapt, verificador_jwt=verificador)


def _cabeceras_validador() -> dict[str, str]:
    return {**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"}


def _preparar(mundo, *, rol: str = "validador") -> None:
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset({"expedientes:leer", "expedientes:decidir"}))
    mundo.roles.roles[d.UID] = rol


def test_envio_individual_registra_intervencion(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso()})
    publicador = PublicadorSecuencia()
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    _preparar(mundo)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(f"/v1/integracion/avisos/{AVISO}/enviar", headers=_cabeceras_validador())
    assert respuesta.status_code == 200, respuesta.text
    assert respuesta.json()["ok"] is True
    assert len(publicador.entregas) == 1
    intervencion = avisos.intervenciones[0]
    assert intervencion["accion"] == "enviar" and intervencion["actor_sub"] == str(d.UID)
    assert intervencion["actor_rol"] == "validador"
    assert avisos.almacen[AVISO].resultado == "enviado"
    assert avisos.almacen[AVISO].intentos == 0  # la vía manual no toca el presupuesto automático


def test_masivo_sin_confirmacion_no_envia(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso(), AVISO2: _aviso(AVISO2)})
    publicador = PublicadorSecuencia()
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    _preparar(mundo)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(
            "/v1/integracion/avisos/enviar",
            json={"aviso_ids": [str(AVISO), str(AVISO2)], "confirmado": False},
            headers=_cabeceras_validador(),
        )
    assert respuesta.status_code == 422 and respuesta.json()["code"] == "confirmacion_requerida"
    assert publicador.entregas == [] and avisos.intervenciones == [] and avisos.eventos == []


def test_masivo_confirmado_muestra_parciales(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso(), AVISO2: _aviso(AVISO2)})
    publicador = PublicadorSecuencia(respuestas=[(True, 200, None), (False, 500, "destino_no_disponible")])
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    _preparar(mundo)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(
            "/v1/integracion/avisos/enviar",
            json={"aviso_ids": [str(AVISO), str(AVISO2)], "confirmado": True},
            headers=_cabeceras_validador(),
        )
    assert respuesta.status_code == 200, respuesta.text
    cuerpo = respuesta.json()
    assert cuerpo["lote_id"]
    por_aviso = {r["aviso_id"]: r for r in cuerpo["resultados"]}
    assert por_aviso[str(AVISO)]["ok"] is True
    assert por_aviso[str(AVISO2)]["ok"] is False
    assert por_aviso[str(AVISO2)]["causa_visible"] == "destino_no_disponible"
    # Auditoría: una intervención por aviso + iniciado/completado del lote.
    assert len(avisos.intervenciones) == 2 and all(i["accion"] == "envio_masivo" for i in avisos.intervenciones)
    assert [e["fase"] for e in avisos.eventos] == ["iniciado", "completado"]


def test_reintento_tras_tres_automaticos_no_consume_presupuesto(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso(resultado="no_enviado", intentos=3, ultimo_error="destino_no_disponible")})
    publicador = PublicadorSecuencia()
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    _preparar(mundo)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(f"/v1/integracion/avisos/{AVISO}/reintentar", headers=_cabeceras_validador())
    assert respuesta.status_code == 200, respuesta.text
    assert avisos.almacen[AVISO].intentos == 3 and avisos.almacen[AVISO].resultado == "enviado"
    assert avisos.intervenciones[0]["accion"] == "reintentar"


def test_enviado_no_se_reenvia(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO_ENVIADO: _aviso(AVISO_ENVIADO, resultado="enviado", intentos=1)})
    publicador = PublicadorSecuencia()
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    _preparar(mundo)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        enviar = cliente.post(f"/v1/integracion/avisos/{AVISO_ENVIADO}/enviar", headers=_cabeceras_validador())
        reintentar = cliente.post(f"/v1/integracion/avisos/{AVISO_ENVIADO}/reintentar", headers=_cabeceras_validador())
    assert enviar.status_code == 422 and enviar.json()["code"] == "aviso_no_reenviable"
    assert reintentar.status_code == 422 and reintentar.json()["code"] == "aviso_no_reenviable"
    assert publicador.entregas == [] and avisos.intervenciones == []


def test_sin_autorizacion_no_envia_ni_audita(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso()})
    publicador = PublicadorSecuencia()
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    _preparar(mundo, rol="ciudadano")
    with TestClient(app, raise_server_exceptions=False) as cliente:
        individual = cliente.post(f"/v1/integracion/avisos/{AVISO}/enviar", headers=_cabeceras_validador())
        sin_jwt = cliente.post(f"/v1/integracion/avisos/{AVISO}/enviar", headers=da.bearer(d.API_KEY))
    assert individual.status_code == 403 and individual.json()["code"] == "no_autorizado"
    assert sin_jwt.status_code == 403
    assert publicador.entregas == [] and avisos.intervenciones == []


def test_firma_ausente_no_transmite_y_registra_causa(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso(firma_b64=None)})
    publicador = PublicadorSecuencia()
    app = _app(config, mundo, avisos=avisos, publicador=publicador)
    _preparar(mundo)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.post(f"/v1/integracion/avisos/{AVISO}/enviar", headers=_cabeceras_validador())
    assert respuesta.status_code == 200
    assert respuesta.json()["causa_visible"] == "firma_no_disponible"
    assert publicador.entregas == []
    assert avisos.intervenciones[0]["causa"] == "firma_no_disponible"


def test_historial_distingue_manual_con_actor(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosManualFalso(almacen={AVISO: _aviso()})
    avisos.intervenciones.append({
        "aviso_id": AVISO, "lote_id": None, "accion": "reintentar", "actor_sub": str(d.UID),
        "actor_rol": "validador", "ok": True, "http_status": 200, "causa": None, "error": None,
    })
    app = _app(config, mundo, avisos=avisos, publicador=PublicadorSecuencia())
    _preparar(mundo)
    with TestClient(app, raise_server_exceptions=False) as cliente:
        respuesta = cliente.get(f"/v1/integracion/avisos/{AVISO}/historial", headers=_cabeceras_validador())
    assert respuesta.status_code == 200
    item = respuesta.json()["items"][0]
    assert item["origen"] == "manual" and item["actor_sub"] == str(d.UID) and item["actor_rol"] == "validador"


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__]))
