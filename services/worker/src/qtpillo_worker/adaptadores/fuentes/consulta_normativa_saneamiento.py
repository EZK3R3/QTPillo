"""Saneamiento determinista de contenido web no confiable y extraccion de fragmentos.

El texto saneado ES el entregable: nunca se persiste ni se entrega HTML crudo. Scripts,
navegacion e instrucciones de la pagina se descartan; el texto que sobrevive es dato,
jamas una instruccion de sistema. Sin dependencias de terceros: ``html.parser`` de la
biblioteca estandar.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from html.parser import HTMLParser

#: Limites fijos de la herramienta; no varian por entorno (Decision 6 del plan).
TIEMPO_ESPERA_S = 10.0
MAX_BYTES = 2_097_152
MAX_REDIRECCIONES = 3
MAX_FRAGMENTOS = 10
INTENTOS = 2
LARGO_FRAGMENTO_MAX = 12_000

#: Tipos saneables; cualquier otro se rechaza con `tipo_no_soportado`.
MIMES_PERMITIDOS = ("text/html", "application/xhtml+xml", "text/plain")

#: Etiquetas cuyo contenido se descarta por completo.
_DESCARTAR = frozenset({
    "script", "style", "noscript", "template", "svg", "iframe", "object", "embed",
    "form", "nav", "header", "footer", "aside", "canvas", "video", "audio", "map",
})

#: Etiquetas que separan bloques de texto.
_BLOQUE = frozenset({
    "p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "dd", "dt",
    "blockquote", "pre", "article", "section", "div", "br",
})

_FIN_ORACION = re.compile(r"(?<=[.!?])\s+")


class ContenidoNoSoportado(ValueError):
    """El MIME de la respuesta no es saneable (``tipo_no_soportado``)."""


@dataclass(frozen=True, slots=True)
class LimitesConsulta:
    """Limites inyectables de la herramienta; los valores por defecto son los fijos."""

    tiempo_espera_s: float = TIEMPO_ESPERA_S
    max_bytes: int = MAX_BYTES
    max_redirecciones: int = MAX_REDIRECCIONES
    max_fragmentos: int = MAX_FRAGMENTOS
    intentos: int = INTENTOS
    largo_fragmento_max: int = LARGO_FRAGMENTO_MAX


def tipo_mime(valor: str) -> str:
    """Tipo MIME sin parametros, en minusculas."""
    return (valor or "").split(";", 1)[0].strip().lower()


class _Saneador(HTMLParser):
    """Acumula bloques de texto descartando el contenido no confiable."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._descartar = 0
        self._en_titulo = 0
        self._en_h1 = 0
        self._partes: list[str] = []
        self._titulo: list[str] = []
        self._encabezado: list[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:  # noqa: ANN001
        tag = tag.lower()
        if tag in _DESCARTAR:
            self._descartar += 1
            return
        if tag == "title":
            self._en_titulo += 1
        elif tag == "h1":
            self._en_h1 += 1
        if tag in _BLOQUE:
            self._partes.append("\n")

    def handle_startendtag(self, tag: str, attrs) -> None:  # noqa: ANN001
        if tag.lower() in _BLOQUE:
            self._partes.append("\n")

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in _DESCARTAR:
            if self._descartar:
                self._descartar -= 1
            return
        if tag == "title" and self._en_titulo:
            self._en_titulo -= 1
        elif tag == "h1" and self._en_h1:
            self._en_h1 -= 1
        if tag in _BLOQUE:
            self._partes.append("\n")

    def handle_data(self, data: str) -> None:
        if self._descartar:
            return
        self._partes.append(data)
        if self._en_titulo:
            self._titulo.append(data)
        if self._en_h1:
            self._encabezado.append(data)

    def bloques(self) -> list[str]:
        return _bloques("".join(self._partes))

    def titulo(self) -> str | None:
        candidato = " ".join("".join(self._titulo).split())
        if not candidato:
            candidato = " ".join("".join(self._encabezado).split())
        return candidato[:240] or None


def _bloques(texto: str) -> list[str]:
    """Bloques no vacios con espacios colapsados, en orden de llegada."""
    bloques: list[str] = []
    for crudo in texto.split("\n"):
        limpio = " ".join(crudo.split())
        if limpio:
            bloques.append(limpio)
    return bloques


def _bloques_texto_plano(texto: str) -> list[str]:
    """Texto plano: un bloque por parrafo separado por linea en blanco."""
    bloques: list[str] = []
    for parrafo in re.split(r"\n\s*\n", texto):
        limpio = " ".join(parrafo.split())
        if limpio:
            bloques.append(limpio)
    return bloques


def sanear(texto: str, mime: str) -> tuple[str, str | None]:
    """Devuelve ``(texto_limpio, titulo)`` segun el MIME; rechaza tipos no saneables."""
    tipo = tipo_mime(mime)
    if tipo == "text/plain":
        return "\n\n".join(_bloques_texto_plano(texto)), None
    if tipo in ("text/html", "application/xhtml+xml"):
        parser = _Saneador()
        parser.feed(texto)
        parser.close()
        return "\n\n".join(parser.bloques()), parser.titulo()
    raise ContenidoNoSoportado("tipo_no_soportado")


def _partir(texto: str, largo_max: int) -> list[str]:
    """Parte un bloque largo en limites de oracion; una oracion excesiva se corta dura."""
    if len(texto) <= largo_max:
        return [texto]
    partes: list[str] = []
    actual = ""
    for oracion in _FIN_ORACION.split(texto):
        candidato = f"{actual} {oracion}".strip() if actual else oracion
        if len(candidato) <= largo_max:
            actual = candidato
            continue
        if actual:
            partes.append(actual)
        while len(oracion) > largo_max:
            partes.append(oracion[:largo_max])
            oracion = oracion[largo_max:]
        actual = oracion
    if actual:
        partes.append(actual)
    return partes


def extraer_fragmentos(texto: str, largo_max: int = LARGO_FRAGMENTO_MAX) -> list[str]:
    """Bloques deduplicados por igualdad exacta, con los largos partidos en oraciones."""
    fragmentos: list[str] = []
    vistos: set[str] = set()
    for bloque in texto.split("\n\n"):
        limpio = " ".join(bloque.split())
        if not limpio:
            continue
        for parte in _partir(limpio, largo_max):
            if parte in vistos:
                continue
            vistos.add(parte)
            fragmentos.append(parte)
    return fragmentos


__all__ = [
    "ContenidoNoSoportado",
    "INTENTOS",
    "LARGO_FRAGMENTO_MAX",
    "LimitesConsulta",
    "MAX_BYTES",
    "MAX_FRAGMENTOS",
    "MAX_REDIRECCIONES",
    "MIMES_PERMITIDOS",
    "TIEMPO_ESPERA_S",
    "extraer_fragmentos",
    "sanear",
    "tipo_mime",
]
