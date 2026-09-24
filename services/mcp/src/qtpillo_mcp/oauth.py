"""Broker OAuth 2.1 del canal OpenCode: metadata, DCR, code PKCE S256, tokens opacos y confirmaciones.

- `BrokerOAuth` expone las rutas Starlette del authorization server y de los endpoints que consume la
  web de QTPillo (`/autorizar-mcp` y `/confirmar-decision`). El JWT de Supabase solo se verifica aquí,
  se usa para fijar el uid y se descarta: nunca se persiste ni sale en una respuesta.
- Los access tokens son opacos (`qto_…`) de 5 min y los refresh (`qtr_…`) rotan sin extender el grant
  absoluto; en la base solo queda el SHA-256. El `VerificadorOAuthOpenCode` resuelve el bearer a la
  identidad humana; el cliente de integración viaja en `X-Qtpillo-Integracion-Key`.
- Ningún error de OAuth incluye token, api key, motivo, SQL ni detalle interno; las respuestas de token
  llevan `Cache-Control: no-store`.
"""

from __future__ import annotations

import hashlib
import re
import secrets
from datetime import timedelta
from typing import Any
from urllib.parse import urlencode, urlsplit

import anyio
from fastmcp.server.auth import AccessToken, TokenVerifier
from qtpillo_adaptadores.configuracion import es_loopback
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.puertos import Reloj, RepositorioServicio
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse, Response
from starlette.routing import Route

PREFIJO_ACCESS = "qto_"
PREFIJO_REFRESH = "qtr_"
PATRON_ACCESS = re.compile(r"^qto_[A-Za-z0-9_-]{20,200}$")
PATRON_HASH = re.compile(r"^[0-9a-f]{64}$")
PATRON_CHALLENGE = re.compile(r"^[A-Za-z0-9._~-]{43,128}$")
PATRON_CLIENTE = re.compile(r"^[A-Za-z0-9._~-]{20,200}$")
PATRON_STATE = re.compile(r"^[A-Za-z0-9._~+/-]{1,200}$")
PATRON_CLIENT_NAME = re.compile(r"^[\w .:()/-]{1,120}$")
CABECERA_INTEGRACION = "X-Qtpillo-Integracion-Key"
MAX_REDIRECTS = 10
LONGITUD_MAXIMA_CUERPO = 8192

NO_STORE = {"Cache-Control": "no-store"}


def sha256_hex(texto: str) -> str:
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()


def nuevo_opaco() -> str:
    return secrets.token_urlsafe(32)


def redirect_valida(uri: object) -> bool:
    """HTTPS sin userinfo ni fragment, o HTTP solo loopback; sin comodines."""
    if not isinstance(uri, str) or not 1 <= len(uri) <= 2000 or "*" in uri:
        return False
    partes = urlsplit(uri)
    if not partes.hostname or partes.fragment or partes.username or partes.password:
        return False
    if partes.scheme == "https":
        return True
    return partes.scheme == "http" and es_loopback(partes.hostname)


def _json_error(error: str, *, status: int = 400, detalle: str | None = None) -> JSONResponse:
    cuerpo: dict[str, object] = {"error": error}
    if detalle is not None:
        cuerpo["error_description"] = detalle
    return JSONResponse(cuerpo, status_code=status, headers=dict(NO_STORE))


