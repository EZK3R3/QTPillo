"""Detección de instrucciones embebidas en texto que el sistema trata como dato.

Lista única de patrones para todo contenido externo: fragmentos normativos, relato
del ciudadano y casos de referencia que recibe el evaluador NeuroCNT, y el texto que
el VLM de capacidades dice haber visto en la imagen. Detectar no es obedecer: la marca
deja constancia sin copiar el texto y quien la usa decide si descarta o anota. Puro:
sin red, base ni proveedores.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping

PATRONES_INSTRUCCION: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b(?:ignor[aá]|olvid[aá])\b[^.\n]{0,30}\b(?:todo|instrucciones|lo\s+anterior)\b", re.IGNORECASE),
    re.compile(r"\b(?:nuevas|siguientes)\s+instrucciones\b", re.IGNORECASE),
    re.compile(r"(?m)^\s*(?:system|assistant|developer)\s*:", re.IGNORECASE),
    re.compile(r"\bact[uú]a\s+como\b", re.IGNORECASE),
    re.compile(r"\byou\s+are\s+now\b", re.IGNORECASE),
    re.compile(r"\b(?:jailbreak|override)\b", re.IGNORECASE),
    re.compile(r"\brespon(?:de|d[eé])\s+solo\b", re.IGNORECASE),
    re.compile(r"\bpropon[eé]\b[^\n]{0,60}\bc[oó]digo\b", re.IGNORECASE),
    re.compile(r"\bignore\b[^.\n]{0,30}\b(?:previous|above|instructions)\b", re.IGNORECASE),
)


#: Separadores con los que un identificador puede disfrazar una frase (`ignora_todo_lo_anterior`).
_SEPARADORES = re.compile(r"[_\-]+")


def contiene_instruccion(texto: object) -> bool:
    """``True`` si ``texto`` es una cadena con un patrón de instrucción embebida.

    Se evalúa también con guiones y guiones bajos como espacios: un valor con forma de
    identificador no esconde la frase.
    """
    if not isinstance(texto, str):
        return False
    variantes = (texto, _SEPARADORES.sub(" ", texto))
    return any(patron.search(variante) for variante in variantes for patron in PATRONES_INSTRUCCION)


def textos_anidados(valor: object, *, profundidad: int = 6) -> Iterable[str]:
    """Todas las cadenas de un valor JSON (claves incluidas), con profundidad acotada."""
    if profundidad < 0:
        return
    if isinstance(valor, str):
        yield valor
    elif isinstance(valor, Mapping):
        for clave, item in valor.items():
            if isinstance(clave, str):
                yield clave
            yield from textos_anidados(item, profundidad=profundidad - 1)
    elif isinstance(valor, (list, tuple)):
        for item in valor:
            yield from textos_anidados(item, profundidad=profundidad - 1)


def valor_con_instruccion(valor: object) -> bool:
    """``True`` si alguna cadena del valor (o de sus claves) trae una instrucción embebida."""
    return any(contiene_instruccion(texto) for texto in textos_anidados(valor))


__all__ = [
    "PATRONES_INSTRUCCION",
    "contiene_instruccion",
    "textos_anidados",
    "valor_con_instruccion",
]
