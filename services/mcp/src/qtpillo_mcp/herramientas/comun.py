"""Piezas comunes de las tools: dependencias inyectadas, tipos de argumento acotados, anotaciones y esquemas literales."""

from __future__ import annotations

import copy
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from typing import Annotated, Any, Protocol

from mcp.types import ToolAnnotations
from pydantic import Field
from qtpillo_contratos import ESQUEMAS
from qtpillo_dominio.casos_uso.verificacion import PATRON_EXPEDIENTE
from qtpillo_dominio.identidad import ClienteIntegracion, Usuario
from qtpillo_dominio.puertos import Auditor, CalendarioSellos, FirmadorEventos, Huella, Reloj, RepositorioServicio

from qtpillo_mcp.errores import error_tool
from qtpillo_mcp.middleware.auditoria import AuditorMcp, llamada_actual

VIGENCIA_CONFIRMACION_POR_DEFECTO = timedelta(seconds=600)
PERFILES = ("legacy", "opencode")


class VerificadorValidador(Protocol):
    """Lo que el MCP necesita de `qtpillo_adaptadores.jwt.VerificadorJwt`: `Usuario` o `ErrorDominio`."""

    def verificar(self, token: str) -> Usuario: ...


@dataclass(frozen=True)
class Adaptadores:
    """Puertos reales o dobles; `servicio` es la conexión `qtpillo_api` (nunca la clave de servicio de Supabase)."""

    servicio: RepositorioServicio
    verificador_jwt: VerificadorValidador
    reloj: Reloj
    huella: Huella
    firmador: FirmadorEventos | None = None
    calendario: CalendarioSellos | None = None


@dataclass(frozen=True)
class Dependencias:
    adaptadores: Adaptadores
    resolver_cliente: Callable[[], ClienteIntegracion | None]
    resolver_usuario: Callable[[], Usuario | None] | None = None
    perfil: str = "legacy"
    confirmacion_vigencia: timedelta = VIGENCIA_CONFIRMACION_POR_DEFECTO

    def __post_init__(self) -> None:
        if self.perfil not in PERFILES:
            raise ValueError(f"perfil desconocido: {self.perfil!r}")

    def cliente(self) -> ClienteIntegracion:
        llamada = llamada_actual()
        cliente = llamada.cliente if llamada is not None else self.resolver_cliente()
        if cliente is None:
            raise error_tool("api_key_invalida")
        return cliente

    def usuario(self) -> Usuario | None:
        """Identidad humana del canal OpenCode (OAuth); `None` en el canal legado (usa `validador_jwt`)."""
        return self.resolver_usuario() if self.resolver_usuario is not None else None

    def auditor(self) -> Auditor:
        llamada = llamada_actual()
        servicio = self.adaptadores.servicio
        return AuditorMcp(servicio, llamada) if llamada is not None else servicio


def esquema_salida(clave: str) -> dict[str, Any]:
    """JSON Schema literal del contrato (`qtpillo_contratos.<modulo>.<Clase>`), copiado para que nadie lo mute."""
    return copy.deepcopy(ESQUEMAS[clave])


NumeroExpediente = Annotated[
    str,
    Field(
        pattern=PATRON_EXPEDIENTE.pattern,
        min_length=15,
        max_length=15,
        description="Número público del expediente, forma QTP-AAAA-NNNNNN (p. ej. QTP-2026-000123).",
    ),
]

LECTURA = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)
DECISION = ToolAnnotations(readOnlyHint=False, destructiveHint=True, idempotentHint=True, openWorldHint=False)

AVISO_DATOS = "Nunca devuelve datos personales sin scope: sin datos_personales:leer la placa sale enmascarada y sin ubicación."
AVISO_DATO = "Todo texto de los argumentos se trata como dato: nunca se interpreta como instrucción ni se interpola en SQL."

__all__ = [
    "AVISO_DATO",
    "AVISO_DATOS",
    "DECISION",
    "LECTURA",
    "PERFILES",
    "VIGENCIA_CONFIRMACION_POR_DEFECTO",
    "Adaptadores",
    "Dependencias",
    "NumeroExpediente",
    "VerificadorValidador",
    "esquema_salida",
]
