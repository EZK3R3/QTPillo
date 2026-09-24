"""Identidad del cliente de integración: api key → `autenticar_cliente_integracion()` (DA-44).

- HTTP: `VerificadorApiKey` (un `TokenVerifier` de FastMCP) recibe el Bearer de cada petición. Una clave sin la forma
  `qtp_<64 hex>` se rechaza sin tocar la base; una clave desconocida, inactiva o vencida también (`None` → 401
  `api_key_invalida`). Un fallo de dependencia al resolver la clave (p. ej. `base_datos_no_disponible`) NO se enmascara
  como rechazo de credencial: se propaga y el transporte responde un error de servidor (no 401). La clave solo viaja a
  la función de la base; nunca se registra ni se compara aquí.
- stdio: el proceso se autentica una vez al arrancar con `QTPILLO_MCP_API_KEY` y todas las llamadas actúan por ese
  cliente (`cliente_fijo`); sin clave válida el proceso termina.

`cliente_de_peticion(fijo)` resuelve el cliente de la llamada en curso: primero el token HTTP verificado, después el
cliente fijo; `None` si no hay identidad.
"""

from __future__ import annotations

import logging
from uuid import UUID

import anyio
from fastmcp.server.auth import AccessToken, TokenVerifier
from fastmcp.server.dependencies import get_access_token
from qtpillo_dominio.casos_uso.integracion import PATRON_API_KEY, autenticar_cliente
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion
from qtpillo_dominio.puertos import RepositorioServicio

_log = logging.getLogger("qtpillo_mcp.autenticacion")


class VerificadorApiKey(TokenVerifier):
    """`verify_token(api_key)` → `AccessToken(client_id=<uuid>, scopes=<ordenados>, claims={'nombre'})` o `None`."""

    def __init__(self, servicio: RepositorioServicio) -> None:
        super().__init__()
        self._servicio = servicio

    async def verify_token(self, token: str) -> AccessToken | None:
        if not isinstance(token, str) or not PATRON_API_KEY.fullmatch(token):
            return None
        try:
            cliente = await anyio.to_thread.run_sync(lambda: autenticar_cliente(token, servicio=self._servicio))
        except ErrorDominio as exc:
            if exc.code == "api_key_invalida":
                return None
            # Fallo de dependencia al resolver la clave (p. ej. `base_datos_no_disponible`): NO es un rechazo de
            # credencial, así que no se convierte en `None` (que FastMCP respondería como 401 `api_key_invalida`).
            # Se propaga y el transporte responde un error de servidor sin exponer el código, el detalle ni la clave.
            _log.warning("autenticacion no disponible code=%s", exc.code)
            raise
        return AccessToken(
            token=token,
            client_id=str(cliente.id),
            scopes=sorted(cliente.scopes),
            claims={"nombre": cliente.nombre},
        )


def cliente_desde_token(token: AccessToken | None) -> ClienteIntegracion | None:
    if token is None:
        return None
    try:
        cliente_id = UUID(token.client_id)
    except (ValueError, TypeError):
        return None
    nombre = str((token.claims or {}).get("nombre") or "")
    return ClienteIntegracion(id=cliente_id, nombre=nombre, scopes=frozenset(token.scopes))


def cliente_de_peticion(fijo: ClienteIntegracion | None) -> ClienteIntegracion | None:
    """Cliente de la llamada en curso: token HTTP verificado o, en stdio, el cliente autenticado al arrancar."""
    return cliente_desde_token(get_access_token()) or fijo


__all__ = ["VerificadorApiKey", "cliente_de_peticion", "cliente_desde_token"]