class BrokerOAuth:
    """Rutas OAuth y de confirmación; delega en `RepositorioServicio` (puertas del lote 95)."""

    def __init__(self, config: Any, servicio: RepositorioServicio, verificador_jwt: Any, reloj: Reloj) -> None:
        self._config = config
        self._servicio = servicio
        self._jwt = verificador_jwt
        self._reloj = reloj

    # ---------------------------------------------------------------- auxiliares

    @property
    def public_url(self) -> str:
        return str(self._config.public_url).rstrip("/")

    @property
    def backoffice_url(self) -> str:
        return str(self._config.backoffice_url).rstrip("/")

    @property
    def servicio(self) -> RepositorioServicio:
        return self._servicio

    @property
    def metadata_recurso_url(self) -> str:
        return f"{self.public_url}/.well-known/oauth-protected-resource/mcp/opencode"

    async def _en_hilo(self, funcion: Any, *args: Any) -> Any:
        return await anyio.to_thread.run_sync(lambda: funcion(*args))

    async def _autenticar(self, request: Request) -> tuple[Usuario | None, int]:
        """`(usuario, 0)` con JWT Supabase real no anónimo; `(None, 401)` sin/inválido; `(None, 403)` anónimo."""
        cabecera = request.headers.get("authorization") or ""
        if not cabecera.lower().startswith("bearer "):
            return None, 401
        token = cabecera[7:].strip()
        if not token:
            return None, 401
        try:
            usuario = await self._en_hilo(self._jwt.verificar, token)
        except ErrorDominio:
            return None, 401
        if usuario.anonimo:
            return None, 403
        return usuario, 0

    # ---------------------------------------------------------------- metadata

    async def metadata_recurso(self, _request: Request) -> JSONResponse:
        return JSONResponse(
            {
                "resource": f"{self.public_url}/mcp/opencode",
                "authorization_servers": [self.public_url],
                "bearer_methods_supported": ["header"],
            },
            headers=dict(NO_STORE),
        )

    async def metadata_autorizacion(self, _request: Request) -> JSONResponse:
        return JSONResponse(
            {
                "issuer": self.public_url,
                "authorization_endpoint": f"{self.public_url}/oauth/authorize",
                "token_endpoint": f"{self.public_url}/oauth/token",
                "registration_endpoint": f"{self.public_url}/oauth/register",
                "revocation_endpoint": f"{self.public_url}/oauth/revoke",
                "response_types_supported": ["code"],
                "grant_types_supported": ["authorization_code", "refresh_token"],
                "code_challenge_methods_supported": ["S256"],
                "token_endpoint_auth_methods_supported": ["none"],
            },
            headers=dict(NO_STORE),
        )

    # ---------------------------------------------------------------- DCR

    async def registrar(self, request: Request) -> Response:
        if self._config.public_url is None or self._config.backoffice_url is None:
            return _json_error("temporarily_unavailable", status=503)
        try:
            cuerpo = await request.json()
        except (ValueError, TypeError):
            return _json_error("invalid_client_metadata")
        if not isinstance(cuerpo, dict):
            return _json_error("invalid_client_metadata")
        redirects = cuerpo.get("redirect_uris")
        nombre = cuerpo.get("client_name")
        if (
            not isinstance(redirects, list)
            or not redirects
            or len(redirects) > MAX_REDIRECTS
            or not all(redirect_valida(u) for u in redirects)
        ):
            return _json_error("invalid_redirect_uri")
        if nombre is not None and (not isinstance(nombre, str) or not PATRON_CLIENT_NAME.fullmatch(nombre)):
            nombre = None
        client_id = nuevo_opaco()
        try:
            await self._en_hilo(self._servicio.oauth_registrar_cliente, client_id, nombre, tuple(redirects))
        except ErrorDominio:
            return _json_error("invalid_client_metadata", status=500)
        return JSONResponse(
            {
                "client_id": client_id,
                "client_name": nombre,
                "redirect_uris": redirects,
                "token_endpoint_auth_method": "none",
                "grant_types": ["authorization_code", "refresh_token"],
                "response_types": ["code"],
            },
            status_code=201,
            headers=dict(NO_STORE),
        )

    # ---------------------------------------------------------------- authorize

    async def autorizar(self, request: Request) -> Response:
        if self._config.public_url is None or self._config.backoffice_url is None:
            return _json_error("temporarily_unavailable", status=503)
        parametros = request.query_params
        client_id = parametros.get("client_id") or ""
        redirect_uri = parametros.get("redirect_uri") or ""
        state = parametros.get("state") or ""
        challenge = parametros.get("code_challenge") or ""
        metodo = parametros.get("code_challenge_method") or ""

        cliente = None
        if PATRON_CLIENTE.fullmatch(client_id):
            try:
                cliente = await self._en_hilo(self._servicio.oauth_cliente, client_id)
            except ErrorDominio:
                cliente = None
        if cliente is None or redirect_uri not in cliente.redirect_uris:
            return _json_error("invalid_request", detalle="cliente o redirect_uri desconocidos")

        def con_error(error: str) -> Response:
            consulta = urlencode({"error": error, **({"state": state} if state else {})})
            return RedirectResponse(f"{redirect_uri}{'&' if '?' in redirect_uri else '?'}{consulta}", status_code=302)

        if parametros.get("response_type") != "code":
            return con_error("unsupported_response_type")
        if not PATRON_STATE.fullmatch(state) or state == "":
            return con_error("invalid_request")
        if metodo != "S256" or not PATRON_CHALLENGE.fullmatch(challenge):
            return con_error("invalid_request")

        transaccion = nuevo_opaco()
        expira = self._reloj.ahora() + timedelta(seconds=self._config.oauth_codigo_ttl)
        try:
            await self._en_hilo(
                self._servicio.oauth_crear_transaccion,
                sha256_hex(transaccion),
                client_id,
                redirect_uri,
                challenge,
                state,
                expira,
            )
        except ErrorDominio:
            return con_error("server_error")
        destino = f"{self.backoffice_url}/autorizar-mcp?transaccion={transaccion}"
        return RedirectResponse(destino, status_code=302, headers=dict(NO_STORE))

    # ---------------------------------------------------------------- token / revoke

    async def token(self, request: Request) -> Response:
        if self._config.public_url is None or self._config.backoffice_url is None:
            return _json_error("temporarily_unavailable", status=503)
        formulario = await request.form()
        tipo = str(formulario.get("grant_type") or "")
        client_id = str(formulario.get("client_id") or "")
        ahora = self._reloj.ahora()
        if tipo == "authorization_code":
            codigo = str(formulario.get("code") or "")
            redirect_uri = str(formulario.get("redirect_uri") or "")
            verifier = str(formulario.get("code_verifier") or "")
            if not (codigo and redirect_uri and verifier and PATRON_CLIENTE.fullmatch(client_id)):
                return _json_error("invalid_request")
            access = PREFIJO_ACCESS + nuevo_opaco()
            refresh = PREFIJO_REFRESH + nuevo_opaco()
            try:
                canje = await self._en_hilo(
                    self._servicio.oauth_canjear_codigo,
                    sha256_hex(codigo),
                    client_id,
                    redirect_uri,
                    verifier,
                    sha256_hex(access),
                    ahora + timedelta(seconds=self._config.oauth_access_ttl),
                    sha256_hex(refresh),
                    ahora + timedelta(seconds=self._config.oauth_refresh_ttl),
                )
            except ErrorDominio:
                return _json_error("server_error", status=500)
            if canje is None:
                return _json_error("invalid_grant")
            return self._respuesta_tokens(access, refresh)
        if tipo == "refresh_token":
            refresh = str(formulario.get("refresh_token") or "")
            if not refresh or not PATRON_CLIENTE.fullmatch(client_id):
                return _json_error("invalid_request")
            access = PREFIJO_ACCESS + nuevo_opaco()
            nuevo_refresh = PREFIJO_REFRESH + nuevo_opaco()
            try:
                rotacion = await self._en_hilo(
                    self._servicio.oauth_rotar_refresh,
                    sha256_hex(refresh),
                    sha256_hex(nuevo_refresh),
                    sha256_hex(access),
                    ahora + timedelta(seconds=self._config.oauth_access_ttl),
                )
            except ErrorDominio:
                return _json_error("server_error", status=500)
            if rotacion is None:
                return _json_error("invalid_grant")
            return self._respuesta_tokens(access, nuevo_refresh)
        return _json_error("unsupported_grant_type")

    def _respuesta_tokens(self, access: str, refresh: str) -> JSONResponse:
        return JSONResponse(
            {
                "access_token": access,
                "token_type": "Bearer",
                "expires_in": self._config.oauth_access_ttl,
                "refresh_token": refresh,
            },
            headers=dict(NO_STORE),
        )

    async def revocar(self, request: Request) -> Response:
        formulario = await request.form()
        token = str(formulario.get("token") or "")
        if token:
            try:
                await self._en_hilo(self._servicio.oauth_revocar_grant, sha256_hex(token))
            except ErrorDominio:
                pass
        return Response(status_code=200, headers=dict(NO_STORE))

    # ---------------------------------------------------------------- web QTPillo (JWT Supabase)

    async def transaccion(self, request: Request) -> Response:
        usuario, estado = await self._autenticar(request)
        if usuario is None:
            return _json_error("invalid_token", status=estado)
        transaccion = request.path_params.get("transaccion") or ""
        if not transaccion:
            return _json_error("invalid_request")
        try:
            datos = await self._en_hilo(self._servicio.oauth_transaccion, sha256_hex(transaccion))
        except ErrorDominio:
            return _json_error("server_error", status=500)
        if datos is None:
            return _json_error("invalid_request", status=404)
        vigente = datos.estado == "pendiente" and datos.expira_en > self._reloj.ahora()
        return JSONResponse({"valido": vigente, "expira_en": datos.expira_en.isoformat()}, headers=dict(NO_STORE))

    async def aprobar(self, request: Request) -> Response:
        usuario, estado = await self._autenticar(request)
        if usuario is None:
            return _json_error("invalid_token", status=estado)
        try:
            cuerpo = await request.json()
        except (ValueError, TypeError):
            return _json_error("invalid_request")
        transaccion = str((cuerpo or {}).get("transaccion") or "") if isinstance(cuerpo, dict) else ""
        if not transaccion:
            return _json_error("invalid_request")
        try:
            datos = await self._en_hilo(self._servicio.oauth_transaccion, sha256_hex(transaccion))
        except ErrorDominio:
            return _json_error("server_error", status=500)
        if datos is None or datos.estado != "pendiente" or datos.expira_en <= self._reloj.ahora():
            return _json_error("invalid_request", status=409)
        codigo = nuevo_opaco()
        expira = self._reloj.ahora() + timedelta(seconds=self._config.oauth_codigo_ttl)
        try:
            aprobada = await self._en_hilo(
                self._servicio.oauth_aprobar_transaccion, sha256_hex(transaccion), sha256_hex(codigo), usuario.uid, expira
            )
        except ErrorDominio:
            return _json_error("server_error", status=500)
        if not aprobada:
            return _json_error("invalid_request", status=409)
        consulta = urlencode({"code": codigo, "state": datos.state})
        separador = "&" if "?" in datos.redirect_uri else "?"
        return JSONResponse({"redirect_uri": f"{datos.redirect_uri}{separador}{consulta}"}, headers=dict(NO_STORE))

    async def cancelar(self, request: Request) -> Response:
        usuario, estado = await self._autenticar(request)
        if usuario is None:
            return _json_error("invalid_token", status=estado)
        try:
            cuerpo = await request.json()
        except (ValueError, TypeError):
            return _json_error("invalid_request")
        transaccion = str((cuerpo or {}).get("transaccion") or "") if isinstance(cuerpo, dict) else ""
        if not transaccion:
            return _json_error("invalid_request")
        try:
            await self._en_hilo(self._servicio.oauth_cancelar_transaccion, sha256_hex(transaccion))
        except ErrorDominio:
            pass
        return JSONResponse({"cancelada": True}, headers=dict(NO_STORE))

    async def confirmaciones(self, request: Request) -> Response:
        usuario, estado = await self._autenticar(request)
        if usuario is None:
            return _json_error("invalid_token", status=estado)
        try:
            pendientes = await self._en_hilo(self._servicio.confirmacion_pendientes, usuario.uid)
        except ErrorDominio:
            return _json_error("server_error", status=500)
        return JSONResponse(
            {
                "confirmaciones": [
                    {
                        "id": str(c.id),
                        "numero_expediente": c.numero_expediente,
                        "accion": c.accion,
                        "expira_en": c.expira_en.isoformat(),
                    }
                    for c in pendientes
                ]
            },
            headers=dict(NO_STORE),
        )

    async def _marcar_confirmacion(self, request: Request, *, confirmar: bool) -> Response:
        usuario, estado = await self._autenticar(request)
        if usuario is None:
            return _json_error("invalid_token", status=estado)
        crudo = request.path_params.get("confirmacion") or ""
        try:
            from uuid import UUID

            confirmacion_id = UUID(crudo)
        except (ValueError, TypeError):
            return _json_error("invalid_request")
        try:
            if confirmar:
                expira = self._reloj.ahora() + timedelta(seconds=self._config.confirmacion_ttl)
                ok = await self._en_hilo(self._servicio.confirmacion_confirmar, confirmacion_id, usuario.uid, expira)
            else:
                ok = await self._en_hilo(self._servicio.confirmacion_cancelar, confirmacion_id, usuario.uid)
        except ErrorDominio:
            return _json_error("server_error", status=500)
        if not ok:
            return _json_error("invalid_request", status=409)
        return JSONResponse({"estado": "confirmada" if confirmar else "cancelada"}, headers=dict(NO_STORE))

    async def confirmacion_confirmar(self, request: Request) -> Response:
        return await self._marcar_confirmacion(request, confirmar=True)

    async def confirmacion_cancelar(self, request: Request) -> Response:
        return await self._marcar_confirmacion(request, confirmar=False)

    # ---------------------------------------------------------------- rutas

    def rutas(self) -> list[Route]:
        return [
            Route("/.well-known/oauth-protected-resource/mcp/opencode", self.metadata_recurso, methods=["GET"]),
            Route("/.well-known/oauth-authorization-server", self.metadata_autorizacion, methods=["GET"]),
            Route("/oauth/register", self.registrar, methods=["POST"]),
            Route("/oauth/authorize", self.autorizar, methods=["GET"]),
            Route("/oauth/token", self.token, methods=["POST"]),
            Route("/oauth/revoke", self.revocar, methods=["POST"]),
            Route("/oauth/transaccion/{transaccion}", self.transaccion, methods=["GET"]),
            Route("/oauth/aprobar", self.aprobar, methods=["POST"]),
            Route("/oauth/cancelar", self.cancelar, methods=["POST"]),
            Route("/oauth/confirmaciones", self.confirmaciones, methods=["GET"]),
            Route("/oauth/confirmaciones/{confirmacion}/confirmar", self.confirmacion_confirmar, methods=["POST"]),
            Route("/oauth/confirmaciones/{confirmacion}/cancelar", self.confirmacion_cancelar, methods=["POST"]),
        ]


