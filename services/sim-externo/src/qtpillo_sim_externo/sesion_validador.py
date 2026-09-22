"""Sesión del validador humano en cuyo nombre decide el sistema externo (password grant de GoTrue).

`POST {SUPABASE_URL}/auth/v1/token?grant_type=password` con `apikey: <SUPABASE_ANON_KEY>` y
`{email, password}` de `QTPILLO_VALIDADOR_EMAIL`/`QTPILLO_VALIDADOR_PASSWORD` → `access_token`. El token vive solo en
memoria de esta instancia durante la corrida: nunca se imprime, se registra, se escribe en el informe ni se envía al
receptor. El servidor lo verifica (JWKS, `aud`, `iss`, `exp`, rol validador o administrador); aquí no se decodifica.
"""

from __future__ import annotations

import asyncio

from qtpillo_sim_externo.cliente_rest import FabricaHttp

RUTA_TOKEN = "/auth/v1/token"


class ErrorSesionValidador(RuntimeError):
    """GoTrue no entregó un token; el mensaje lleva solo el estado HTTP, nunca el correo ni la contraseña."""


class SesionValidador:
    def __init__(self, supabase_url: str, anon_key: str, email: str, password: str, fabrica: FabricaHttp) -> None:
        self._url = supabase_url.rstrip("/") + RUTA_TOKEN
        self._anon = anon_key
        self._email = email
        self._password = password
        self._fabrica = fabrica
        self._token: str | None = None
        self._candado = asyncio.Lock()

    def __repr__(self) -> str:
        return f"SesionValidador(url={self._url!r}, token={'<obtenido>' if self._token else None})"

    __str__ = __repr__

    async def token(self) -> str:
        """`access_token` del validador; se pide una vez por corrida."""
        async with self._candado:
            if self._token is None:
                self._token = await self._solicitar()
            return self._token

    async def _solicitar(self) -> str:
        async with self._fabrica({"apikey": self._anon, "Content-Type": "application/json"}) as http:
            try:
                respuesta = await http.post(
                    self._url, params={"grant_type": "password"}, json={"email": self._email, "password": self._password}
                )
            except Exception:  # noqa: BLE001 — sin encadenar: la excepción original podría repetir el cuerpo
                raise ErrorSesionValidador("GoTrue no responde") from None
        if respuesta.status_code != 200:
            raise ErrorSesionValidador(f"GoTrue rechazó el password grant (HTTP {respuesta.status_code})")
        try:
            token = respuesta.json().get("access_token")
        except (ValueError, AttributeError):
            token = None
        if not isinstance(token, str) or not token:
            raise ErrorSesionValidador("GoTrue no devolvió access_token")
        return token


__all__ = ["ErrorSesionValidador", "SesionValidador"]
