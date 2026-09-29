"""Ocultación de datos personales en lo que llega al asistente (AS-R09): la misma tabla de casos rige aquí y en la web.

Reemplazos, en este orden:

| dato | forma | marca |
|---|---|---|
| correo | `usuario@dominio.tld` | `[correo]` |
| celular de Colombia | `3xx xxx xxxx`, con o sin `+57`, separado por espacio, punto o guion | `[telefono]` |
| documento | `1.234.567` (grupos de tres con punto) o de 7 a 10 dígitos seguidos | `[documento]` |
| placa en contexto | tras `placa` o `placas` (y opcionalmente `es`, `:`, `número`, `n°`, `nº`, `no.`), `abc 123` o `abc 12d` en cualquier caja | `[PLACA]` |
| placa de carro | `ABC123` o `ABC-123` en cualquier caja; `ABC 123` con espacio solo en mayúsculas | `[PLACA]` |
| placa de moto | `ABC12D` o `ABC-12D` en cualquier caja; `ABC 12D` con espacio solo en mayúsculas | `[PLACA]` |

Una placa no puede tener una letra o un dígito ASCII pegado antes ni después (un guion o un signo sí: `placa-ABC123`).
No se tocan el número de expediente (`QTP-AAAA-NNNNNN`), los montos precedidos de `$`, las marcas `[PLACA_n]` que puso
la web ni los números sueltos («los 123 reportes», «hay 150», «son 10h», el 123 de emergencias). Con espacio y en
minúsculas solo se oculta tras la palabra placa: sin ese contexto choca con frases comunes («la moto con 125 cc»).
La web aplica las mismas reglas con la misma tabla de casos (`packages/dominio/tests/fixtures/privacidad_casos.json`).
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

MARCA_CORREO = "[correo]"
MARCA_TELEFONO = "[telefono]"
MARCA_DOCUMENTO = "[documento]"
MARCA_PLACA = "[PLACA]"

_EXPEDIENTE = re.compile(r"\bQTP-\d{4}-\d{6}\b")
_MARCA_WEB = re.compile(r"\[PLACA_[1-9]\]")
_CORREO = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
_TELEFONO = re.compile(r"(?<![\w$])(?:\+?57[\s.-]?)?3\d{2}[\s.-]?\d{3}[\s.-]?\d{4}(?![\w])")
_DOCUMENTO_PUNTOS = re.compile(r"(?<![\w$.,])(?<!\$ )\d{1,3}(?:\.\d{3}){2,3}(?![\w.,]\d|\w)")
_DOCUMENTO_DIGITOS = re.compile(r"(?<![\w$.,])(?<!\$ )\d{7,10}(?![\w]|[.,]\d)")
_ANTES = r"(?<![A-Za-z0-9])"
_DESPUES = r"(?![A-Za-z0-9])"
_PLACA_CONTEXTO = re.compile(
    _ANTES + r"(placas?[ \t]*(?:(?:es|:|n[úu]mero|n[°º]|no\.)[ \t]*)?)([A-Za-z]{3} \d{3}|[A-Za-z]{3} \d{2}[A-Za-z])" + _DESPUES,
    re.IGNORECASE,
)
_PLACA = re.compile(
    _ANTES + r"(?:[A-Za-z]{3}-?\d{3}|[A-Za-z]{3}-?\d{2}[A-Za-z]|[A-Z]{3} \d{3}|[A-Z]{3} \d{2}[A-Z])" + _DESPUES
)
_RESERVA = "\u0000{}\u0000"
_RESERVA_PATRON = re.compile("\u0000(\\d+)\u0000")

REGLAS: tuple[tuple[str, re.Pattern[str], str], ...] = (
    ("correo", _CORREO, MARCA_CORREO),
    ("telefono", _TELEFONO, MARCA_TELEFONO),
    ("documento", _DOCUMENTO_PUNTOS, MARCA_DOCUMENTO),
    ("documento", _DOCUMENTO_DIGITOS, MARCA_DOCUMENTO),
    ("placa", _PLACA, MARCA_PLACA),
)


def _reservar(texto: str, reservas: list[str]) -> str:
    """Aparta expedientes y marcas de la web para que ninguna regla los toque."""

    def apartar(coincidencia: re.Match[str]) -> str:
        reservas.append(coincidencia.group(0))
        return _RESERVA.format(len(reservas) - 1)

    return _MARCA_WEB.sub(apartar, _EXPEDIENTE.sub(apartar, texto))


def ocultar_datos_personales(texto: str) -> tuple[str, dict[str, int]]:
    """Texto con cada dato personal reemplazado por su marca y cuántos se ocultaron por tipo."""
    conteos = {"correo": 0, "telefono": 0, "documento": 0, "placa": 0}
    if not texto:
        return texto, conteos
    reservas: list[str] = []
    resultado = _reservar(texto.replace("\u0000", ""), reservas)
    resultado, cantidad = _PLACA_CONTEXTO.subn(lambda c: c.group(1) + MARCA_PLACA, resultado)
    conteos["placa"] += cantidad
    for tipo, patron, marca in REGLAS:
        resultado, cantidad = patron.subn(marca, resultado)
        conteos[tipo] += cantidad
    return _RESERVA_PATRON.sub(lambda c: reservas[int(c.group(1))], resultado), conteos


def ocultar_en_valor(valor: Any, conteos: dict[str, int] | None = None) -> Any:
    """Copia de un valor JSON con los textos ocultados (claves incluidas); números y booleanos quedan intactos."""
    acumulado = conteos if conteos is not None else {}

    def textual(texto: str) -> str:
        limpio, parciales = ocultar_datos_personales(texto)
        for tipo, cantidad in parciales.items():
            acumulado[tipo] = acumulado.get(tipo, 0) + cantidad
        return limpio

    if isinstance(valor, str):
        return textual(valor)
    if isinstance(valor, Mapping):
        return {textual(str(clave)): ocultar_en_valor(interno, acumulado) for clave, interno in valor.items()}
    if isinstance(valor, (list, tuple)):
        return [ocultar_en_valor(interno, acumulado) for interno in valor]
    return valor


__all__ = [
    "MARCA_CORREO",
    "MARCA_DOCUMENTO",
    "MARCA_PLACA",
    "MARCA_TELEFONO",
    "REGLAS",
    "ocultar_datos_personales",
    "ocultar_en_valor",
]