class VerificadorOAuthOpenCode(TokenVerifier):
    """`verify_token(qto_…)` → `AccessToken(client_id=<oauth client>, claims={'uid'})` o `None`."""

    def __init__(self, servicio: RepositorioServicio) -> None:
        super().__init__()
        self._servicio = servicio

    async def verify_token(self, token: str) -> AccessToken | None:
        if not isinstance(token, str) or not PATRON_ACCESS.fullmatch(token):
            return None
        try:
            acceso = await anyio.to_thread.run_sync(lambda: self._servicio.oauth_resolver_access(sha256_hex(token)))
        except ErrorDominio:
            return None
        if acceso is None:
            return None
        return AccessToken(token=token, client_id=acceso.client_id, scopes=[], claims={"uid": str(acceso.uid)})


def usuario_oauth_de_token(token: AccessToken | None) -> Usuario | None:
    """`Usuario` OAuth a partir de los claims mínimos del access token; `jwt` queda vacío y no se reinyecta."""
    if token is None:
        return None
    uid = (token.claims or {}).get("uid")
    if not isinstance(uid, str):
        return None
    try:
        from uuid import UUID

        identificador = UUID(uid)
    except (ValueError, TypeError):
        return None
    return Usuario(
        uid=identificador,
        anonimo=False,
        jwt="",
        claims={"sub": uid, "role": "authenticated", "is_anonymous": False},
    )


__all__ = [
    "CABECERA_INTEGRACION",
    "NO_STORE",
    "PATRON_ACCESS",
    "PREFIJO_ACCESS",
    "PREFIJO_REFRESH",
    "BrokerOAuth",
    "VerificadorOAuthOpenCode",
    "nuevo_opaco",
    "redirect_valida",
    "sha256_hex",
    "usuario_oauth_de_token",
]
