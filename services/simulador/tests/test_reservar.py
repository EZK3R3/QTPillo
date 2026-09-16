"""`reservar` contra GoTrue y PostgREST simulados con httpx.MockTransport."""

from __future__ import annotations

import json

import httpx
import pytest

from qtpillo_simulador import reservar
from qtpillo_simulador.configuracion import Configuracion

ENTORNO = {
    "SUPABASE_URL": "https://tbfavkyhghnxzjtbtedt.supabase.co",
    "SUPABASE_ANON_KEY": "anon-publica",
    "QTPILLO_ADMIN_EMAIL": "admin@example.test",
    "QTPILLO_ADMIN_PASSWORD": "clave-admin-secreta",
}
TOKEN = "jwt-de-prueba"
AUTOR = "30000000-0000-4000-8000-000000000001"
CANDIDATOS = [
    {"id": "30000000-0000-4000-8000-0000000000c1", "reporte_id": "30000000-0000-4000-8000-0000000000a1", "creado_en": "2026-09-15T10:00:00Z"},
    {"id": "30000000-0000-4000-8000-0000000000c2", "reporte_id": "30000000-0000-4000-8000-0000000000a2", "creado_en": "2026-09-15T10:01:00Z"},
    {"id": "30000000-0000-4000-8000-0000000000c3", "reporte_id": "30000000-0000-4000-8000-0000000000a3", "creado_en": "2026-09-15T10:02:00Z"},
]


