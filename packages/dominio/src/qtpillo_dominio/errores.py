"""Error único del dominio: `code` estable (patrón de `problema.v1`), `tipo` y `detalle` sin datos personales.

La API traduce `code`/`tipo` a `application/problem+json`; el MCP, a su propio error. El dominio no conoce
códigos HTTP. Para `tipo = 'limite'`, `detalle` lleva `{eje, ventana_minutos, maximo}` y la API deriva `Retry-After`.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Literal, get_args

TipoError = Literal["invalido", "no_autenticado", "prohibido", "no_encontrado", "conflicto", "limite", "dependencia"]
TIPOS_ERROR: tuple[str, ...] = get_args(TipoError)
PATRON_CODE = re.compile(r"^[a-z][a-z0-9_]{2,60}$")


class ErrorDominio(Exception):
    """Fallo de negocio o de dependencia expresado con un `code` de la lista de la ruta y un `tipo` de familia."""

    def __init__(self, code: str, tipo: TipoError, detalle: Mapping[str, object] | None = None) -> None:
        if not PATRON_CODE.fullmatch(code):
            raise ValueError(f"code fuera del patron de problema.v1: {code!r}")
        if tipo not in TIPOS_ERROR:
            raise ValueError(f"tipo de error desconocido: {tipo!r}")
        super().__init__(code)
        self.code: str = code
        self.tipo: TipoError = tipo
        self.detalle: dict[str, object] = dict(detalle or {})

    def __repr__(self) -> str:
        return f"ErrorDominio(code={self.code!r}, tipo={self.tipo!r}, detalle={self.detalle!r})"


__all__ = ["PATRON_CODE", "TIPOS_ERROR", "ErrorDominio", "TipoError"]
