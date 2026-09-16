"""Variables de entorno del simulador (design-anexo §9) y guardas de host e identidad.

Ningún valor secreto sale por `repr`, logs ni errores. La guarda de host impide apuntar a
un proyecto Supabase ajeno al reto: solo `<ref>.supabase.co`, `db.<ref>.supabase.co`, el
pooler de Supavisor con usuario `<rol>.<ref>` [I] y loopback.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Mapping
from urllib.parse import urlsplit

REF_POR_DEFECTO = "tbfavkyhghnxzjtbtedt"
HOSTS_LOCALES = ("localhost", "127.0.0.1", "::1")
SIMULADOR_ID_POR_DEFECTO = "simulador-dev"
PATRON_SIMULADOR_ID = re.compile(r"^[a-z0-9_-]{3,40}$")

VARIABLES = {
    "supabase_url": "SUPABASE_URL",
    "anon_key": "SUPABASE_ANON_KEY",
    "service_role_key": "SUPABASE_SERVICE_ROLE_KEY",
    "db_url": "QTPILLO_SIMULADOR_DB_URL",
    "admin_email": "QTPILLO_ADMIN_EMAIL",
    "admin_password": "QTPILLO_ADMIN_PASSWORD",
}
SECRETOS = ("anon_key", "service_role_key", "db_url", "admin_email", "admin_password")


class ConfiguracionInvalida(Exception):
    """Configuración ausente o fuera de la guarda; la CLI termina con código 2."""

    codigo_salida = 2


def _limpio(valor: str | None) -> str | None:
    if valor is None:
        return None
    valor = valor.strip()
    return valor or None


def host_permitido(host: str | None, refs: tuple[str, ...], *, usuario: str | None = None) -> bool:
    """Guarda de proyecto: loopback, `<ref>.supabase.co`, `db.<ref>.supabase.co` o pooler con `<rol>.<ref>`."""
    if not host:
        return False
    host = host.lower().strip("[]")
    if host in HOSTS_LOCALES:
        return True
    for ref in refs:
        if host in (f"{ref}.supabase.co", f"db.{ref}.supabase.co"):
            return True
        # [I] Supavisor: host compartido por región; la pertenencia al proyecto va en el usuario.
        if host.endswith(".pooler.supabase.com") and usuario and usuario.endswith(f".{ref}"):
            return True
    return False


def partes_url(url: str) -> tuple[str | None, str | None]:
    """(host, usuario) de una URL http(s) o postgres(ql), sin exponer la contraseña."""
    try:
        partes = urlsplit(url)
    except ValueError:
        return None, None
    return partes.hostname, partes.username


@dataclass(frozen=True, repr=False)
class Configuracion:
    supabase_url: str | None
    anon_key: str | None
    service_role_key: str | None
    db_url: str | None
    admin_email: str | None
    admin_password: str | None
    simulador_id: str
    refs_permitidos: tuple[str, ...]

    @classmethod
    def desde_entorno(cls, entorno: Mapping[str, str]) -> "Configuracion":
        simulador_id = _limpio(entorno.get("QTPILLO_SIMULADOR_ID")) or SIMULADOR_ID_POR_DEFECTO
        if not PATRON_SIMULADOR_ID.match(simulador_id):
            raise ConfiguracionInvalida(
                "QTPILLO_SIMULADOR_ID debe cumplir ^[a-z0-9_-]{3,40}$"
            )
        refs_crudos = _limpio(entorno.get("QTPILLO_SUPABASE_REFS_PERMITIDOS")) or REF_POR_DEFECTO
        refs = tuple(r.strip().lower() for r in refs_crudos.split(",") if r.strip())
        supabase_url = _limpio(entorno.get("SUPABASE_URL"))
        if supabase_url:
            supabase_url = supabase_url.rstrip("/")
        return cls(
            supabase_url=supabase_url,
            anon_key=_limpio(entorno.get("SUPABASE_ANON_KEY")),
            service_role_key=_limpio(entorno.get("SUPABASE_SERVICE_ROLE_KEY")),
            db_url=_limpio(entorno.get("QTPILLO_SIMULADOR_DB_URL")),
            admin_email=_limpio(entorno.get("QTPILLO_ADMIN_EMAIL")),
            admin_password=_limpio(entorno.get("QTPILLO_ADMIN_PASSWORD")),
            simulador_id=simulador_id,
            refs_permitidos=refs,
        )

    def __repr__(self) -> str:
        host, _ = partes_url(self.supabase_url) if self.supabase_url else (None, None)
        host_db, usuario_db = partes_url(self.db_url) if self.db_url else (None, None)
        presentes = ",".join(n for n in SECRETOS if getattr(self, n))
        return (
            f"Configuracion(supabase_host={host!r}, db_host={host_db!r}, db_usuario={usuario_db!r}, "
            f"simulador_id={self.simulador_id!r}, refs={self.refs_permitidos!r}, "
            f"secretos_presentes=[{presentes}])"
        )

    def exigir(self, *campos: str) -> None:
        faltan = [VARIABLES[c] for c in campos if not getattr(self, c)]
        if faltan:
            raise ConfiguracionInvalida("faltan variables de entorno: " + ", ".join(faltan))

    def validar_hosts(self, *, supabase: bool = False, base: bool = False) -> None:
        if supabase:
            self.exigir("supabase_url")
            host, _ = partes_url(self.supabase_url or "")
            if not host_permitido(host, self.refs_permitidos):
                raise ConfiguracionInvalida(
                    f"SUPABASE_URL apunta a un host fuera de la guarda ({host!r}); "
                    "permitidos: el proyecto del reto o loopback"
                )
        if base:
            self.exigir("db_url")
            host, usuario = partes_url(self.db_url or "")
            if not host_permitido(host, self.refs_permitidos, usuario=usuario):
                raise ConfiguracionInvalida(
                    f"QTPILLO_SIMULADOR_DB_URL apunta a un host fuera de la guarda ({host!r})"
                )


__all__ = [
    "REF_POR_DEFECTO", "HOSTS_LOCALES", "SIMULADOR_ID_POR_DEFECTO", "PATRON_SIMULADOR_ID",
    "VARIABLES", "ConfiguracionInvalida", "Configuracion", "host_permitido", "partes_url",
]
