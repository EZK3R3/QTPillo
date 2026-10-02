"""Estadísticas operativas de avisos (CA-avisos-envio-manual, T4): período, desgloses y validación de rango."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID

from fastapi.testclient import TestClient

import dobles_api as da
import dobles_dominio as d
from qtpillo_api.composicion import crear_app
from qtpillo_api.seguridad.jwt import JwksEstatico, VerificadorJwt
from qtpillo_dominio.casos_uso.webhook_saliente import AvisoSaliente, causa_visible_desde
from qtpillo_dominio.identidad import ClienteIntegracion


def _aviso(aviso_id: str, *, resultado: str, destino: str, actualizado_en: datetime, ultimo_error: str | None = None) -> AvisoSaliente:
    return AvisoSaliente(
        aviso_id=UUID(aviso_id),
        reporte_id=d.REPORTE_ID,
        evento_id=1,
        numero_expediente="QTP-2026-000123",
        estado_notificado="aprobado",
        accion="aprobar",
        cuerpo={},
        hash_cuerpo="c" * 64,
        firma_b64="ZmlybWE=",
        kid="custodia",
        huella="a" * 64,
        destino=destino,
        url=None,
        resultado=resultado,
        intentos=1,
        ultimo_error=ultimo_error,
        actualizado_en=actualizado_en,
    )


ENERO = [
    _aviso("22222222-2222-4222-8222-222222222211", resultado="enviado", destino="mock", actualizado_en=datetime(2026, 1, 10, 12, 0, tzinfo=UTC)),
    _aviso("22222222-2222-4222-8222-222222222212", resultado="enviado", destino="mock", actualizado_en=datetime(2026, 1, 12, 12, 0, tzinfo=UTC)),
    _aviso("22222222-2222-4222-8222-222222222213", resultado="no_enviado", destino="real", actualizado_en=datetime(2026, 1, 20, 12, 0, tzinfo=UTC), ultimo_error="destino_no_disponible"),
]
FEBRERO = [
    _aviso("22222222-2222-4222-8222-222222222221", resultado="pendiente", destino="mock", actualizado_en=datetime(2026, 2, 5, 12, 0, tzinfo=UTC)),
]


@dataclass
class AvisosEstadisticasFalso:
    almacen: dict = field(default_factory=dict)

    def aviso(self, aviso_id):  # noqa: ANN001
        return self.almacen.get(aviso_id)

    def configuracion(self):
        return {"version": 1, "destino": "mock", "timeout_ms": 5000}

    def estadisticas(self, desde: datetime, hasta: datetime):
        valores = [a for a in self.almacen.values() if a.actualizado_en is not None and desde <= a.actualizado_en <= hasta]
        por_destino = Counter(a.destino for a in valores)
        por_causa = Counter(causa_visible_desde(a.ultimo_error) for a in valores if a.resultado == "no_enviado")
        return {
            "pendientes": sum(1 for a in valores if a.resultado == "pendiente"),
            "enviados": sum(1 for a in valores if a.resultado == "enviado"),
            "fallidos": sum(1 for a in valores if a.resultado == "no_enviado"),
            "por_destino": [{"destino": k, "count": v} for k, v in sorted(por_destino.items(), key=lambda x: (-x[1], x[0]))],
            "por_causa": [{"causa": k, "count": v} for k, v in sorted(por_causa.items(), key=lambda x: (-x[1], x[0]))],
        }

    def listar_avisos(self, **kwargs):  # noqa: ANN003
        return list(self.almacen.values())

    def conteos(self):
        return {"enviados": 0, "no_enviados": 0, "pendientes": 0}


def _app(config, mundo, *, avisos):  # noqa: ANN001
    from dataclasses import replace

    base = mundo.adaptadores()
    adapt = replace(base, avisos=avisos)
    verificador = VerificadorJwt(emisor=config.jwt_issuer, algoritmos=config.jwt_algoritmos, jwks=JwksEstatico(da.JWKS))
    return crear_app(config, adapt, verificador_jwt=verificador)


def _cabeceras() -> dict[str, str]:
    return {**da.bearer(d.API_KEY), "Qtpillo-Validador": f"Bearer {da.token()}"}


def _cliente(config, mundo, avisos):  # noqa: ANN001
    mundo.servicio.cliente = ClienteIntegracion(id=d.CLIENTE_ID, nombre="ssdd", scopes=frozenset({"expedientes:leer", "expedientes:decidir"}))
    mundo.roles.roles[d.UID] = "validador"
    return TestClient(_app(config, mundo, avisos=avisos), raise_server_exceptions=False)


def test_estadisticas_por_periodo_y_desgloses(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosEstadisticasFalso(almacen={a.aviso_id: a for a in ENERO + FEBRERO})
    with _cliente(config, mundo, avisos) as cliente:
        enero = cliente.get(
            "/v1/integracion/avisos/estadisticas",
            params={"desde": "2026-01-01T00:00:00Z", "hasta": "2026-01-31T23:59:59Z"},
            headers=_cabeceras(),
        )
        febrero = cliente.get(
            "/v1/integracion/avisos/estadisticas",
            params={"desde": "2026-02-01T00:00:00Z", "hasta": "2026-02-28T23:59:59Z"},
            headers=_cabeceras(),
        )
    assert enero.status_code == 200, enero.text
    datos = enero.json()
    assert (datos["enviados"], datos["fallidos"], datos["pendientes"]) == (2, 1, 0)
    assert {(x["destino"], x["count"]) for x in datos["por_destino"]} == {("mock", 2), ("real", 1)}
    assert {(x["causa"], x["count"]) for x in datos["por_causa"]} == {("destino_no_disponible", 1)}
    assert febrero.json()["pendientes"] == 1 and febrero.json()["enviados"] == 0


def test_sin_periodo_es_422(config, mundo) -> None:  # noqa: ANN001
    avisos = AvisosEstadisticasFalso(almacen={a.aviso_id: a for a in ENERO})
    with _cliente(config, mundo, avisos) as cliente:
        sin_params = cliente.get("/v1/integracion/avisos/estadisticas", headers=_cabeceras())
        invertido = cliente.get(
            "/v1/integracion/avisos/estadisticas",
            params={"desde": "2026-02-01T00:00:00Z", "hasta": "2026-01-01T00:00:00Z"},
            headers=_cabeceras(),
        )
        muy_largo = cliente.get(
            "/v1/integracion/avisos/estadisticas",
            params={"desde": "2025-01-01T00:00:00Z", "hasta": "2026-06-01T00:00:00Z"},
            headers=_cabeceras(),
        )
    assert sin_params.status_code == 422
    assert invertido.status_code == 422
    assert muy_largo.status_code == 422
