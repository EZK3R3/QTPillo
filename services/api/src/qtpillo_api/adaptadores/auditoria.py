"""Auditoría con el contexto de la petición: `rol = 'api'`, `ip` y `user_agent` (≤ 200), sin romper nunca la respuesta.

`ServicioConContexto` envuelve al `RepositorioServicio` real: delega todo y, en `auditar`, añade el contexto HTTP.
Un fallo al auditar queda en el log del proceso (acción y resultado, sin datos personales). La única auditoría que
sí rompe la respuesta es la constancia del original (`registrar_constancia_original`), que no pasa por aquí.
"""

from __future__ import annotations

import logging
from typing import Any

from starlette.requests import Request

from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import RepositorioServicio

from qtpillo_api.seguridad.red import ip_cliente

LONGITUD_USER_AGENT = 200
_log = logging.getLogger("qtpillo_api.auditoria")


def contexto_de_peticion(request: Request) -> tuple[str | None, str | None]:
    """IP del cliente con la misma regla que los límites (`seguridad.red.ip_cliente`: última entrada de
    `X-Forwarded-For`, la que agrega Traefik, o el par TCP; None si no es una IP) y user agent recortado."""
    ip = ip_cliente(request)
    user_agent = request.headers.get("user-agent")
    if user_agent:
        user_agent = user_agent[:LONGITUD_USER_AGENT]
    return ip or None, user_agent or None


class ServicioConContexto:
    def __init__(self, base: RepositorioServicio, *, ip: str | None = None, user_agent: str | None = None) -> None:
        self._base = base
        self._ip = ip
        self._user_agent = user_agent

    def auditar(self, registro: RegistroAuditoria) -> None:
        try:
            con_contexto = getattr(self._base, "auditar_con_contexto", None)
            if callable(con_contexto):
                con_contexto(registro, ip=self._ip, user_agent=self._user_agent)
            else:
                self._base.auditar(registro)
        except Exception:  # noqa: BLE001 — la auditoría nunca rompe la petición
            _log.warning("auditoria no registrada accion=%s resultado=%s", registro.accion, registro.resultado)

    def __getattr__(self, nombre: str) -> Any:
        return getattr(self._base, nombre)


__all__ = ["LONGITUD_USER_AGENT", "ServicioConContexto", "contexto_de_peticion"]
