"""T3–T5 — broker OAuth de OpenCode: metadata, DCR, PKCE, tokens, canal dual, tools sin JWT y confirmación.

Reproduce la costura HTTP real (Starlette + FastMCP + httpx ASGITransport) con un doble con estado
del puerto `RepositorioServicio`: el flujo completo DCR → authorize → aprobación con JWT de Supabase
→ token → tools/list y tools/call, además de la guarda de confirmación por operación.
"""

from __future__ import annotations

import base64
import hashlib
import json
from datetime import timedelta
from uuid import uuid4

import apoyo_mcp as a
import dobles_dominio as d
import pytest
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import (
    AccesoOAuth,
    ClienteOAuth,
    ConfirmacionDecision,
    ConfirmacionPendiente,
    RotacionOAuth,
    TransaccionOAuth,
)

from qtpillo_mcp.composicion import crear_app_http, crear_broker, crear_servidor, crear_servidor_opencode
from qtpillo_mcp.configuracion import ConfiguracionMcp
from qtpillo_mcp.herramientas.comun import Adaptadores
from qtpillo_mcp.oauth import sha256_hex

PUBLIC = "https://mcp.qtpillo.test"
BACKOFFICE = "https://backoffice.qtpillo.test"
REDIRECT = "http://127.0.0.1:19876/mcp/oauth/callback"
ENTORNO_OPENCODE = {
    **a.ENTORNO_MINIMO,
    "QTPILLO_MCP_TRANSPORTE": "http",
    "QTPILLO_MCP_ORIGENES_PERMITIDOS": a.ORIGEN_BACKOFFICE,
    "QTPILLO_MCP_PUBLIC_URL": PUBLIC,
    "QTPILLO_MCP_BACKOFFICE_URL": BACKOFFICE,
}
JWT_OK = {"Authorization": f"Bearer {a.JWT_VALIDO}"}
INTEGRACION = {"X-Qtpillo-Integracion-Key": d.API_KEY}
NUMERO = a.NUMERO


