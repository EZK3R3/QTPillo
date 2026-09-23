"""Normalizacion, terminos de la solicitud y ranking minimo A.

El puntaje de recuperacion es una senal de ranking (1.0/0.0), nunca una confianza
juridica. La regla es minima y deterministica: primero los fragmentos que contienen
literalmente algun termino, en orden de llegada; despues el resto.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping, Sequence
from typing import Any

from .consulta_normativa_saneamiento import MAX_FRAGMENTOS

_PALABRA = re.compile(r"[0-9a-z]+")
_LARGO_MINIMO_PALABRA = 4


def normalizar(texto: str) -> str:
    """NFKD sin diacriticos y casefold; la misma forma para terminos y fragmentos."""
    descompuesto = unicodedata.normalize("NFKD", texto)
    sin_diacriticos = "".join(caracter for caracter in descompuesto if not unicodedata.combining(caracter))
    return sin_diacriticos.casefold()


def terminos_de_solicitud(solicitud: Mapping[str, Any]) -> tuple[str, ...]:
    """Terminos deterministas: codigos normalizados + palabras de >=4 letras de los hechos."""
    terminos: list[str] = []
    for codigo in solicitud.get("codigos_habilitados") or []:
        normalizado = normalizar(str(codigo))
        if normalizado and normalizado not in terminos:
            terminos.append(normalizado)
    piezas: list[str] = []
    for hecho in solicitud.get("hechos") or []:
        piezas.append(str(hecho.get("clave", "")))
        valor = hecho.get("valor")
        if isinstance(valor, str):
            piezas.append(valor)
    for palabra in _PALABRA.findall(normalizar(" ".join(piezas))):
        if len(palabra) >= _LARGO_MINIMO_PALABRA and palabra not in terminos:
            terminos.append(palabra)
    return tuple(terminos)


def ordenar(
    fragmentos: Sequence[str],
    terminos: Sequence[str],
    max_fragmentos: int = MAX_FRAGMENTOS,
) -> list[tuple[str, float]]:
    """Ordena por coincidencia literal (desc) y llegada (asc); tope ``max_fragmentos``."""
    ordenados: list[tuple[bool, int, str]] = []
    for indice, fragmento in enumerate(fragmentos):
        normalizado = normalizar(fragmento)
        coincide = any(termino and termino in normalizado for termino in terminos)
        ordenados.append((coincide, indice, fragmento))
    ordenados.sort(key=lambda item: (not item[0], item[1]))
    return [(fragmento, 1.0 if coincide else 0.0) for coincide, _, fragmento in ordenados[:max_fragmentos]]


__all__ = ["normalizar", "ordenar", "terminos_de_solicitud"]
