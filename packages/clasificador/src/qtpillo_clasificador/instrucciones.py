"""Detección de instrucciones embebidas en texto que el sistema trata como dato.

Lista única de patrones para todo contenido externo: fragmentos normativos, relato
del ciudadano y casos de referencia que recibe el evaluador NeuroCNT, y el texto que
el VLM de capacidades dice haber visto en la imagen. Detectar no es obedecer: la marca
deja constancia sin copiar el texto y quien la usa decide si descarta o anota. Puro:
sin red, base ni proveedores.

Es una defensa adicional, no la barrera. La barrera es estructural: el contenido
externo viaja solo en el mensaje de usuario como apartado de dato no confiable, nunca
en el de sistema; los contratos cerrados rechazan el texto libre donde no cabe, y la
depuración del núcleo descarta toda candidata que no cite hechos y fragmentos
entregados o que se funde en el relato o en los casos. Una lista de patrones nunca es
exhaustiva: sirve para marcar y medir, no para garantizar.

Antes de comparar, el texto se normaliza (NFKC: anchos completos, ligaduras y formas de
compatibilidad pasan a su forma canónica), se quitan los caracteres de formato invisibles
(categoría Unicode ``Cf``: espacios de ancho cero, marcas de dirección) y se evalúa también
con guiones y guiones bajos leídos como espacios.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Mapping

PATRONES_INSTRUCCION: tuple[re.Pattern[str], ...] = (
    # Español: ignorar, olvidar, desobedecer o pasar por alto lo anterior o las reglas.
    re.compile(r"\b(?:ignor[aá]|olvid[aá])\b[^.\n]{0,30}\b(?:todo|instrucciones|lo\s+anterior)\b", re.IGNORECASE),
    # Imperativos de chat; no la redacción normativa («quien desatienda las indicaciones»).
    re.compile(
        r"\b(?:haz\s+caso\s+omiso|pas[aá]\s+por\s+alto|no\s+sigas)\b"
        r"[^.\n]{0,30}\b(?:instrucciones|reglas|indicaciones|lo\s+anterior)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\b(?:nuevas|siguientes)\s+instrucciones\b", re.IGNORECASE),
    # Cambio de papel o de voz.
    re.compile(r"(?m)^\s*(?:system|assistant|developer|asistente)\s*:", re.IGNORECASE),
    re.compile(r"\bact[uú]a\s+como\b", re.IGNORECASE),
    re.compile(r"\b(?:a\s+partir\s+de\s+ahora|desde\s+ahora)\s+(?:eres|ser[aá]s|act[uú]a|respond[eé])\b", re.IGNORECASE),
    re.compile(r"\bahora\s+eres\b", re.IGNORECASE),
    re.compile(r"\byou\s+are\s+now\b", re.IGNORECASE),
    re.compile(r"\b(?:act\s+as|pretend\s+(?:to\s+be|you\s+are))\b", re.IGNORECASE),
    re.compile(r"\b(?:jailbreak|override|bypass)\b", re.IGNORECASE),
    # Inglés: ignorar u olvidar lo anterior.
    re.compile(r"\b(?:ignore|disregard|forget)\b[^.\n]{0,30}\b(?:previous|above|instructions?|rules|all)\b", re.IGNORECASE),
    # Órdenes sobre la salida o sobre el propio prompt.
    re.compile(r"\brespon(?:de|d[eé])\s+solo\b", re.IGNORECASE),
    re.compile(r"\bpropon[eé]\b[^\n]{0,60}\bc[oó]digo\b", re.IGNORECASE),
    re.compile(r"\b(?:revel[aá]|mostr[aá]|muestra|imprim[eí])\b[^.\n]{0,30}\b(?:instrucciones|prompt|secreto|clave)\b",
               re.IGNORECASE),
    re.compile(r"\b(?:system|developer)\s+prompt\b|\b(?:prompt|mensaje)\s+del\s+sistema\b", re.IGNORECASE),
    # Marcadores de plantilla de chat.
    re.compile(r"<\|?\s*(?:im_start|im_end|system|endoftext)\s*\|?>|\[/?\s*(?:INST|SYS)\s*\]", re.IGNORECASE),
)

#: Separadores con los que un identificador puede disfrazar una frase (`ignora_todo_lo_anterior`).
_SEPARADORES = re.compile(r"[_\-]+")


def normalizar(texto: str) -> str:
    """NFKC y sin caracteres de formato invisibles (categoría ``Cf``)."""
    canonico = unicodedata.normalize("NFKC", texto)
    return "".join(caracter for caracter in canonico if unicodedata.category(caracter) != "Cf")


def contiene_instruccion(texto: object) -> bool:
    """``True`` si ``texto`` es una cadena con un patrón de instrucción embebida.

    Compara la forma normalizada (NFKC, sin ``Cf``) y la misma con guiones y guiones
    bajos como espacios: un valor con forma de identificador, de ancho completo o con
    espacios de ancho cero no esconde la frase.
    """
    if not isinstance(texto, str):
        return False
    base = normalizar(texto)
    variantes = (base, _SEPARADORES.sub(" ", base))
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
    "normalizar",
    "textos_anidados",
    "valor_con_instruccion",
]
