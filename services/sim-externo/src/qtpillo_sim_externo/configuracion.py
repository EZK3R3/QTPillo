"""Configuración del simulador externo, solo por variables de entorno (nunca por argumento).

| variable | uso |
|---|---|
| `QTPILLO_SIM_EXTERNO_API_KEY` | api key `qtp_<64 hex>` del cliente de integración que simula a SSDD/Dei |
| `QTPILLO_SIM_EXTERNO_API_KEY_RESTRINGIDA` | opcional: clave de un cliente sin `estadisticas:leer` (escenario `error_scope_faltante`) |
| `QTPILLO_SIM_EXTERNO_EXPEDIENTE` | opcional: expediente designado; los pasos que escriben solo corren con él |
| `QTPILLO_MCP_URL` | origen del servidor MCP (`/mcp` y `/salud` cuelgan de él) |
| `QTPILLO_API_URL` | origen de la API (`/v1/integracion/*`) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | GoTrue para la sesión del validador (password grant) |
| `QTPILLO_VALIDADOR_EMAIL`, `QTPILLO_VALIDADOR_PASSWORD` | persona validadora en cuyo nombre se decide |
| `QTPILLO_SUPABASE_REFS_PERMITIDOS` | refs de Supabase admitidos en `SUPABASE_URL` (coma) |
| `QTPILLO_SIM_EXTERNO_TIMEOUT` | segundos por petición (defecto 20) |

Guardas: las URL son `https://` salvo loopback (`http://127.0.0.1`, `localhost`), sin credenciales, consulta ni
fragmento; `SUPABASE_URL` es `https://<ref>.supabase.co` con `ref` permitido o loopback. Un fallo levanta
`ErrorConfiguracion` nombrando la variable, nunca su valor; `repr` no muestra claves, contraseña ni correo.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from urllib.parse import urlsplit

PATRON_API_KEY = re.compile(r"^qtp_[0-9a-f]{64}$")
PATRON_EXPEDIENTE = re.compile(r"^QTP-[0-9]{4}-[0-9]{6}$")
PATRON_REF = re.compile(r"^[a-z]{20}$")
REF_POR_DEFECTO = "tbfavkyhghnxzjtbtedt"
HOSTS_LOOPBACK = frozenset({"localhost", "127.0.0.1", "::1"})
TIMEOUT_POR_DEFECTO = 20.0


class ErrorConfiguracion(ValueError):
    """Variable ausente o fuera de guarda; el mensaje nombra la variable y nunca su valor."""


def es_loopback(host: str | None) -> bool:
    return (host or "").lower() in HOSTS_LOOPBACK


def validar_url(valor: str, variable: str) -> str:
    """`https://host[:puerto][/ruta]`, o `http://` solo en loopback; sin usuario, consulta ni fragmento."""
    try:
        partes = urlsplit(valor)
        partes.port  # noqa: B018 — valida el puerto
    except ValueError as exc:
        raise ErrorConfiguracion(f"{variable}: URL inválida") from exc
    if partes.scheme not in ("https", "http") or not partes.hostname:
        raise ErrorConfiguracion(f"{variable}: URL https:// (http:// solo en loopback)")
    if partes.scheme == "http" and not es_loopback(partes.hostname):
        raise ErrorConfiguracion(f"{variable}: http:// solo en loopback; use https://")
    if partes.username or partes.password or partes.query or partes.fragment:
        raise ErrorConfiguracion(f"{variable}: sin credenciales, consulta ni fragmento")
    return valor.rstrip("/")


def validar_refs(texto: str | None) -> frozenset[str]:
    refs = [parte.strip() for parte in (texto or REF_POR_DEFECTO).split(",") if parte.strip()]
    if not refs or not all(PATRON_REF.fullmatch(ref) for ref in refs):
        raise ErrorConfiguracion("QTPILLO_SUPABASE_REFS_PERMITIDOS: refs de 20 letras minúsculas separados por coma")
    return frozenset(refs)


def validar_url_supabase(valor: str, refs: frozenset[str]) -> str:
    url = validar_url(valor, "SUPABASE_URL")
    host = urlsplit(url).hostname or ""
    if es_loopback(host):
        return url
    ref, _, dominio = host.partition(".")
    if dominio != "supabase.co" or ref not in refs:
        raise ErrorConfiguracion("SUPABASE_URL: <ref>.supabase.co con ref en QTPILLO_SUPABASE_REFS_PERMITIDOS o loopback")
    return url


@dataclass(frozen=True, repr=False)
class ConfiguracionSimulador:
    """Valores ya validados; las claves, el correo y la contraseña no salen en `repr` ni en `str`."""

    api_key: str | None = field(default=None, repr=False)
    api_key_restringida: str | None = field(default=None, repr=False)
    expediente: str | None = None
    mcp_url: str | None = None
    api_url: str | None = None
    supabase_url: str | None = None
    supabase_anon_key: str | None = field(default=None, repr=False)
    validador_email: str | None = field(default=None, repr=False)
    validador_password: str | None = field(default=None, repr=False)
    refs_permitidos: frozenset[str] = frozenset({REF_POR_DEFECTO})
    timeout: float = TIMEOUT_POR_DEFECTO

    @property
    def tiene_validador(self) -> bool:
        return bool(self.supabase_url and self.supabase_anon_key and self.validador_email and self.validador_password)

    def __repr__(self) -> str:
        def marca(valor: str | None) -> str:
            return "<definida>" if valor else "None"

        return (
            f"ConfiguracionSimulador(api_key={marca(self.api_key)}, api_key_restringida={marca(self.api_key_restringida)}, "
            f"expediente={self.expediente!r}, mcp_url={self.mcp_url!r}, api_url={self.api_url!r}, "
            f"supabase_url={self.supabase_url!r}, supabase_anon_key={marca(self.supabase_anon_key)}, "
            f"validador={'<definido>' if self.tiene_validador else None}, refs_permitidos={sorted(self.refs_permitidos)!r}, "
            f"timeout={self.timeout})"
        )

    __str__ = __repr__

    def exigir(self, transportes: Iterable[str]) -> None:
        """Lo mínimo para ejecutar por `transportes`: la api key y la URL de cada transporte."""
        if not self.api_key:
            raise ErrorConfiguracion("QTPILLO_SIM_EXTERNO_API_KEY: obligatoria")
        for transporte in transportes:
            if transporte == "mcp" and not self.mcp_url:
                raise ErrorConfiguracion("QTPILLO_MCP_URL: obligatoria con --transporte mcp")
            if transporte == "rest" and not self.api_url:
                raise ErrorConfiguracion("QTPILLO_API_URL: obligatoria con --transporte rest")

    @classmethod
    def desde_entorno(cls, entorno: Mapping[str, str] | None = None) -> ConfiguracionSimulador:
        env = os.environ if entorno is None else entorno

        def texto(nombre: str) -> str | None:
            return (env.get(nombre) or "").strip() or None

        def clave(nombre: str) -> str | None:
            valor = texto(nombre)
            if valor is not None and not PATRON_API_KEY.fullmatch(valor):
                raise ErrorConfiguracion(f"{nombre}: forma qtp_<64 hex>")
            return valor

        def url(nombre: str) -> str | None:
            valor = texto(nombre)
            return validar_url(valor, nombre) if valor else None

        refs = validar_refs(env.get("QTPILLO_SUPABASE_REFS_PERMITIDOS"))
        expediente = texto("QTPILLO_SIM_EXTERNO_EXPEDIENTE")
        if expediente is not None and not PATRON_EXPEDIENTE.fullmatch(expediente):
            raise ErrorConfiguracion("QTPILLO_SIM_EXTERNO_EXPEDIENTE: forma QTP-AAAA-NNNNNN")
        supabase = texto("SUPABASE_URL")
        crudo_timeout = texto("QTPILLO_SIM_EXTERNO_TIMEOUT") or str(TIMEOUT_POR_DEFECTO)
        try:
            timeout = float(crudo_timeout)
        except ValueError as exc:
            raise ErrorConfiguracion("QTPILLO_SIM_EXTERNO_TIMEOUT: segundos entre 1 y 120") from exc
        if not 1 <= timeout <= 120:
            raise ErrorConfiguracion("QTPILLO_SIM_EXTERNO_TIMEOUT: segundos entre 1 y 120")
        return cls(
            api_key=clave("QTPILLO_SIM_EXTERNO_API_KEY"),
            api_key_restringida=clave("QTPILLO_SIM_EXTERNO_API_KEY_RESTRINGIDA"),
            expediente=expediente,
            mcp_url=url("QTPILLO_MCP_URL"),
            api_url=url("QTPILLO_API_URL"),
            supabase_url=validar_url_supabase(supabase, refs) if supabase else None,
            supabase_anon_key=texto("SUPABASE_ANON_KEY"),
            validador_email=texto("QTPILLO_VALIDADOR_EMAIL"),
            validador_password=texto("QTPILLO_VALIDADOR_PASSWORD"),
            refs_permitidos=refs,
            timeout=timeout,
        )


__all__ = [
    "PATRON_API_KEY",
    "PATRON_EXPEDIENTE",
    "ConfiguracionSimulador",
    "ErrorConfiguracion",
    "es_loopback",
    "validar_refs",
    "validar_url",
    "validar_url_supabase",
]