def pkce(verifier: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()


def cuerpo_json(respuesta):
    """JSON-RPC de una respuesta FastMCP: application/json directo o el primer `data:` del SSE."""
    if respuesta.headers.get("content-type", "").startswith("application/json"):
        return respuesta.json()
    for linea in respuesta.text.splitlines():
        if linea.startswith("data: "):
            return json.loads(linea[6:])
    raise AssertionError(respuesta.text)


def codigo_tool(respuesta):
    resultado = cuerpo_json(respuesta).get("result") or {}
    if resultado.get("isError"):
        return resultado["content"][0]["text"]
    return None


class FakeOAuth(d.RepositorioServicioFalso):
    """Doble con estado del puerto: implementa el ciclo OAuth y las confirmaciones con hashes reales."""

    def __init__(self) -> None:
        super().__init__()
        self.clientes: dict[str, dict] = {}
        self.codigos: dict[str, dict] = {}
        self.grants: dict[str, dict] = {}
        self.tokens: dict[str, dict] = {}
        self.confirmaciones: dict = {}
        self.cliente = a.cliente_con(*a.TODOS_LOS_SCOPES)
        self.claves = {d.HUELLA_CLAVE: d.CLAVE_FIRMA_ID}
        self.reporte_por_numero = d.REPORTE_ID
        self.decision_mcp = a.decision_base()

    def oauth_registrar_cliente(self, client_id, nombre, redirect_uris) -> bool:
        if client_id in self.clientes:
            return False
        self.clientes[client_id] = {"redirects": tuple(redirect_uris), "nombre": nombre}
        return True

    def oauth_cliente(self, client_id):
        c = self.clientes.get(client_id)
        return None if c is None else ClienteOAuth(client_id=client_id, nombre=c["nombre"], redirect_uris=c["redirects"])

    def oauth_crear_transaccion(self, transaccion_hash, client_id, redirect_uri, challenge, state, expira_en) -> bool:
        self.codigos[transaccion_hash] = {
            "client_id": client_id, "redirect": redirect_uri, "challenge": challenge, "state": state,
            "estado": "pendiente", "expira": expira_en, "uid": None, "codigo": None,
        }
        return True

    def oauth_transaccion(self, transaccion_hash):
        c = self.codigos.get(transaccion_hash)
        if c is None:
            return None
        return TransaccionOAuth(client_id=c["client_id"], redirect_uri=c["redirect"], state=c["state"], challenge=c["challenge"],
                                metodo="S256", estado=c["estado"], expira_en=c["expira"], uid=c["uid"])

    def oauth_aprobar_transaccion(self, transaccion_hash, codigo_hash, uid, expira_en) -> bool:
        c = self.codigos.get(transaccion_hash)
        if c is None or c["estado"] != "pendiente" or c["expira"] <= d.AHORA:
            return False
        c.update(estado="aprobada", uid=uid, codigo=codigo_hash, expira=expira_en)
        return True

    def oauth_cancelar_transaccion(self, transaccion_hash) -> bool:
        c = self.codigos.get(transaccion_hash)
        if c is None or c["estado"] != "pendiente":
            return False
        c["estado"] = "cancelada"
        return True

    def oauth_canjear_codigo(self, codigo_hash, client_id, redirect_uri, code_verifier, access_hash,
                             access_expira, refresh_hash, grant_expira):
        c = next((v for v in self.codigos.values() if v["codigo"] == codigo_hash and v["estado"] == "aprobada"), None)
        if c is None or c["expira"] <= d.AHORA:
            return None
        calculado = pkce(code_verifier)
        if calculado != c["challenge"] or c["client_id"] != client_id or c["redirect"] != redirect_uri:
            return None
        c["estado"] = "usada"
        grant_id = uuid4()
        self.grants[refresh_hash] = {"uid": c["uid"], "client_id": client_id, "expira": grant_expira,
                                     "grant_id": grant_id, "revocado": False}
        self.tokens[access_hash] = {"uid": c["uid"], "client_id": client_id, "grant_id": grant_id,
                                    "expira": access_expira, "revocado": False}
        return (c["uid"], grant_id)

    def oauth_resolver_access(self, access_hash):
        t = self.tokens.get(access_hash)
        if t is None or t["revocado"] or t["expira"] <= d.AHORA:
            return None
        return AccesoOAuth(uid=t["uid"], client_id=t["client_id"], grant_id=t["grant_id"])

    def oauth_rotar_refresh(self, refresh_hash, client_id, nuevo_refresh_hash, access_hash, access_expira):
        reusado = next((g for g in self.grants.values() if refresh_hash in g.get("anteriores", ())), None)
        if reusado is not None:
            self._revocar(reusado)
            return None
        g = self.grants.get(refresh_hash)
        if g is None or g["revocado"] or g["expira"] <= d.AHORA or g["client_id"] != client_id:
            return None
        del self.grants[refresh_hash]
        g["anteriores"] = (*g.get("anteriores", ()), refresh_hash)
        self.grants[nuevo_refresh_hash] = g
        self.tokens[access_hash] = {"uid": g["uid"], "client_id": g["client_id"], "grant_id": g["grant_id"],
                                    "expira": access_expira, "revocado": False}
        return RotacionOAuth(uid=g["uid"], client_id=g["client_id"], grant_id=g["grant_id"], expira_en=g["expira"])

    def _revocar(self, g) -> None:
        g["revocado"] = True
        for t in self.tokens.values():
            if t["grant_id"] == g["grant_id"]:
                t["revocado"] = True

    def oauth_revocar_grant(self, token_hash) -> bool:
        g = self.grants.get(token_hash) or next(
            (g for g in self.grants.values() if token_hash in g.get("anteriores", ())), None
        )
        if g is None and token_hash in self.tokens:
            g = next(v for v in self.grants.values() if v["grant_id"] == self.tokens[token_hash]["grant_id"])
        if g is None:
            return False
        self._revocar(g)
        return True

    def _match(self, uid, cliente, numero, accion, cuerpo_hash):
        candidatos = [
            c for c in self.confirmaciones.values()
            if c["uid"] == uid and c["cliente"] == cliente and c["numero"] == numero
            and c["accion"] == accion and c["hash"] == cuerpo_hash
        ]
        return candidatos[-1] if candidatos else None

    def confirmacion_solicitar(self, uid, cliente_id, numero, accion, cuerpo_hash, expira_en):
        c = self._match(uid, cliente_id, numero, accion, cuerpo_hash)
        if c is not None and c["estado"] in ("pendiente", "confirmada") and c["expira"] > d.AHORA:
            return ConfirmacionDecision(id=c["id"], estado=c["estado"])
        cid = uuid4()
        self.confirmaciones[cid] = {"id": cid, "uid": uid, "cliente": cliente_id, "numero": numero, "accion": accion,
                                    "hash": cuerpo_hash, "estado": "pendiente", "expira": expira_en}
        return ConfirmacionDecision(id=cid, estado="pendiente")

    def confirmacion_resolver(self, uid, cliente_id, numero, accion, cuerpo_hash) -> str:
        c = self._match(uid, cliente_id, numero, accion, cuerpo_hash)
        if c is None:
            return "ninguna"
        if c["estado"] == "aplicada":
            return "aplicada"
        if c["estado"] == "cancelada":
            return "cancelada"
        if c["estado"] == "confirmada" and c["expira"] > d.AHORA:
            return "confirmada"  # el resolver no consume: se aplica con la decisión
        return "pendiente"

    def registrar_decision_mcp_confirmada(self, usuario, reporte_id, solicitud, cliente_id, numero, cuerpo_hash):
        """Como el lote 126: confirmación y decisión en una transacción; si la decisión falla, nada cambia."""
        self.llamadas.append("registrar_decision_mcp_confirmada")
        c = self._match(usuario.uid, cliente_id, numero, solicitud["accion"], cuerpo_hash)
        if c is None or c["estado"] == "pendiente" or (c["estado"] == "confirmada" and c["expira"] <= d.AHORA):
            raise ErrorDominio("confirmacion_requerida", "conflicto")
        if c["estado"] == "cancelada":
            raise ErrorDominio("confirmacion_rechazada", "prohibido")
        if isinstance(self.decision_mcp, Exception):
            raise self.decision_mcp
        if c["estado"] == "aplicada":
            if c.get("decision_id") != self.decision_mcp.decision_id:
                raise ErrorDominio("confirmacion_requerida", "conflicto")
            return a.decision_base(repetida=True)
        c.update(estado="aplicada", decision_id=self.decision_mcp.decision_id)
        return self.decision_mcp

    def confirmacion_confirmar(self, confirmacion_id, uid, expira_en) -> bool:
        c = self.confirmaciones.get(confirmacion_id)
        if c is None or c["uid"] != uid or c["estado"] != "pendiente" or c["expira"] <= d.AHORA:
            return False
        c.update(estado="confirmada", expira=expira_en)
        return True

    def confirmacion_cancelar(self, confirmacion_id, uid) -> bool:
        c = self.confirmaciones.get(confirmacion_id)
        if c is None or c["uid"] != uid or c["estado"] != "pendiente":
            return False
        c["estado"] = "cancelada"
        return True

    def confirmacion_pendientes(self, uid):
        return [
            ConfirmacionPendiente(id=c["id"], numero_expediente=c["numero"], accion=c["accion"], expira_en=c["expira"])
            for c in self.confirmaciones.values()
            if c["uid"] == uid and c["estado"] == "pendiente" and c["expira"] > d.AHORA
        ]


@pytest.fixture
def servicio() -> FakeOAuth:
    return FakeOAuth()


def app_dual(servicio: FakeOAuth):
    config = ConfiguracionMcp.desde_entorno(ENTORNO_OPENCODE)
    adaptadores = Adaptadores(
        servicio=servicio, verificador_jwt=a.VerificadorJwtFalso(), reloj=d.RelojFijo(),
        huella=d.HuellaFalsa(), firmador=d.FirmadorEventosFalso(), calendario=d.CalendarioFalso(),
    )
    legacy = crear_servidor(config, adaptadores)
    opencode = crear_servidor_opencode(config, adaptadores)
    app = crear_app_http(legacy, config, servicio, opencode=opencode, broker=crear_broker(config, adaptadores))
    return app, config


def dcr(app, redirects=None) -> str:
    (respuesta,) = a.http(app, [("POST", "/oauth/register", {
        "json": {"redirect_uris": redirects or [REDIRECT], "client_name": "OpenCode"}})])
    assert respuesta.status_code == 201, respuesta.text
    return respuesta.json()["client_id"]


def transaccion(app, client_id, verifier="verifier-e2e") -> str:
    (respuesta,) = a.http(app, [("GET", "/oauth/authorize", {"params": {
        "response_type": "code", "client_id": client_id, "redirect_uri": REDIRECT,
        "state": "st-1", "code_challenge": pkce(verifier), "code_challenge_method": "S256"}})])
    assert respuesta.status_code == 302, respuesta.text
    assert respuesta.headers["location"].startswith(f"{BACKOFFICE}/autorizar-mcp?transaccion=")
    return respuesta.headers["location"].split("transaccion=", 1)[1]


def conectar(app, client_id, verifier="verifier-e2e") -> dict:
    tx = transaccion(app, client_id, verifier)
    (aprobacion,) = a.http(app, [("POST", "/oauth/aprobar", {"json": {"transaccion": tx}, "headers": JWT_OK})])
    assert aprobacion.status_code == 200, aprobacion.text
    destino = aprobacion.json()["redirect_uri"]
    assert destino.startswith(REDIRECT) and "state=st-1" in destino
    code = destino.split("code=", 1)[1].split("&", 1)[0]
    (token,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT,
        "client_id": client_id, "code_verifier": verifier}})])
    assert token.status_code == 200, token.text
    return token.json()


