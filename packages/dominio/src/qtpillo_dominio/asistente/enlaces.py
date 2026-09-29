"""Enlaces y limpieza del texto del asistente: solo rutas internas permitidas y nada que no deba ver la persona.

- `rutas_permitidas`: rutas del mapa visibles para la audiencia en la superficie, más `/verificar/QTP-AAAA-NNNNNN`.
- `sanear`: `[texto](ruta)` permitido queda (si el texto es la ruta misma, se cambia por la etiqueta del mapa);
  cualquier otro enlace se vuelve texto plano; se retiran autoenlaces `<esquema:…>`, URLs sueltas, emojis, signos de
  admiración y el marcado de herramientas que un modelo puede escribir como texto (`<tool_call>…</tool_call>`,
  `[tool_call]…[/tool_call]`, `<invoke …>`, `<parameter …>`, el separador `]<]minimax[>[`); las marcas `[PLACA_n]` y
  `[PLACA]` se dicen «tu placa» («tu [PLACA_1]» queda «tu placa»); se quitan los espacios antes de la puntuación y
  los dobles entre palabras, sin tocar la sangría ni el salto de línea de Markdown.
- `FiltroTexto`: la misma limpieza sobre un stream. Retiene solo lo que todavía puede cambiar (un enlace, una URL, una
  etiqueta o una marca de placa a medio llegar y los espacios finales); desde el comienzo de un bloque de marcado
  descarta todo hasta su cierre o el final de la respuesta.
- `enlaces_de`: los enlaces permitidos del texto final, con la etiqueta del mapa, sin repetir y como máximo cuatro.
- `enlaces_de_respaldo`: si el texto no trae enlaces, como máximo dos de las fichas más afines (los de la primera y,
  si faltan, el primero de la segunda); la política de privacidad solo si la ficha más afín es de privacidad.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

from qtpillo_dominio.asistente.conocimiento import Audiencia, Conocimiento, Ficha, Superficie

MAX_ENLACES = 4
MAX_ENLACES_RESPALDO = 2
RUTA_POLITICA = "/privacidad/politica"
PREFIJO_FICHA_PRIVACIDAD = "privacidad"
TOPE_RETENCION = 400
PATRON_VERIFICAR = re.compile(r"^/verificar/(QTP-[0-9]{4}-[0-9]{6})$")
_ENLACE = re.compile(r"\[([^\[\]\n]{1,200})\]\(\s*((?:[^()\s]|\([^()\s]{0,100}\)){1,300})\s*\)")
_ENLACE_RESIDUAL = re.compile(r"\]\((?:(/[^()\s]{0,300})\))?")
_AUTOENLACE = re.compile(r"<[A-Za-z][A-Za-z0-9+.-]{1,20}:[^<>\s]{1,300}>")
_URL_SUELTA = re.compile(r"(?:https?|ftp)://[^\s)\]>]+|www\.[A-Za-z0-9-]+\.[^\s)\]>]+", re.IGNORECASE)
# Comienzo de un enlace que todavía puede completarse: mismo destino que `_ENLACE` (espacios y un nivel de paréntesis).
_PREFIJO_ENLACE = re.compile(
    r"\[[^\[\]\n]{0,200}(?:\](?:\(\s*(?:[^()\s]|\([^()\s]{0,100}\))*(?:\([^()\s]{0,100})?\s*)?)?"
)
_PREFIJO_AUTOENLACE = re.compile(r"<[A-Za-z0-9+.:/-]{0,300}")
ESQUEMAS_URL = ("https://", "http://", "ftp://", "www.")
_EMOJI = re.compile(
    "[\U0001F000-\U0001FAFF\U00002600-\U000027BF\U00002B00-\U00002BFF\U00002300-\U000023FF"
    "\U0001F1E6-\U0001F1FF\U0000FE0F\U0000200D\U000020E3]"
)
_ADMIRACION_JUNTO = re.compile(r"(?<=[.?:;,])!+|!+(?=[.?:;,])")
_ADMIRACION = re.compile(r"!+")

# Marcado de herramientas escrito como texto (formato de MiniMax, que sirve `innti-dev`).
SEPARADOR_MARCADO = "]<]minimax[>["
_INICIO_MARCADO = re.compile(r"<(?:minimax:)?tool_call\s*>|\[tool_call\]|<invoke[\s>]|<parameter[\s>]", re.IGNORECASE)
_FIN_MARCADO = re.compile(r"</(?:minimax:)?tool_call\s*>|\[/tool_call\]", re.IGNORECASE)
_BLOQUE_MARCADO = re.compile(
    r"(?:<(?:minimax:)?tool_call\s*>|\[tool_call\]|<invoke[\s>]|<parameter[\s>])"
    r".*?(?:</(?:minimax:)?tool_call\s*>|\[/tool_call\]|\Z)",
    re.IGNORECASE | re.DOTALL,
)
_RESTO_MARCADO = re.compile(
    r"\]<\]minimax\[>\[|</(?:minimax:)?tool_call\s*>|\[/tool_call\]|</(?:invoke|parameter)\s*>", re.IGNORECASE
)
_PREFIJOS_MARCADO = (
    SEPARADOR_MARCADO, "<tool_call>", "<minimax:tool_call>", "[tool_call]", "<invoke ", "<invoke>", "<parameter ",
    "<parameter>", "</invoke>", "</parameter>", "</tool_call>", "</minimax:tool_call>", "[/tool_call]",
)
_LARGO_FIN_MARCADO = len("</minimax:tool_call>")
_LARGO_MARCADO = max(len(marca) for marca in _PREFIJOS_MARCADO)

# Marcas de placa: la persona lee «tu placa», nunca la marca.
_PLACA_CON_PALABRA = re.compile(r"(\bplaca)[ \t]+\[PLACA(?:_[1-9])?\]", re.IGNORECASE)
_DETERMINANTES_PLACA = ("tu", "su", "mi", "la", "esa", "esta", "una")
_DETERMINANTE_PLACA = re.compile(
    r"\b(" + "|".join(_DETERMINANTES_PLACA) + r")[ \t]+\[PLACA(?:_[1-9])?\]", re.IGNORECASE
)
_MARCA_PLACA_INICIO = re.compile(r"(?:^|(?<=\n)|(?<=[.?:]\s))\[PLACA(?:_[1-9])?\]")
_MARCA_PLACA = re.compile(r"\[PLACA(?:_[1-9])?\]")
# Última palabra que aún puede quedar pegada a una marca de placa: se retiene hasta ver lo que sigue.
_PREFIJOS_PALABRA_PLACA = sorted(
    {palabra[:largo] for palabra in (*_DETERMINANTES_PLACA, "placa") for largo in range(1, len(palabra) + 1)},
    key=len, reverse=True,
)
_PREFIJO_PLACA = re.compile(
    r"\b(?:" + "|".join(_PREFIJOS_PALABRA_PLACA) + r")[ \t]*(?:\[[A-Za-z0-9_]{0,8}\]?)?$", re.IGNORECASE
)

_ESPACIO_ANTES_DE_PUNTUACION = re.compile(r"(?<=\S)[ \t]+(?=[.,;:?!)])")
_ESPACIOS_INTERNOS = re.compile(r"(?<=\S)[ \t]{2,}(?=\S)")
_ESPACIOS_FINALES = re.compile(r"[ \t]+\Z")


@dataclass(frozen=True)
class EnlaceInterno:
    ruta: str
    etiqueta: str


def rutas_permitidas(conocimiento: Conocimiento, audiencia: Audiencia, superficie: Superficie) -> dict[str, str]:
    """Ruta → etiqueta del mapa para la audiencia y la superficie."""
    return {r.ruta: r.etiqueta for r in conocimiento.rutas_para(audiencia, superficie)}


def resolver(ruta: str, permitidas: Mapping[str, str]) -> EnlaceInterno | None:
    """El enlace interno si `ruta` es una ruta permitida (tolera una barra final) o la verificación de un expediente."""
    camino = ruta.strip()
    if len(camino) > 1 and camino.endswith("/"):
        camino = camino[:-1]
    if camino in permitidas:
        return EnlaceInterno(camino, permitidas[camino])
    numero = PATRON_VERIFICAR.fullmatch(camino)
    if numero is not None:
        return EnlaceInterno(camino, f"Verificar el expediente {numero.group(1)}")
    return None


def _limpiar_caracteres(texto: str) -> str:
    texto = _EMOJI.sub("", texto).replace("¡", "")
    return _ADMIRACION.sub(".", _ADMIRACION_JUNTO.sub("", texto))


def _limpiar(texto: str, permitidas: Mapping[str, str]) -> str:
    """Todo lo de `sanear` salvo la normalización de espacios, que depende del texto anterior."""

    def enlace(coincidencia: re.Match[str]) -> str:
        interno = resolver(coincidencia.group(2), permitidas)
        etiqueta = coincidencia.group(1)
        if interno is None:
            return etiqueta
        if etiqueta.strip().startswith("/"):
            etiqueta = interno.etiqueta
        return f"[{etiqueta}]({interno.ruta})"

    def residual(coincidencia: re.Match[str]) -> str:
        ruta = coincidencia.group(1)
        if ruta is not None and resolver(ruta, permitidas) is not None:
            return coincidencia.group(0)
        return "] (" + coincidencia.group(0)[2:]

    texto = _RESTO_MARCADO.sub("", _BLOQUE_MARCADO.sub("", texto))
    texto = _ENLACE_RESIDUAL.sub(residual, _ENLACE.sub(enlace, texto))
    texto = _AUTOENLACE.sub("", texto)
    texto = _URL_SUELTA.sub("", texto)
    texto = _PLACA_CON_PALABRA.sub(r"\1", _limpiar_caracteres(texto))
    return _DETERMINANTE_PLACA.sub(r"\1 placa", texto)


def _normalizar(texto: str) -> str:
    """Marcas de placa como «tu placa», sin espacios antes de la puntuación ni dobles entre palabras."""
    texto = _MARCA_PLACA.sub("tu placa", _MARCA_PLACA_INICIO.sub("Tu placa", texto))
    return _ESPACIOS_INTERNOS.sub(" ", _ESPACIO_ANTES_DE_PUNTUACION.sub("", texto))


def sanear(texto: str, permitidas: Mapping[str, str]) -> str:
    """Texto listo para mostrar (ver el docstring del módulo)."""
    return _normalizar(_limpiar(texto, permitidas))


def enlaces_de(texto: str, permitidas: Mapping[str, str], *, maximo: int = MAX_ENLACES) -> list[EnlaceInterno]:
    """Enlaces permitidos que aparecen en el texto, en orden y sin repetir."""
    vistos: dict[str, EnlaceInterno] = {}
    for coincidencia in _ENLACE.finditer(texto):
        interno = resolver(coincidencia.group(2), permitidas)
        if interno is not None and interno.ruta not in vistos:
            vistos[interno.ruta] = interno
        if len(vistos) >= maximo:
            break
    return list(vistos.values())


def enlaces_de_rutas(rutas: Iterable[str], permitidas: Mapping[str, str], *, maximo: int = MAX_ENLACES) -> list[EnlaceInterno]:
    """Enlaces permitidos a partir de rutas (las de una ficha), en orden y sin repetir."""
    vistos: dict[str, EnlaceInterno] = {}
    for ruta in rutas:
        interno = resolver(ruta, permitidas)
        if interno is not None and interno.ruta not in vistos:
            vistos[interno.ruta] = interno
        if len(vistos) >= maximo:
            break
    return list(vistos.values())


def enlaces_de_respaldo(fichas: Sequence[Ficha], permitidas: Mapping[str, str]) -> list[EnlaceInterno]:
    """Enlaces cuando el texto no trae ninguno: los de la ficha más afín y, si hace falta, el primero de la segunda;
    como máximo dos. `/privacidad/politica` solo entra si la ficha más afín es de privacidad."""
    if not fichas:
        return []
    privacidad = fichas[0].id.startswith(PREFIJO_FICHA_PRIVACIDAD)
    rutas = list(fichas[0].enlaces) + (list(fichas[1].enlaces[:1]) if len(fichas) > 1 else [])
    rutas = [ruta for ruta in rutas if privacidad or ruta != RUTA_POLITICA]
    return enlaces_de_rutas(rutas, permitidas, maximo=MAX_ENLACES_RESPALDO)


def _es_prefijo_url(palabra: str) -> bool:
    """`palabra` puede ser el comienzo de una URL (`ht`, `https:/`, `www.ej`) o una URL que aún no terminó."""
    if any(c.isspace() or c == ")" for c in palabra):
        return False
    minuscula = palabra.lower()
    return any(esquema.startswith(minuscula) or minuscula.startswith(esquema) for esquema in ESQUEMAS_URL)


def _prefijo_de_marcado(cola: str) -> bool:
    minuscula = cola.lower()
    return any(marca.startswith(minuscula) for marca in _PREFIJOS_MARCADO)


def _inicio_pendiente(texto: str) -> int:
    """Posición desde la que el final del texto aún puede completar un enlace, una URL, marcado o una marca de placa."""
    corte = len(texto)
    for apertura, prefijo in (("[", _PREFIJO_ENLACE), ("<", _PREFIJO_AUTOENLACE)):
        posicion = texto.rfind(apertura, max(0, len(texto) - TOPE_RETENCION))
        if posicion != -1 and prefijo.fullmatch(texto, posicion):
            corte = min(corte, posicion)
    for posicion in range(max(0, len(texto) - _LARGO_MARCADO), len(texto)):
        if texto[posicion] in "]<" and _prefijo_de_marcado(texto[posicion:]):
            corte = min(corte, posicion)
            break
    inicio_palabra = max(texto.rfind(" "), texto.rfind("\n"), texto.rfind("("), texto.rfind("\t")) + 1
    if inicio_palabra < len(texto) and len(texto) - inicio_palabra <= TOPE_RETENCION and _es_prefijo_url(texto[inicio_palabra:]):
        corte = min(corte, inicio_palabra)
    placa = _PREFIJO_PLACA.search(texto, max(0, len(texto) - 40))
    if placa is not None:
        corte = min(corte, placa.start())
    return corte


class FiltroTexto:
    """Limpieza incremental: `alimentar` devuelve lo que ya es seguro mostrar y `cerrar` el resto.

    Concatenar las salidas equivale a `sanear` del texto completo (salvo espacios en el borde de un retiro).
    `marcado_retirado` indica si se descartó marcado de herramientas.
    """

    def __init__(self, permitidas: Mapping[str, str]) -> None:
        self._permitidas = permitidas
        self._pendiente = ""
        self._descartando = False
        self._espacios = ""
        self._ultimo = ""
        self.marcado_retirado = False

    def _separar(self) -> str:
        """Texto listo para limpiar; deja en `_pendiente` lo que aún puede cambiar y descarta los bloques de marcado."""
        listo: list[str] = []
        self._pendiente = self._pendiente.replace(SEPARADOR_MARCADO, "")
        while True:
            if self._descartando:
                fin = _FIN_MARCADO.search(self._pendiente)
                if fin is None:
                    self._pendiente = self._pendiente[-_LARGO_FIN_MARCADO:]
                    break
                self._pendiente = self._pendiente[fin.end() :]
                self._descartando = False
                continue
            inicio = _INICIO_MARCADO.search(self._pendiente)
            if inicio is not None:
                listo.append(self._pendiente[: inicio.start()])
                self._pendiente = self._pendiente[inicio.start() :]
                self._descartando = self.marcado_retirado = True
                continue
            corte = _inicio_pendiente(self._pendiente)
            listo.append(self._pendiente[:corte])
            self._pendiente = self._pendiente[corte:]
            break
        return "".join(listo)

    def _emitir(self, limpio: str, *, final: bool) -> str:
        contexto = self._ultimo + self._espacios
        salida = _normalizar(contexto + limpio)[len(self._ultimo) :]
        if not final:
            espacios = _ESPACIOS_FINALES.search(salida)
            self._espacios = espacios.group(0) if espacios else ""
            salida = salida[: len(salida) - len(self._espacios)]
        else:
            self._espacios = ""
        if salida:
            self._ultimo = salida[-1]
        return salida

    def alimentar(self, fragmento: str) -> str:
        self._pendiente += fragmento
        listo = self._separar()
        return self._emitir(_limpiar(listo, self._permitidas), final=False) if listo or self._espacios else ""

    def cerrar(self) -> str:
        resto = "" if self._descartando else self._pendiente
        self._pendiente, self._descartando = "", False
        return self._emitir(_limpiar(resto, self._permitidas), final=True)


__all__ = [
    "MAX_ENLACES",
    "SEPARADOR_MARCADO",
    "EnlaceInterno",
    "FiltroTexto",
    "enlaces_de",
    "enlaces_de_respaldo",
    "enlaces_de_rutas",
    "resolver",
    "rutas_permitidas",
    "sanear",
]
