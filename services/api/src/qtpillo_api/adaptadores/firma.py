"""Firma Ed25519 de eventos de custodia (puerto `FirmadorEventos`) con `cryptography`.

La clave privada se carga desde un PEM PKCS#8 fuera del repositorio (`QTPILLO_FIRMA_PRIVADA_PATH`). La `huella` es el
SHA-256 hexadecimal de los 32 bytes crudos de la clave pública, igual que calcula `registrar_clave_firma()` en la base,
y sirve para localizar la fila vigente de `claves_firma`. El mensaje firmado son los 64 hex del hash del evento.
"""

from __future__ import annotations

import base64
import hashlib
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def huella_de_publica(publica: Ed25519PublicKey) -> str:
    return hashlib.sha256(bytes_publica(publica)).hexdigest()


def bytes_publica(publica: Ed25519PublicKey) -> bytes:
    return publica.public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def publica_base64(publica: Ed25519PublicKey) -> str:
    return base64.b64encode(bytes_publica(publica)).decode("ascii")


def cargar_privada(pem: bytes) -> Ed25519PrivateKey:
    clave = serialization.load_pem_private_key(pem, password=None)
    if not isinstance(clave, Ed25519PrivateKey):
        raise ValueError("la clave privada de firma debe ser Ed25519 (PKCS#8)")
    return clave


class FirmadorEd25519:
    def __init__(self, privada: Ed25519PrivateKey) -> None:
        self._privada = privada
        self.huella: str = huella_de_publica(privada.public_key())

    @classmethod
    def desde_pem(cls, ruta: Path) -> FirmadorEd25519:
        return cls(cargar_privada(Path(ruta).read_bytes()))

    @property
    def clave_publica_base64(self) -> str:
        return publica_base64(self._privada.public_key())

    def firmar(self, mensaje: bytes) -> bytes:
        return self._privada.sign(mensaje)


__all__ = ["FirmadorEd25519", "bytes_publica", "cargar_privada", "huella_de_publica", "publica_base64"]