# ----------------------------------------------------------------------------- metadata y challenge


def test_metadata_coincide_con_la_url_publica(servicio) -> None:
    app, _ = app_dual(servicio)
    recurso, autorizacion = a.http(app, [
        ("GET", "/.well-known/oauth-protected-resource/mcp/opencode", {}),
        ("GET", "/.well-known/oauth-authorization-server", {}),
    ])
    assert recurso.json()["resource"] == f"{PUBLIC}/mcp/opencode"
    assert recurso.json()["authorization_servers"] == [PUBLIC]
    cuerpo = autorizacion.json()
    assert cuerpo["issuer"] == PUBLIC
    assert cuerpo["authorization_endpoint"] == f"{PUBLIC}/oauth/authorize"
    assert cuerpo["token_endpoint"] == f"{PUBLIC}/oauth/token"
    assert cuerpo["code_challenge_methods_supported"] == ["S256"]


def test_mcp_opencode_sin_bearer_activa_oauth(servicio) -> None:
    app, _ = app_dual(servicio)
    (respuesta,) = a.http(app, [("POST", "/mcp/opencode", {
        "json": a.llamada_jsonrpc("estadisticas", {}), "headers": a.ACEPTA_MCP})])
    assert respuesta.status_code == 401
    assert "resource_metadata" in respuesta.headers["www-authenticate"]
    assert respuesta.headers["cache-control"] == "no-store"
    assert "api_key_invalida" not in respuesta.text
    assert servicio.auditorias[-1].resultado in ("token_invalido", "error")