class Servidor:
    """GoTrue + PostgREST de mentira; registra cada petición para las aserciones."""

    def __init__(self, *, rpc_fallos: dict[str, tuple[int, str]] | None = None):
        self.peticiones: list[httpx.Request] = []
        self.rpc_fallos = rpc_fallos or {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.peticiones.append(request)
        ruta = request.url.path
        if ruta == "/auth/v1/token":
            cuerpo = json.loads(request.content)
            assert request.url.params.get("grant_type") == "password"
            assert request.headers.get("apikey") == "anon-publica"
            if cuerpo.get("password") != "clave-admin-secreta":
                return httpx.Response(400, json={"error": "invalid_grant"})
            return httpx.Response(200, json={"access_token": TOKEN, "token_type": "bearer"})
        assert request.headers.get("Authorization") == f"Bearer {TOKEN}", "toda llamada REST lleva el JWT"
        assert request.headers.get("apikey") == "anon-publica"
        if ruta == "/rest/v1/analisis" and request.method == "GET":
            if "reportes.autor_id" in request.url.params:
                assert request.url.params["reportes.autor_id"] == f"eq.{AUTOR}"
                assert request.url.params["estado"] == "eq.pendiente"
                assert request.url.params["consumidor"] == "eq.worker"
                limite = int(request.url.params["limit"])
                return httpx.Response(200, json=CANDIDATOS[:limite])
            ids = request.url.params["id"].removeprefix("in.(").removesuffix(")").split(",")
            return httpx.Response(200, json=[{"id": c["id"], "reporte_id": c["reporte_id"]} for c in CANDIDATOS if c["id"] in ids])
        if ruta == reservar.RPC_RESERVAR and request.method == "POST":
            analisis_id = json.loads(request.content)["p_analisis_id"]
            if analisis_id in self.rpc_fallos:
                estado, mensaje = self.rpc_fallos[analisis_id]
                return httpx.Response(estado, json={"code": "22023", "message": mensaje, "details": None, "hint": None})
            return httpx.Response(204)
        return httpx.Response(404, json={"message": f"ruta inesperada {ruta}"})

    def rpc(self) -> list[httpx.Request]:
        return [p for p in self.peticiones if p.url.path == reservar.RPC_RESERVAR]


def _ejecutar(servidor: Servidor, **kwargs):
    salidas: list[str] = []
    config = Configuracion.desde_entorno(ENTORNO)
    with httpx.Client(transport=httpx.MockTransport(servidor)) as cliente:
        codigo = reservar.ejecutar(config, cliente=cliente, salida=salidas.append, **kwargs)
    return codigo, [json.loads(s) for s in salidas]


def test_reserva_por_autor_respeta_max_corridas_y_no_ecoa_credenciales():
    servidor = Servidor()
    codigo, registros = _ejecutar(servidor, analisis_ids=[], autor_id=AUTOR, max_corridas=2, dry_run=False)
    assert codigo == 0
    assert [r["analisis_id"] for r in registros] == [CANDIDATOS[0]["id"], CANDIDATOS[1]["id"]]
    assert all(r["reservado"] is True and r["reporte_id"] for r in registros)
    assert len(servidor.rpc()) == 2
    inicios = [p for p in servidor.peticiones if p.url.path == "/auth/v1/token"]
    assert len(inicios) == 1, "una sola sesión por invocación"
    for peticion in servidor.peticiones:
        if peticion.url.path == "/auth/v1/token":
            continue
        assert "clave-admin-secreta" not in str(peticion.url)
        assert "clave-admin-secreta" not in (peticion.content or b"").decode()
        assert "admin@example.test" not in str(peticion.url)
    assert not any("clave-admin-secreta" in json.dumps(r) for r in registros)


def test_dry_run_lista_sin_llamar_al_rpc():
    servidor = Servidor()
    codigo, registros = _ejecutar(servidor, analisis_ids=[], autor_id=AUTOR, max_corridas=3, dry_run=True)
    assert codigo == 0
    assert len(registros) == 3
    assert all(r["reservado"] is False and r["dry_run"] is True for r in registros)
    assert servidor.rpc() == []


def test_reserva_por_ids_informa_no_reservable_y_continua():
    fallos = {CANDIDATOS[1]["id"]: (400, "analisis_no_reservable: solo se reserva una corrida pendiente del worker (en_proceso, worker)")}
    servidor = Servidor(rpc_fallos=fallos)
    codigo, registros = _ejecutar(servidor, analisis_ids=[c["id"] for c in CANDIDATOS], autor_id=None,
                                  max_corridas=3, dry_run=False)
    assert codigo == 0
    assert [r["reservado"] for r in registros] == [True, False, True]
    assert registros[1]["motivo"] == "analisis_no_reservable"
    assert "en_proceso" not in json.dumps(registros[1]), "solo el código del motivo, nunca el mensaje completo"
    assert registros[0]["reporte_id"] == CANDIDATOS[0]["reporte_id"]


def test_sesion_rechazada_no_toca_postgrest():
    servidor = Servidor()
    config = Configuracion.desde_entorno({**ENTORNO, "QTPILLO_ADMIN_PASSWORD": "otra"})
    with httpx.Client(transport=httpx.MockTransport(servidor)) as cliente:
        with pytest.raises(reservar.ReservaFallida) as exc:
            reservar.ejecutar(config, analisis_ids=[], autor_id=AUTOR, max_corridas=1, dry_run=False, cliente=cliente)
    assert "otra" not in str(exc.value)
    assert all(p.url.path == "/auth/v1/token" for p in servidor.peticiones)


def test_sin_filtros_falla_antes_de_la_red():
    servidor = Servidor()
    config = Configuracion.desde_entorno(ENTORNO)
    with httpx.Client(transport=httpx.MockTransport(servidor)) as cliente:
        with pytest.raises(ValueError):
            reservar.ejecutar(config, analisis_ids=[], autor_id=None, max_corridas=1, dry_run=False, cliente=cliente)
    assert servidor.peticiones == []


def test_nunca_usa_service_role():
    servidor = Servidor()
    config = Configuracion.desde_entorno({**ENTORNO, "SUPABASE_SERVICE_ROLE_KEY": "service-role-secreto"})
    with httpx.Client(transport=httpx.MockTransport(servidor)) as cliente:
        reservar.ejecutar(config, analisis_ids=[], autor_id=AUTOR, max_corridas=1, dry_run=False, cliente=cliente)
    for peticion in servidor.peticiones:
        assert "service-role-secreto" not in json.dumps(dict(peticion.headers))
