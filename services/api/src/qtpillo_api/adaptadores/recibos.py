"""Recibo de original (§5): `v1.<b64url(json canónico)>.<b64url(HMAC-SHA256(clave, "v1." + b64url(json)))>`.

JSON con claves ordenadas `{"e": epoch de expira_en, "m": mime, "r": ruta, "s": sha256, "t": tamano, "u": uid}`, sin
relleno base64 y comparación con `hmac.compare_digest`. El recibo certifica qué bytes subió la API; no es secreto
para su dueño. La vigencia, el uid, la ruta, el tamaño y el MIME los revalida el dominio (`ingerir_reporte`).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import UTC, datetime
from uuid import UUID

from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import DatosRecibo

VERSION = "v1"
LONGITUD_MAC_B64 = 43


def _b64url(datos: bytes) -> str:
    return base64.urlsafe_b64encode(datos).decode("ascii").rstrip("=")


def _desde_b64url(texto: str) -> bytes:
    return base64.urlsafe_b64decode(texto + "=" * (-len(texto) % 4))


def _invalido(motivo: str = "formato") -> ErrorDominio:
    return ErrorDominio("recibo_original_invalido", "invalido", {"motivo": motivo})


class RecibosHmac:
    """Emisor y verificador del recibo con la clave `QTPILLO_API_RECIBO_CLAVE` (≥ 32 bytes)."""

    def __init__(self, clave: bytes) -> None:
        if len(clave) < 32:
            raise ValueError("la clave de recibos debe tener al menos 32 bytes")
        self._clave = bytes(clave)

    def _mac(self, carga: str) -> str:
        return _b64url(hmac.new(self._clave, f"{VERSION}.{carga}".encode("ascii"), hashlib.sha256).digest())

    def emitir(self, datos: DatosRecibo) -> str:
        cuerpo = {
            "e": int(datos.expira_en.timestamp()),
            "m": datos.mime,
            "r": datos.ruta,
            "s": datos.sha256,
            "t": int(datos.tamano),
            "u": str(datos.uid),
        }
        carga = _b64url(json.dumps(cuerpo, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("ascii"))
        return f"{VERSION}.{carga}.{self._mac(carga)}"

    def verificar(self, recibo: str, ahora: datetime) -> DatosRecibo:
        partes = recibo.split(".")
        if len(partes) != 3 or partes[0] != VERSION or not partes[1] or len(partes[2]) != LONGITUD_MAC_B64:
            raise _invalido()
        _, carga, mac = partes
        if not hmac.compare_digest(self._mac(carga).encode("ascii"), mac.encode("ascii")):
            raise _invalido()
        try:
            cuerpo = json.loads(_desde_b64url(carga))
        except (ValueError, UnicodeDecodeError) as exc:
            raise _invalido() from exc
        if not isinstance(cuerpo, dict) or set(cuerpo) != {"e", "m", "r", "s", "t", "u"}:
            raise _invalido()
        try:
            if isinstance(cuerpo["e"], bool) or isinstance(cuerpo["t"], bool):
                raise TypeError("bool")
            return DatosRecibo(
                uid=UUID(str(cuerpo["u"])),
                ruta=str(cuerpo["r"]),
                sha256=str(cuerpo["s"]),
                tamano=int(cuerpo["t"]),
                mime=str(cuerpo["m"]),
                expira_en=datetime.fromtimestamp(int(cuerpo["e"]), UTC),
            )
        except (ValueError, TypeError, OverflowError, OSError) as exc:
            raise _invalido() from exc


__all__ = ["RecibosHmac", "VERSION"]
