"""Seam del worker para el aviso saliente (CA-webhook-saliente-ssdd, T6).

Reexporta las piezas puras del dominio (canónico, construcción y mapeo) y arma el firmador detached, de modo que
el worker de reintentos use **el mismo** camino de envío que la API (T3 RPCs + T4 publicadores) sin declarar
`qtpillo_dominio` como dependencia propia. El cuerpo se reenvía tal como quedó persistido en
`avisos_salientes.cuerpo`; acá solo se reproduce su forma canónica para que el hash coincida con `hash_cuerpo`.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from qtpillo_dominio.casos_uso.webhook_saliente import (
    AvisoSaliente,
    crear_aviso_si_notificable,
    es_notificable,
)
from qtpillo_dominio.casos_uso.webhook_saliente import canonizar_cuerpo as _canonizar_cuerpo

from qtpillo_adaptadores.firma import FirmadorEd25519
from qtpillo_adaptadores.huella import HuellaSha256
from qtpillo_adaptadores.webhook_destino import FirmadorAvisoEd25519

__all__ = [
    "AvisoSaliente",
    "cuerpo_canonico",
    "crear_firmador_aviso",
    "es_notificable",
    "huella_sha256",
    "asesor_aviso",
]


def cuerpo_canonico(cuerpo: Mapping[str, object]) -> bytes:
    """Forma canónica byte-estable del cuerpo persistido (misma función que firmó la custodia saliente)."""
    return _canonizar_cuerpo(cuerpo)


def crear_firmador_aviso(ruta_pem: str, *, kid: str = "custodia") -> FirmadorAvisoEd25519:
    """Firmador detached con la clave vigente de custodia; `kid` es el nombre de la clave registrada."""
    return FirmadorAvisoEd25519(FirmadorEd25519.desde_pem(ruta_pem), kid)


def huella_sha256() -> HuellaSha256:
    """Huella SHA-256 del canónico (puerto `Huella` del dominio)."""
    return HuellaSha256()


def asesor_aviso(**kwargs: Any) -> AvisoSaliente | None:
    """Reconstruye el aviso de reconciliación reutilizando el dominio (idempotente por `reporte_id`+`evento_id`)."""
    return crear_aviso_si_notificable(**kwargs)