# ----------------------------------------------------------------------------- DCR / authorize / token


def test_dcr_rechaza_redirect_fuera_de_forma(servicio) -> None:
    app, _ = app_dual(servicio)
    for ajeno in ("http://evil.example/cb", "https://evil.example/cb#frag", "https://evil.example/*",
                  "https://evil.example/cb", "https://user@127.0.0.1/cb", "http://127.0.0.1:99999/cb"):
        (respuesta,) = a.http(app, [("POST", "/oauth/register", {"json": {"redirect_uris": [ajeno]}})])
        assert respuesta.status_code == 400, ajeno
        assert respuesta.json()["error"] == "invalid_redirect_uri"
    assert servicio.clientes == {}
    for loopback in ("http://127.0.0.1:9999/cb", "http://localhost:1/cb", "http://[::1]:4567/cb"):
        (respuesta,) = a.http(app, [("POST", "/oauth/register", {"json": {"redirect_uris": [loopback]}})])
        assert respuesta.status_code == 201, loopback


def test_authorize_con_redirect_ajeno_no_crea_transaccion(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    (respuesta,) = a.http(app, [("GET", "/oauth/authorize", {"params": {
        "response_type": "code", "client_id": client_id, "redirect_uri": "https://evil.example/cb",
        "state": "s", "code_challenge": pkce("v"), "code_challenge_method": "S256"}})])
    assert respuesta.status_code == 400
    assert servicio.codigos == {}


def test_pkce_invalido_no_canjea_y_correcto_si(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tx = transaccion(app, client_id)
    (aprobacion,) = a.http(app, [("POST", "/oauth/aprobar", {"json": {"transaccion": tx}, "headers": JWT_OK})])
    destino = aprobacion.json()["redirect_uri"]
    code = destino.split("code=", 1)[1].split("&", 1)[0]
    (malo,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT,
        "client_id": client_id, "code_verifier": "verifier-malo"}})])
    assert malo.status_code == 400 and malo.json()["error"] == "invalid_grant"
    (bueno,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "authorization_code", "code": code, "redirect_uri": REDIRECT,
        "client_id": client_id, "code_verifier": "verifier-e2e"}})])
    assert bueno.status_code == 200, bueno.text


def test_refresh_rota_sin_extender_y_replay_falla(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    (rotado,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}})])
    assert rotado.status_code == 200
    (replay,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}})])
    assert replay.status_code == 400 and replay.json()["error"] == "invalid_grant"


# ----------------------------------------------------------------------------- canal dual y tools


def test_coexisten_legado_y_opencode(servicio) -> None:
    app, _ = app_dual(servicio)
    servicio.datos_estadisticas = a.datos_estadisticas()
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    (legado,) = a.http(app, [("POST", "/mcp", {
        "json": a.llamada_jsonrpc("estadisticas", {}), "headers": {**a.ACEPTA_MCP, "Authorization": f"Bearer {d.API_KEY}"}})])
    (opencode,) = a.http(app, [("POST", "/mcp/opencode", {
        "json": a.llamada_jsonrpc("estadisticas", {}),
        "headers": {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}})])
    assert legado.status_code == 200 and opencode.status_code == 200
    assert codigo_tool(opencode) is None


