"""Broker OAuth 2.1 del canal OpenCode: metadata, DCR, code PKCE S256, tokens opacos y confirmaciones.

- `BrokerOAuth` expone las rutas Starlette del authorization server y de los endpoints que consume la
  web de QTPillo (`/autorizar-mcp` y `/confirmar-decision`). El JWT de Supabase solo se verifica aquí,
  se usa para fijar el uid y se descarta: nunca se persiste ni sale en una respuesta.
- Los access tokens son opacos (`qto_…`) de 5 min y los refresh (`qtr_…`) rotan sin extender el grant
  absoluto; en la base solo queda el SHA-256. El refresh solo rota para el `client_id` que lo obtuvo y presentar
  uno ya rotado revoca el grant completo. `/oauth/revoke` acepta un refresh o un access y revoca el grant.
  El `VerificadorOAuthOpenCode` resuelve el bearer a la identidad humana; el cliente de integración viaja en
  `X-Qtpillo-Integracion-Key`.
- Redirecciones: el registro dinámico solo admite loopback (`127.0.0.1`, `localhost`, `[::1]`, cualquier puerto; lo
  que usa OpenCode) o un origen `https://` exacto de `QTPILLO_MCP_OAUTH_REDIRECTS_PERMITIDOS`. La misma regla se
  vuelve a aplicar al autorizar, al mostrar la transacción y al aprobar: un cliente registrado con otra redirección
  no la usa.
- `/oauth/transaccion` muestra a la persona el nombre declarado del cliente (saneado) y el host al que volverá el
  código (`oauth_transaccion.v1`); aprobar deja una fila `mcp.oauth_autorizado` en `auditoria_log` sin tokens.
- `/oauth/token` con un código o un refresh que no sirven cuenta como rechazo de credencial (`ProteccionRechazos`):
  fila `mcp.oauth_token` agregada y, tras el umbral por dirección, 429 antes de tocar la base.
- Los cuerpos de las rutas OAuth se leen acotados a `LONGITUD_MAXIMA_CUERPO` (413 por `Content-Length` o por lo
  leído) antes de interpretarlos.
- Ningún error de OAuth incluye token, api key, motivo, SQL ni detalle interno; las respuestas de token
  llevan `Cache-Control: no-store`. Un fallo de dependencia (base o JWKS) es 503 `temporarily_unavailable` con su
  `code`, nunca un rechazo de credencial.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import secrets
from collections.abc import Iterable, Mapping
from datetime import timedelta
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit
from uuid import UUID

import anyio
from fastmcp.server.auth import AccessToken, TokenVerifier
from qtpillo_adaptadores.configuracion import es_loopback
from qtpillo_contratos import OauthTransaccionV1
from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import Auditor, Reloj, RepositorioServicio
from starlette.requests import ClientDisconnect, Request
from starlette.responses import JSONResponse, RedirectResponse, Response
from starlette.routing import Route

from qtpillo_mcp.middleware.auditoria import AuditorConRed, red_de_scope
from qtpillo_mcp.rechazos import ACCION_TOKEN, ProteccionRechazos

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
LONGITUD_MAXIMA_NOMBRE = 120
LONGITUD_MAXIMA_HOST = 253
ACCION_AUTORIZADO = "mcp.oauth_autorizado"
CODES_DEPENDENCIA = frozenset({"base_datos_no_disponible", "autenticacion_no_disponible"})
TIPO_FORMULARIO = "application/x-www-form-urlencoded"

NO_STORE = {"Cache-Control": "no-store"}
_log = logging.getLogger("qtpillo_mcp.oauth")


class CuerpoDemasiadoGrande(Exception):
    """El cuerpo declarado o leído supera el tope de la ruta."""


def sha256_hex(texto: str) -> str:
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()


def nuevo_opaco() -> str:
    return secrets.token_urlsafe(32)


def redirect_valida(uri: object, permitidos: Iterable[str] = ()) -> bool:
    """Loopback (`http`/`https` a `127.0.0.1`, `localhost` o `[::1]`, cualquier puerto) o un origen `https://` exacto de
    `permitidos`; nunca userinfo, fragment ni comodines."""
    if not isinstance(uri, str) or not 1 <= len(uri) <= 2000 or "*" in uri:
        return False
    try:
        partes = urlsplit(uri)
        _ = partes.port  # un puerto fuera de rango levanta ValueError
    except ValueError:
        return False
    if not partes.hostname or partes.fragment or partes.username or partes.password:
        return False
    if partes.scheme in ("http", "https") and es_loopback(partes.hostname):
        return True
    return partes.scheme == "https" and f"https://{partes.netloc.lower()}" in set(permitidos)


def redirect_host(uri: str) -> tuple[str, bool]:
    """`(host, loopback)` de una redirección ya validada: el host en minúsculas, sin puerto ni credenciales."""
    host = (urlsplit(uri).hostname or "").lower()[:LONGITUD_MAXIMA_HOST]
    return host, es_loopback(host)


def nombre_saneado(nombre: object) -> str | None:
    """Nombre declarado por el cliente para mostrarlo o auditarlo: espacios normalizados, recortado y con la forma del
    registro; si no, `None`. Nunca está verificado: es lo que el cliente dijo llamarse."""
    if not isinstance(nombre, str):
        return None
    limpio = " ".join(nombre.split())[:LONGITUD_MAXIMA_NOMBRE].strip()
    return limpio if limpio and PATRON_CLIENT_NAME.fullmatch(limpio) else None


def _json_error(error: str, *, status: int = 400, detalle: str | None = None, code: str | None = None) -> JSONResponse:
    cuerpo: dict[str, object] = {"error": error}
    if detalle is not None:
        cuerpo["error_description"] = detalle
    if code is not None:
        cuerpo["code"] = code
    return JSONResponse(cuerpo, status_code=status, headers=dict(NO_STORE))


def _no_disponible(exc: ErrorDominio) -> JSONResponse:
    """Fallo de una dependencia: 503 con su `code`, nunca un rechazo de credencial ni el detalle."""
    code = exc.code if exc.code in CODES_DEPENDENCIA else "base_datos_no_disponible"
    _log.warning("oauth no disponible code=%s", code)
    return _json_error("temporarily_unavailable", status=503, code=code)


def _fallo(exc: ErrorDominio, respuesta: Response) -> Response:
    """`respuesta` para un fallo propio del flujo; 503 si en realidad cayó una dependencia."""
    return _no_disponible(exc) if exc.tipo == "dependencia" else respuesta


async def leer_cuerpo_acotado(request: Request, limite: int = LONGITUD_MAXIMA_CUERPO) -> bytes:
    """Cuerpo completo sin pasar de `limite`: se rechaza por el `Content-Length` declarado y por lo leído."""
    declarado = request.headers.get("content-length")
    if declarado is not None and declarado.strip().isdigit() and int(declarado) > limite:
        raise CuerpoDemasiadoGrande
    leido = bytearray()
    async for trozo in request.stream():
        leido.extend(trozo)
        if len(leido) > limite:
            raise CuerpoDemasiadoGrande
    return bytes(leido)


async def _leer_json(request: Request) -> tuple[object, Response | None]:
    try:
        crudo = await leer_cuerpo_acotado(request)
    except CuerpoDemasiadoGrande:
        return None, _json_error("invalid_request", status=413, code="cuerpo_demasiado_grande")
    except ClientDisconnect:
        return None, _json_error("invalid_request")
    try:
        return json.loads(crudo.decode("utf-8")), None
    except (ValueError, UnicodeDecodeError):
        return None, _json_error("invalid_request")


async def _leer_formulario(request: Request) -> tuple[Mapping[str, str], Response | None]:
    """`application/x-www-form-urlencoded` acotado (RFC 6749 §3.2, RFC 7009 §2.1); el primer valor de cada clave."""
    tipo = (request.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    try:
        crudo = await leer_cuerpo_acotado(request)
    except CuerpoDemasiadoGrande:
        return {}, _json_error("invalid_request", status=413, code="cuerpo_demasiado_grande")
    except ClientDisconnect:
        return {}, _json_error("invalid_request")
    if tipo != TIPO_FORMULARIO:
        return {}, _json_error("invalid_request")
    try:
        pares = parse_qsl(crudo.decode("utf-8"), keep_blank_values=True, max_num_fields=20)
    except (ValueError, UnicodeDecodeError):
        return {}, _json_error("invalid_request")
    formulario: dict[str, str] = {}
    for clave, valor in pares:
        formulario.setdefault(clave, valor)
    return formulario, None


class BrokerOAuth:
    """Rutas OAuth y de confirmación; delega en `RepositorioServicio` (puertas de los lotes 95 y 126)."""

    def __init__(
        self,
        config: Any,
        servicio: RepositorioServicio,
        verificador_jwt: Any,
        reloj: Reloj,
        auditor: Auditor | None = None,
    ) -> None:
        self._config = config
        self._servicio = servicio
        self._jwt = verificador_jwt
        self._reloj = reloj
        self._auditor: Auditor = auditor if auditor is not None else servicio  # type: ignore[assignment]
        # Freno y auditoría agregada de `/oauth/token`; lo fija `crear_app_http` (el mismo que el del MCP).
        self.rechazos: ProteccionRechazos | None = None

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

    @property
    def redirects_permitidos(self) -> tuple[str, ...]:
        return tuple(getattr(self._config, "redirects_permitidos", ()) or ())

    def _redirect_admitida(self, uri: object) -> bool:
        return redirect_valida(uri, self.redirects_permitidos)

    async def _en_hilo(self, funcion: Any, *args: Any) -> Any:
        return await anyio.to_thread.run_sync(lambda: funcion(*args))

    async def _autenticar(self, request: Request) -> tuple[Usuario | None, Response | None]:
        """`(usuario, None)` con JWT Supabase real no anónimo; si no, `(None, respuesta)`: 401 sin token o inválido, 403
        anónimo y 503 si el JWKS no responde (la verificación no se pudo hacer: no es un token inválido)."""
        cabecera = request.headers.get("authorization") or ""
        if not cabecera.lower().startswith("bearer "):
            return None, _json_error("invalid_token", status=401)
        token = cabecera[7:].strip()
        if not token:
            return None, _json_error("invalid_token", status=401)
        try:
            usuario = await self._en_hilo(self._jwt.verificar, token)
        except ErrorDominio as exc:
            return None, _fallo(exc, _json_error("invalid_token", status=401))
        if usuario.anonimo:
            return None, _json_error("invalid_token", status=403)
        return usuario, None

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
        cuerpo, rechazo = await _leer_json(request)
        if rechazo is not None:
            return rechazo if rechazo.status_code == 413 else _json_error("invalid_client_metadata")
        if not isinstance(cuerpo, dict):
            return _json_error("invalid_client_metadata")
        redirects = cuerpo.get("redirect_uris")
        if (
            not isinstance(redirects, list)
            or not redirects
            or len(redirects) > MAX_REDIRECTS
            or not all(self._redirect_admitida(u) for u in redirects)
        ):
            return _json_error(
                "invalid_redirect_uri", detalle="solo loopback (127.0.0.1, localhost, [::1]) u origenes https permitidos"
            )
        nombre = nombre_saneado(cuerpo.get("client_name"))
        client_id = nuevo_opaco()
        try:
            await self._en_hilo(self._servicio.oauth_registrar_cliente, client_id, nombre, tuple(redirects))
        except ErrorDominio as exc:
            return _fallo(exc, _json_error("invalid_client_metadata", status=500))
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
            except ErrorDominio as exc:
                if exc.tipo == "dependencia":
                    return _no_disponible(exc)
                cliente = None
        # Exacta entre las registradas y admitida por la regla vigente: nunca se redirige a otra parte, ni con error.
        if cliente is None or redirect_uri not in cliente.redirect_uris or not self._redirect_admitida(redirect_uri):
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
        except ErrorDominio as exc:
            return con_error("temporarily_unavailable" if exc.tipo == "dependencia" else "server_error")
        destino = f"{self.backoffice_url}/autorizar-mcp?transaccion={transaccion}"
        return RedirectResponse(destino, status_code=302, headers=dict(NO_STORE))

    # ---------------------------------------------------------------- token / revoke

    async def _rechazar_token(self, request: Request, tipo: str) -> None:
        """Cuenta un canje o una rotación fallidos como rechazo de credencial (fila solo cuando toca, sin el token)."""
        if self.rechazos is None:
            return
        registro = RegistroAuditoria(
            accion=ACCION_TOKEN,
            actor_tipo="integracion",
            resultado="token_invalido",
            detalle={"canal": "opencode", "grant_type": tipo if tipo in ("authorization_code", "refresh_token") else "otro"},
        )
        proteccion = self.rechazos
        await anyio.to_thread.run_sync(lambda: proteccion.rechazar(request.scope, registro))

    async def token(self, request: Request) -> Response:
        if self._config.public_url is None or self._config.backoffice_url is None:
            return _json_error("temporarily_unavailable", status=503)
        formulario, rechazo = await _leer_formulario(request)
        if rechazo is not None:
            return rechazo
        tipo = str(formulario.get("grant_type") or "")
        client_id = str(formulario.get("client_id") or "")
        ahora = self._reloj.ahora()
        if tipo == "authorization_code":
            codigo = str(formulario.get("code") or "")
            redirect_uri = str(formulario.get("redirect_uri") or "")
            verifier = str(formulario.get("code_verifier") or "")
            if not (codigo and redirect_uri and verifier and PATRON_CLIENTE.fullmatch(client_id)):
                await self._rechazar_token(request, tipo)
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
            except ErrorDominio as exc:
                return _fallo(exc, _json_error("server_error", status=500))
            if canje is None:
                await self._rechazar_token(request, tipo)
                return _json_error("invalid_grant")
            return self._respuesta_tokens(access, refresh)
        if tipo == "refresh_token":
            refresh = str(formulario.get("refresh_token") or "")
            if not refresh or not PATRON_CLIENTE.fullmatch(client_id):
                await self._rechazar_token(request, tipo)
                return _json_error("invalid_request")
            access = PREFIJO_ACCESS + nuevo_opaco()
            nuevo_refresh = PREFIJO_REFRESH + nuevo_opaco()
            try:
                # Solo rota para el client_id que obtuvo el refresh; uno ya rotado revoca el grant completo.
                rotacion = await self._en_hilo(
                    self._servicio.oauth_rotar_refresh,
                    sha256_hex(refresh),
                    client_id,
                    sha256_hex(nuevo_refresh),
                    sha256_hex(access),
                    ahora + timedelta(seconds=self._config.oauth_access_ttl),
                )
            except ErrorDominio as exc:
                return _fallo(exc, _json_error("server_error", status=500))
            if rotacion is None:
                await self._rechazar_token(request, tipo)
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
        """RFC 7009: revoca el grant completo a partir de su refresh o de uno de sus access; 200 aunque no lo reconozca."""
        formulario, rechazo = await _leer_formulario(request)
        if rechazo is not None:
            return rechazo
        token = str(formulario.get("token") or "")
        if token:
            try:
                await self._en_hilo(self._servicio.oauth_revocar_grant, sha256_hex(token))
            except ErrorDominio as exc:
                if exc.tipo == "dependencia":
                    return _no_disponible(exc)
        return Response(status_code=200, headers=dict(NO_STORE))

    # ---------------------------------------------------------------- web QTPillo (JWT Supabase)

    async def transaccion(self, request: Request) -> Response:
        """Lo que la persona debe ver antes de autorizar (`oauth_transaccion.v1`).

        `{valido, expira_en, cliente_nombre, redirect_host, redirect_loopback}`: el nombre lo declara el propio cliente
        (no está verificado) y llega saneado o `null`; `redirect_host` es el host al que volverá el código. Una
        redirección que la regla vigente ya no admite deja la transacción no válida y sin host.
        """
        usuario, rechazo = await self._autenticar(request)
        if usuario is None:
            return rechazo  # type: ignore[return-value]
        transaccion = request.path_params.get("transaccion") or ""
        if not transaccion:
            return _json_error("invalid_request")
        try:
            datos = await self._en_hilo(self._servicio.oauth_transaccion, sha256_hex(transaccion))
            cliente = None if datos is None else await self._en_hilo(self._servicio.oauth_cliente, datos.client_id)
        except ErrorDominio as exc:
            return _fallo(exc, _json_error("server_error", status=500))
        if datos is None:
            return _json_error("invalid_request", status=404)
        admitida = self._redirect_admitida(datos.redirect_uri)
        host, loopback = redirect_host(datos.redirect_uri) if admitida else ("", False)
        salida = OauthTransaccionV1.model_validate(
            {
                "valido": datos.estado == "pendiente" and datos.expira_en > self._reloj.ahora() and admitida,
                "expira_en": datos.expira_en.isoformat(),
                "cliente_nombre": nombre_saneado(cliente.nombre if cliente is not None else None),
                "redirect_host": host or None,
                "redirect_loopback": loopback,
            }
        )
        return JSONResponse(salida.model_dump(mode="json"), headers=dict(NO_STORE))

    async def aprobar(self, request: Request) -> Response:
        usuario, rechazo = await self._autenticar(request)
        if usuario is None:
            return rechazo  # type: ignore[return-value]
        cuerpo, rechazo = await _leer_json(request)
        if rechazo is not None:
            return rechazo
        transaccion = str((cuerpo or {}).get("transaccion") or "") if isinstance(cuerpo, dict) else ""
        if not transaccion:
            return _json_error("invalid_request")
        try:
            datos = await self._en_hilo(self._servicio.oauth_transaccion, sha256_hex(transaccion))
        except ErrorDominio as exc:
            return _fallo(exc, _json_error("server_error", status=500))
        if datos is None or datos.estado != "pendiente" or datos.expira_en <= self._reloj.ahora():
            return _json_error("invalid_request", status=409)
        if not self._redirect_admitida(datos.redirect_uri):
            return _json_error("invalid_request", status=409, detalle="redirect_uri no admitida")
        codigo = nuevo_opaco()
        expira = self._reloj.ahora() + timedelta(seconds=self._config.oauth_codigo_ttl)
        try:
            aprobada = await self._en_hilo(
                self._servicio.oauth_aprobar_transaccion, sha256_hex(transaccion), sha256_hex(codigo), usuario.uid, expira
            )
        except ErrorDominio as exc:
            return _fallo(exc, _json_error("server_error", status=500))
        if not aprobada:
            return _json_error("invalid_request", status=409)
        await self._auditar_autorizacion(request, usuario, datos.client_id, datos.redirect_uri)
        consulta = urlencode({"code": codigo, "state": datos.state})
        separador = "&" if "?" in datos.redirect_uri else "?"
        return JSONResponse({"redirect_uri": f"{datos.redirect_uri}{separador}{consulta}"}, headers=dict(NO_STORE))

    async def _auditar_autorizacion(self, request: Request, usuario: Usuario, client_id: str, redirect_uri: str) -> None:
        """Fila `mcp.oauth_autorizado`: la persona, el cliente OAuth (identificador público) y el host de retorno;
        nunca el código, la transacción, el JWT ni un token."""
        host, loopback = redirect_host(redirect_uri)
        try:
            cliente = await self._en_hilo(self._servicio.oauth_cliente, client_id)
        except ErrorDominio:
            cliente = None
        detalle: dict[str, object] = {
            "canal": "opencode",
            "oauth_client_id": client_id,
            "redirect_host": host,
            "redirect_loopback": loopback,
        }
        nombre = nombre_saneado(cliente.nombre if cliente is not None else None)
        if nombre is not None:
            detalle["cliente_nombre"] = nombre
        registro = RegistroAuditoria(
            accion=ACCION_AUTORIZADO, actor_tipo="integracion", resultado="ok", actor_id=usuario.uid, detalle=detalle
        )
        auditor = AuditorConRed(self._auditor, red_de_scope(request.scope))
        await anyio.to_thread.run_sync(lambda: auditar_sin_fallar(auditor, registro))

    async def cancelar(self, request: Request) -> Response:
        usuario, rechazo = await self._autenticar(request)
        if usuario is None:
            return rechazo  # type: ignore[return-value]
        cuerpo, rechazo = await _leer_json(request)
        if rechazo is not None:
            return rechazo
        transaccion = str((cuerpo or {}).get("transaccion") or "") if isinstance(cuerpo, dict) else ""
        if not transaccion:
            return _json_error("invalid_request")
        try:
            await self._en_hilo(self._servicio.oauth_cancelar_transaccion, sha256_hex(transaccion))
        except ErrorDominio as exc:
            if exc.tipo == "dependencia":
                return _no_disponible(exc)
        return JSONResponse({"cancelada": True}, headers=dict(NO_STORE))

    async def confirmaciones(self, request: Request) -> Response:
        usuario, rechazo = await self._autenticar(request)
        if usuario is None:
            return rechazo  # type: ignore[return-value]
        try:
            pendientes = await self._en_hilo(self._servicio.confirmacion_pendientes, usuario.uid)
        except ErrorDominio as exc:
            return _fallo(exc, _json_error("server_error", status=500))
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
        usuario, rechazo = await self._autenticar(request)
        if usuario is None:
            return rechazo  # type: ignore[return-value]
        crudo = request.path_params.get("confirmacion") or ""
        try:
            confirmacion_id = UUID(crudo)
        except (ValueError, TypeError):
            return _json_error("invalid_request")
        try:
            if confirmar:
                expira = self._reloj.ahora() + timedelta(seconds=self._config.confirmacion_ttl)
                ok = await self._en_hilo(self._servicio.confirmacion_confirmar, confirmacion_id, usuario.uid, expira)
            else:
                ok = await self._en_hilo(self._servicio.confirmacion_cancelar, confirmacion_id, usuario.uid)
        except ErrorDominio as exc:
            return _fallo(exc, _json_error("server_error", status=500))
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
    """`verify_token(qto_…)` → `AccessToken(client_id=<oauth client>, claims={'uid'})` o `None`.

    Una caída de la base al resolver el token NO es un token inválido: se propaga y el transporte responde un error de
    servidor (como `VerificadorApiKey` en el canal legado), sin el token ni el detalle.
    """

    def __init__(self, servicio: RepositorioServicio) -> None:
        super().__init__()
        self._servicio = servicio

    async def verify_token(self, token: str) -> AccessToken | None:
        if not isinstance(token, str) or not PATRON_ACCESS.fullmatch(token):
            return None
        try:
            acceso = await anyio.to_thread.run_sync(lambda: self._servicio.oauth_resolver_access(sha256_hex(token)))
        except ErrorDominio as exc:
            if exc.tipo != "dependencia":
                return None
            _log.warning("resolucion oauth no disponible code=%s", exc.code)
            raise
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
    "ACCION_AUTORIZADO",
    "CABECERA_INTEGRACION",
    "LONGITUD_MAXIMA_CUERPO",
    "NO_STORE",
    "PATRON_ACCESS",
    "PREFIJO_ACCESS",
    "PREFIJO_REFRESH",
    "BrokerOAuth",
    "VerificadorOAuthOpenCode",
    "leer_cuerpo_acotado",
    "nombre_saneado",
    "nuevo_opaco",
    "redirect_host",
    "redirect_valida",
    "sha256_hex",
    "usuario_oauth_de_token",
]
