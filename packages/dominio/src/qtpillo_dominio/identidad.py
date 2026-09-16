"""Identidades que llegan a los casos de uso: el usuario autenticado por JWT y el cliente de integración por api key.

El dominio no verifica tokens ni claves: la API lo hace y construye estas instancias. `Usuario` conserva el JWT y los
claims solo para reenviarlos a los puertos; su representación textual nunca los incluye.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from uuid import UUID


@dataclass(frozen=True)
class Usuario:
    """Identidad verificada por la API (JWKS ES256). `uid` es `sub`; `anonimo` es `is_anonymous`."""

    uid: UUID
    anonimo: bool
    jwt: str = field(repr=False, compare=False)
    claims: Mapping[str, object] = field(default_factory=dict, repr=False, compare=False)

    def __repr__(self) -> str:
        return f"Usuario(uid={self.uid!s}, anonimo={self.anonimo})"

    def __str__(self) -> str:
        return self.__repr__()


@dataclass(frozen=True)
class ClienteIntegracion:
    """Cliente autenticado por `autenticar_cliente_integracion()`: nunca lleva la api key ni su hash."""

    id: UUID
    nombre: str
    scopes: frozenset[str]

    def __post_init__(self) -> None:
        if not isinstance(self.scopes, frozenset):
            scopes: Iterable[str] = self.scopes
            object.__setattr__(self, "scopes", frozenset(scopes))

    def tiene_scope(self, scope: str) -> bool:
        return scope in self.scopes


__all__ = ["ClienteIntegracion", "Usuario"]