def test_opencode_con_bearer_valido_y_sin_api_key(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    (respuesta,) = a.http(app, [("POST", "/mcp/opencode", {
        "json": a.llamada_jsonrpc("estadisticas", {}),
        "headers": {**a.ACEPTA_MCP, "Authorization": f"Bearer {tokens['access_token']}"}})])
    assert codigo_tool(respuesta) == "api_key_invalida"


def test_tools_decision_no_exponen_validador_jwt(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    (respuesta,) = a.http(app, [("POST", "/mcp/opencode", {
        "json": {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        "headers": {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}})])
    herramientas = {t["name"]: t for t in cuerpo_json(respuesta)["result"]["tools"]}
    assert len(herramientas) == 6
    for nombre in ("aprobar", "rechazar"):
        esquema = herramientas[nombre]["inputSchema"]
        assert "validador_jwt" not in esquema["properties"]
        assert "validador_jwt" not in (esquema.get("required") or [])


def test_primera_decision_exige_confirmacion_y_luego_escribe(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    cabeceras = {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}
    argumentos = {"numero_expediente": NUMERO, "motivo": "Placa y señal visibles en la evidencia", "codigo_confirmado": "C.02"}
    (primera,) = a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    assert codigo_tool(primera) == "confirmacion_requerida"
    assert "registrar_decision_mcp" not in servicio.llamadas
    (pendientes,) = a.http(app, [("GET", "/oauth/confirmaciones", {"headers": JWT_OK})])
    confirmacion = pendientes.json()["confirmaciones"][0]
    assert (confirmacion["numero_expediente"], confirmacion["accion"]) == (NUMERO, "aprobar")
    (marcada,) = a.http(app, [("POST", f"/oauth/confirmaciones/{confirmacion['id']}/confirmar", {"headers": JWT_OK})])
    assert marcada.status_code == 200, marcada.text
    (segunda,) = a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    assert codigo_tool(segunda) is None
    # La confirmación se consume en la misma transacción que la decisión (nunca por separado).
    assert "registrar_decision_mcp_confirmada" in servicio.llamadas
    assert next(iter(servicio.confirmaciones.values()))["estado"] == "aplicada"


def test_cuerpo_distinto_vuelve_a_confirmacion(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    cabeceras = {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}
    base = {"numero_expediente": NUMERO, "motivo": "Placa y señal visibles en la evidencia", "codigo_confirmado": "C.02"}
    a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", base), "headers": cabeceras})])
    pendientes = a.http(app, [("GET", "/oauth/confirmaciones", {"headers": JWT_OK})])[0].json()["confirmaciones"]
    a.http(app, [("POST", f"/oauth/confirmaciones/{pendientes[0]['id']}/confirmar", {"headers": JWT_OK})])
    cambiado = {**base, "codigo_confirmado": "C.03"}
    (respuesta,) = a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", cambiado), "headers": cabeceras})])
    assert codigo_tool(respuesta) == "confirmacion_requerida"


# ----------------------------------------------------------------------------- redirecciones y consentimiento


def app_dual_con(servicio: FakeOAuth, verificador_jwt=None, **entorno: str):
    config = ConfiguracionMcp.desde_entorno({**ENTORNO_OPENCODE, **entorno})
    adaptadores = Adaptadores(
        servicio=servicio, verificador_jwt=verificador_jwt or a.VerificadorJwtFalso(), reloj=d.RelojFijo(),
        huella=d.HuellaFalsa(), firmador=d.FirmadorEventosFalso(), calendario=d.CalendarioFalso(),
    )
    return crear_app_http(
        crear_servidor(config, adaptadores), config, servicio,
        opencode=crear_servidor_opencode(config, adaptadores), broker=crear_broker(config, adaptadores),
    )


def test_dcr_admite_un_origen_https_de_la_lista_permitida(servicio) -> None:
    app = app_dual_con(servicio, QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS="https://agente.quipux.example")
    (permitido,) = a.http(app, [("POST", "/oauth/register", {"json": {"redirect_uris": ["https://agente.quipux.example/cb"]}})])
    (ajeno,) = a.http(app, [("POST", "/oauth/register", {"json": {"redirect_uris": ["https://agente.quipux.example.evil.test/cb"]}})])
    assert permitido.status_code == 201
    assert ajeno.status_code == 400 and ajeno.json()["error"] == "invalid_redirect_uri"


def test_cliente_registrado_con_redirect_ya_no_admitida_no_autoriza(servicio) -> None:
    app, _ = app_dual(servicio)
    servicio.clientes["cliente-antiguo-000000000001"] = {"redirects": ("https://evil.example/cb",), "nombre": "QTPillo"}
    (respuesta,) = a.http(app, [("GET", "/oauth/authorize", {"params": {
        "response_type": "code", "client_id": "cliente-antiguo-000000000001", "redirect_uri": "https://evil.example/cb",
        "state": "s", "code_challenge": pkce("v"), "code_challenge_method": "S256"}, "follow_redirects": False})])
    assert respuesta.status_code == 400
    assert "location" not in respuesta.headers
    assert servicio.codigos == {}


def test_transaccion_muestra_cliente_y_host_de_retorno(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tx = transaccion(app, client_id)
    (respuesta,) = a.http(app, [("GET", f"/oauth/transaccion/{tx}", {"headers": JWT_OK})])
    assert respuesta.status_code == 200
    cuerpo = respuesta.json()
    assert cuerpo["valido"] is True
    assert (cuerpo["cliente_nombre"], cuerpo["redirect_host"], cuerpo["redirect_loopback"]) == ("OpenCode", "127.0.0.1", True)
    assert set(cuerpo) == {"valido", "expira_en", "cliente_nombre", "redirect_host", "redirect_loopback"}
    assert client_id not in respuesta.text and "st-1" not in respuesta.text and REDIRECT not in respuesta.text


def test_transaccion_con_redirect_ya_no_admitida_no_es_valida(servicio) -> None:
    app, _ = app_dual(servicio)
    servicio.clientes["cliente-antiguo-000000000002"] = {"redirects": ("https://evil.example/cb",), "nombre": "<b>x</b>"}
    servicio.codigos[sha256_hex("tx-antigua")] = {
        "client_id": "cliente-antiguo-000000000002", "redirect": "https://evil.example/cb", "challenge": pkce("v"),
        "state": "s", "estado": "pendiente", "expira": d.AHORA + timedelta(minutes=2), "uid": None, "codigo": None,
    }
    (vista, aprobacion) = a.http(app, [
        ("GET", "/oauth/transaccion/tx-antigua", {"headers": JWT_OK}),
        ("POST", "/oauth/aprobar", {"json": {"transaccion": "tx-antigua"}, "headers": JWT_OK}),
    ])
    assert vista.json() == {"valido": False, "expira_en": vista.json()["expira_en"], "cliente_nombre": None,
                            "redirect_host": None, "redirect_loopback": False}
    assert aprobacion.status_code == 409 and "evil.example" not in aprobacion.text
    assert servicio.codigos[sha256_hex("tx-antigua")]["estado"] == "pendiente"


def test_aprobar_la_conexion_deja_auditoria_sin_tokens(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tx = transaccion(app, client_id)
    (aprobacion,) = a.http(app, [("POST", "/oauth/aprobar", {"json": {"transaccion": tx}, "headers": JWT_OK})])
    assert aprobacion.status_code == 200
    (registro,) = [r for r in servicio.auditorias if r.accion == "mcp.oauth_autorizado"]
    assert (registro.resultado, registro.actor_id) == ("ok", d.UID)
    assert registro.detalle == {"canal": "opencode", "oauth_client_id": client_id, "redirect_host": "127.0.0.1",
                                "redirect_loopback": True, "cliente_nombre": "OpenCode"}
    codigo = aprobacion.json()["redirect_uri"].split("code=", 1)[1].split("&", 1)[0]
    texto = str(registro)
    for secreto in (codigo, tx, a.JWT_VALIDO):
        assert secreto not in texto


# ----------------------------------------------------------------------------- refresh y revocación


def test_refresh_de_otro_cliente_no_rota_ni_revoca(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    otro = dcr(app)
    tokens = conectar(app, client_id)
    (ajeno,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": otro}})])
    assert ajeno.status_code == 400 and ajeno.json()["error"] == "invalid_grant"
    (propio,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}})])
    assert propio.status_code == 200


def test_reusar_un_refresh_rotado_revoca_el_grant(servicio) -> None:
    app, _ = app_dual(servicio)
    servicio.datos_estadisticas = a.datos_estadisticas()
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    (rotado,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}})])
    nuevos = rotado.json()
    (reuso,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}})])
    assert reuso.status_code == 400
    (vigente,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": nuevos["refresh_token"], "client_id": client_id}})])
    assert vigente.status_code == 400, "la reutilización revoca también el refresh vigente"
    (llamada,) = a.http(app, [("POST", "/mcp/opencode", {
        "json": a.llamada_jsonrpc("estadisticas", {}),
        "headers": {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {nuevos['access_token']}"}})])
    assert llamada.status_code == 401


def test_revocar_con_access_token_corta_la_conexion(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    (revocado,) = a.http(app, [("POST", "/oauth/revoke", {"data": {"token": tokens["access_token"]}})])
    assert revocado.status_code == 200
    (refresco,) = a.http(app, [("POST", "/oauth/token", {"data": {
        "grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id}})])
    assert refresco.status_code == 400


def test_token_con_credenciales_que_no_sirven_se_frena_por_direccion(servicio) -> None:
    app = app_dual_con(servicio, QTPILLO_MCP_RECHAZOS_POR_VENTANA="2")
    client_id = dcr(app)
    malo = ("POST", "/oauth/token", {"data": {"grant_type": "refresh_token", "refresh_token": "qtr_robado-0000000000",
                                               "client_id": client_id}})
    primera, segunda, frenada = a.http(app, [malo] * 3)
    assert (primera.status_code, segunda.status_code, frenada.status_code) == (400, 400, 429)
    assert "retry-after" in frenada.headers
    filas = [r for r in servicio.auditorias if r.accion == "mcp.oauth_token"]
    assert filas[0].resultado == "token_invalido"
    assert filas[0].detalle == {"canal": "opencode", "grant_type": "refresh_token"}
    assert "qtr_robado" not in str(filas)


# ----------------------------------------------------------------------------- cuerpos acotados


def _trozos(total: int):
    async def generador():
        enviado = 0
        while enviado < total:
            yield b"a" * 1024
            enviado += 1024

    return generador()


@pytest.mark.parametrize("ruta", ["/oauth/register", "/oauth/token", "/oauth/revoke", "/oauth/aprobar"])
def test_rutas_oauth_rechazan_cuerpos_grandes(servicio, ruta) -> None:
    app, _ = app_dual(servicio)
    declarado, troceado = a.http(app, [
        ("POST", ruta, {"content": b"a" * 9000, "headers": {**JWT_OK, "Content-Type": "application/json"}}),
        ("POST", ruta, {"content": _trozos(20_000), "headers": {**JWT_OK, "Content-Type": "application/json"}}),
    ])
    assert declarado.status_code == 413 and troceado.status_code == 413
    assert declarado.json()["code"] == "cuerpo_demasiado_grande"
    assert servicio.clientes == {} and servicio.codigos == {}


def test_token_exige_formulario(servicio) -> None:
    app, _ = app_dual(servicio)
    (respuesta,) = a.http(app, [("POST", "/oauth/token", {"json": {"grant_type": "refresh_token"}})])
    assert respuesta.status_code == 400 and respuesta.json()["error"] == "invalid_request"


# ----------------------------------------------------------------------------- CORS, cabeceras y Host


def test_rutas_oauth_y_salud_tienen_cors_para_el_backoffice(servicio) -> None:
    app, _ = app_dual(servicio)
    origen = {"Origin": a.ORIGEN_BACKOFFICE}
    preflight, transaccion_get, confirmaciones, salud, ajeno = a.http(app, [
        ("OPTIONS", "/oauth/aprobar", {"headers": {**origen, "Access-Control-Request-Method": "POST",
                                                   "Access-Control-Request-Headers": "authorization,content-type"}}),
        ("GET", "/oauth/transaccion/desconocida", {"headers": {**origen, **JWT_OK}}),
        ("GET", "/oauth/confirmaciones", {"headers": {**origen, **JWT_OK}}),
        ("GET", "/salud", {"headers": origen}),
        ("GET", "/oauth/confirmaciones", {"headers": {"Origin": "https://evil.example", **JWT_OK}}),
    ])
    assert preflight.status_code == 200
    for respuesta in (preflight, transaccion_get, confirmaciones, salud):
        assert respuesta.headers["access-control-allow-origin"] == a.ORIGEN_BACKOFFICE
    assert "access-control-allow-origin" not in ajeno.headers


def test_cabeceras_de_seguridad_en_todas_las_rutas(servicio) -> None:
    app, _ = app_dual(servicio)
    respuestas = a.http(app, [
        ("GET", "/salud", {}),
        ("GET", "/.well-known/oauth-authorization-server", {}),
        ("POST", "/oauth/register", {"json": {"redirect_uris": ["https://evil.example/cb"]}}),
        ("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": a.ACEPTA_MCP}),
        ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}), "headers": a.ACEPTA_MCP}),
    ])
    for respuesta in respuestas:
        assert respuesta.headers["strict-transport-security"] == "max-age=63072000; includeSubDomains"
        assert respuesta.headers["x-content-type-options"] == "nosniff"
        assert respuesta.headers["referrer-policy"] == "no-referrer"
        assert respuesta.headers["x-frame-options"] == "DENY"


def test_host_ajeno_en_mcp_es_421(servicio) -> None:
    app, _ = app_dual(servicio)
    publico, rebinding = a.http(app, [
        ("POST", "/mcp", {"json": a.llamada_jsonrpc("estadisticas", {}),
                          "headers": {**a.ACEPTA_MCP, "Host": "mcp.qtpillo.test"}}),
        ("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("estadisticas", {}),
                                   "headers": {**a.ACEPTA_MCP, "Host": "atacante.example"}}),
    ])
    assert publico.status_code == 401  # host público admitido: sigue al 401 de la credencial
    assert rebinding.status_code == 421
    assert servicio.auditorias == [] or all(r.accion != "mcp.estadisticas" for r in servicio.auditorias)


# ----------------------------------------------------------------------------- dependencias caídas


def test_base_caida_al_resolver_el_bearer_no_es_401(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)

    def caida(_hash):
        raise ErrorDominio("base_datos_no_disponible", "dependencia")

    servicio.oauth_resolver_access = caida
    (respuesta,) = a.http(app, [("POST", "/mcp/opencode", {
        "json": a.llamada_jsonrpc("estadisticas", {}),
        "headers": {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}})],
        raise_app_exceptions=False)
    assert respuesta.status_code >= 500
    assert tokens["access_token"] not in respuesta.text


def test_base_caida_al_resolver_la_api_key_es_503(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)

    def caida(_clave):
        raise ErrorDominio("base_datos_no_disponible", "dependencia")

    servicio.autenticar_cliente = caida
    (respuesta,) = a.http(app, [("POST", "/mcp/opencode", {
        "json": a.llamada_jsonrpc("estadisticas", {}),
        "headers": {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}})])
    assert respuesta.status_code == 503
    assert respuesta.json()["code"] == "base_datos_no_disponible"
    assert "api_key_invalida" not in respuesta.text and d.API_KEY not in respuesta.text


def test_jwks_caido_en_la_web_es_503(servicio) -> None:
    class JwksCaido:
        def verificar(self, _token):
            raise ErrorDominio("autenticacion_no_disponible", "dependencia")

    app = app_dual_con(servicio, verificador_jwt=JwksCaido())
    (respuesta,) = a.http(app, [("GET", "/oauth/confirmaciones", {"headers": JWT_OK})])
    assert respuesta.status_code == 503
    assert respuesta.json() == {"error": "temporarily_unavailable", "code": "autenticacion_no_disponible"}


# ----------------------------------------------------------------------------- confirmación atómica


def test_decision_fallida_deja_la_confirmacion_utilizable(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    cabeceras = {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}
    argumentos = {"numero_expediente": NUMERO, "motivo": "Placa y señal visibles en la evidencia", "codigo_confirmado": "C.02"}
    a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    (pendiente,) = a.http(app, [("GET", "/oauth/confirmaciones", {"headers": JWT_OK})])[0].json()["confirmaciones"]
    a.http(app, [("POST", f"/oauth/confirmaciones/{pendiente['id']}/confirmar", {"headers": JWT_OK})])
    servicio.decision_mcp = ErrorDominio("decision_estado_invalido", "conflicto")
    (fallida,) = a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    assert codigo_tool(fallida) == "decision_estado_invalido"
    confirmacion = next(iter(servicio.confirmaciones.values()))
    assert confirmacion["estado"] == "confirmada", "una decisión fallida no consume la confirmación"
    servicio.decision_mcp = a.decision_base()
    (reintento,) = a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    assert codigo_tool(reintento) is None
    assert confirmacion["estado"] == "aplicada"
    (repetida,) = a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    assert cuerpo_json(repetida)["result"]["structuredContent"]["repetida"] is True
    assert "registrar_decision_mcp" not in servicio.llamadas


def test_aplicada_que_no_cubre_la_decision_pide_confirmar_de_nuevo(servicio) -> None:
    app, _ = app_dual(servicio)
    client_id = dcr(app)
    tokens = conectar(app, client_id)
    cabeceras = {**a.ACEPTA_MCP, **INTEGRACION, "Authorization": f"Bearer {tokens['access_token']}"}
    argumentos = {"numero_expediente": NUMERO, "motivo": "Placa y señal visibles en la evidencia", "codigo_confirmado": "C.02"}
    a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    confirmacion = next(iter(servicio.confirmaciones.values()))
    confirmacion.update(estado="aplicada", decision_id=None)  # aplicada sin la decisión que se pide ahora
    (respuesta,) = a.http(app, [("POST", "/mcp/opencode", {"json": a.llamada_jsonrpc("aprobar", argumentos), "headers": cabeceras})])
    assert codigo_tool(respuesta) == "confirmacion_requerida"
    pendientes = a.http(app, [("GET", "/oauth/confirmaciones", {"headers": JWT_OK})])[0].json()["confirmaciones"]
    assert len(pendientes) == 1, "queda una pendiente nueva para confirmar"


# ----------------------------------------------------------------------------- costura productiva (opt-in)

@pytest.mark.integracion
def test_oauth_contra_postgres_real():
    """Costura productiva: ejerce las puertas del lote 95 contra PostgreSQL con la forma real de la base.

    Requiere `QTPILLO_MCP_TEST_INTEGRACION=1`, `SUPABASE_API_DB_URL` (rol `qtpillo_api`) y `QTPILLO_MCP_TEST_UID`
    (una cuenta real de `auth.users`); sin ellos se omite de forma explícita (nunca un falso verde).
    """
    import os
    from datetime import datetime, timedelta, timezone

    from qtpillo_adaptadores.postgres import RepositorioPostgres

    if os.environ.get("QTPILLO_MCP_TEST_INTEGRACION") != "1":
        pytest.skip("integración deshabilitada: falta QTPILLO_MCP_TEST_INTEGRACION=1 y credenciales autorizadas")
    dsn = os.environ.get("SUPABASE_API_DB_URL")
    uid = os.environ.get("QTPILLO_MCP_TEST_UID")
    if not dsn or not uid:
        pytest.skip("integración sin SUPABASE_API_DB_URL o QTPILLO_MCP_TEST_UID")

    repo = RepositorioPostgres(dsn)
    client_id = f"integracion-{uuid4().hex}"
    verifier = uuid4().hex
    ahora = datetime.now(timezone.utc)
    try:
        assert repo.oauth_registrar_cliente(client_id, "prueba", (REDIRECT,)) is True
        tx = sha256_hex(uuid4().hex)
        assert repo.oauth_crear_transaccion(tx, client_id, REDIRECT, pkce(verifier), "st", ahora + timedelta(minutes=2))
        from uuid import UUID

        assert repo.oauth_aprobar_transaccion(tx, sha256_hex(uuid4().hex), UUID(uid), ahora + timedelta(minutes=2))
        access = f"qto_{uuid4().hex}"
        refresh = f"qtr_{uuid4().hex}"
        canje = repo.oauth_canjear_codigo(
            sha256_hex("no-coincide"), client_id, REDIRECT, verifier, sha256_hex(access),
            ahora + timedelta(minutes=5), sha256_hex(refresh), ahora + timedelta(hours=8),
        )
        assert canje is None, "un código que no existe no canjea"
        transaccion = repo.oauth_transaccion(tx)
        assert transaccion is not None and transaccion.estado == "aprobada"
    finally:
        repo.oauth_revocar_grant(sha256_hex(refresh) if "refresh" in locals() else sha256_hex("ausente"))


def test_escrituras_anonimas_de_oauth_tienen_tope_por_direccion(servicio) -> None:
    app = app_dual_con(servicio, QTPILLO_MCP_OAUTH_ANONIMAS_POR_MINUTO="2")
    registro = ("POST", "/oauth/register", {"json": {"redirect_uris": [REDIRECT], "client_name": "OpenCode"}})
    respuestas = a.http(app, [registro] * 4)
    assert [r.status_code for r in respuestas] == [201, 201, 429, 429]
    assert "retry-after" in respuestas[2].headers
    assert len(servicio.clientes) == 2
    autorizar = ("GET", "/oauth/authorize", {"params": {"client_id": "x" * 20}})
    a_respuestas = a.http(app, [autorizar] * 3)
    assert [r.status_code for r in a_respuestas] == [400, 400, 429]
