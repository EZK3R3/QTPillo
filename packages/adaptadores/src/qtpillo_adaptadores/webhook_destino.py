"""Publicadores del aviso saliente (implementan el puerto `Publicador` del dominio) y la firma detached.

- `FirmadorAvisoEd25519`: envuelve `FirmadorEd25519` (clave vigente de custodia) y expone `kid`/`huella`/`firmar`.
- `PublicadorHttp`: entrega real por httpx con timeout fijo y cuerpo canónico; sin reintento interno.
- `PublicadorMock`: destino simulado (también desplegable en prod) que valida esquema y cabeceras y responde
  aleatoriamente éxito o fallo; `seed`/`rng` inyectables solo en pruebas. Sin fallback ni redirección.

Ninguno usa la clave de servicio; la URL real debe ser `https` (o loopback en pruebas).
"""

from __future__ import annotations

import base64
import random
from collections.abc import Mapping
from typing import Protocol

import httpx
from pydantic import ValidationError

from qtpillo_contratos import AvisoDecisionV1
from qtpillo_dominio.casos_uso.webhook_saliente import (
    CABECERA_AVISO_ID,
    CABECERA_FIRMA,
    CABECERA_HASH,
    cabecera_firma,
)

from qtpillo_adaptadores.firma import FirmadorEd25519

TIMEOUT_MS = 5000
CABECERAS_EXIGIDAS = (CABECERA_AVISO_ID, CABECERA_FIRMA, CABECERA_HASH)
LOCALHOST = ("http://localhost", "http://127.0.0.1", "https://localhost", "https://127.0.0.1")


class ResultadoEntrega(Protocol):
    """`(ok, http_status, error)`; `error` vacío cuando `ok`."""


def _permitida(url: str) -> bool:
    return url.startswith("https://") or url.startswith(LOCALHOST)


def _b64(firma: bytes) -> str:
    return base64.b64encode(firma).decode("ascii")


class FirmadorAvisoEd25519:
    """Firma el aviso con la misma clave vigente de custodia; `kid` es el nombre de la clave registrada."""

    def __init__(self, firmador: FirmadorEd25519, kid: str) -> None:
        self._firmador = firmador
        self._kid = kid
        self.huella: str = firmador.huella

    def kid(self) -> str:
        return self._kid

    def firmar(self, mensaje: bytes) -> bytes:
        return self._firmador.firmar(mensaje)


class PublicadorHttp:
    """Entrega real por HTTP; los reintentos los gobiernan el worker y la base, nunca este adaptador."""

    def __init__(self, *, cliente: httpx.Client | None = None, timeout_ms: int = TIMEOUT_MS) -> None:
        self._cliente = cliente or httpx.Client(timeout=timeout_ms / 1000)
        self._timeout_ms = timeout_ms

    def publicar(
        self,
        url: str,
        cuerpo: bytes,
        *,
        aviso_id: str,
        firma_b64: str,
        kid: str,
        huella: str,
        hash_cuerpo: str,
    ) -> tuple[bool, int | None, str | None]:
        if not _permitida(url):
            return (False, None, "url_insegura")
        cabeceras = {
            "Content-Type": "application/json",
            CABECERA_AVISO_ID: str(aviso_id),
            CABECERA_HASH: hash_cuerpo,
            CABECERA_FIRMA: cabecera_firma(kid, huella, firma_b64),
        }
        try:
            respuesta = self._cliente.post(url, content=cuerpo, headers=cabeceras)
        except httpx.TimeoutException:
            return (False, None, "timeout")
        except httpx.HTTPError:
            return (False, None, "error_red")
        if 200 <= respuesta.status_code < 300:
            return (True, respuesta.status_code, None)
        return (False, respuesta.status_code, "destino_no_disponible")


class PublicadorMock:
    """Destino simulado: valida el contrato y las cabeceras y responde al azar. Sin redirección al real."""

    def __init__(self, *, rng: random.Random | None = None) -> None:
        self._rng = rng if rng is not None else random.Random()

    def publicar(
        self,
        url: str,
        cuerpo: bytes,
        *,
        aviso_id: str,
        firma_b64: str,
        kid: str,
        huella: str,
        hash_cuerpo: str,
    ) -> tuple[bool, int | None, str | None]:
        try:
            AvisoDecisionV1.model_validate_json(cuerpo)
        except (ValidationError, ValueError):
            return (False, 422, "contrato_invalido")
        if not aviso_id or not firma_b64 or not hash_cuerpo:
            return (False, 422, "cabeceras_incompletas")
        if self._rng.random() < 0.5:
            return (True, 200, None)
        return (False, 500, "destino_no_disponible")


class PublicadorEnrutado:
    """Elige el publicador según el destino explícito (`mock` o `real`); nunca cambia de destino al fallar."""

    def __init__(self, *, real: PublicadorHttp, mock: PublicadorMock) -> None:
        self._real = real
        self._mock = mock

    def publicar(self, destino: str, url: str | None, cuerpo: bytes, *, aviso_id: str, firma_b64: str,
                 kid: str, huella: str, hash_cuerpo: str) -> tuple[bool, int | None, str | None]:
        publicador: PublicadorHttp | PublicadorMock = self._mock if destino == "mock" else self._real
        objetivo = url or ""
        return publicador.publicar(
            objetivo,
            cuerpo,
            aviso_id=aviso_id,
            firma_b64=firma_b64,
            kid=kid,
            huella=huella,
            hash_cuerpo=hash_cuerpo,
        )


def firma_b64(firma: bytes | None) -> str | None:
    """Base64 de la firma detached (64 bytes Ed25519); `None` si no se pudo firmar."""
    return None if firma is None else _b64(firma)


__all__ = [
    "CABECERAS_EXIGIDAS",
    "TIMEOUT_MS",
    "FirmadorAvisoEd25519",
    "PublicadorEnrutado",
    "PublicadorHttp",
    "PublicadorMock",
    "firma_b64",
]