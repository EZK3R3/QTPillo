"""SHA-256 hexadecimal de un contenido (puerto `Huella`); la base recalcula y compara con `hash_cliente`."""

from __future__ import annotations

import hashlib


class HuellaSha256:
    def sha256_hex(self, contenido: bytes) -> str:
        return hashlib.sha256(contenido).hexdigest()


__all__ = ["HuellaSha256"]
