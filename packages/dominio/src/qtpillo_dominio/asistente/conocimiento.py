"""Conocimiento curado del asistente: carga validada de `conocimiento.json` y recuperación léxica determinista.

El archivo tiene la forma de `packages/contracts/schemas/asistente_conocimiento.v1.json` y se valida al cargar con
modelos pydantic equivalentes más tres reglas que el esquema no expresa: ids de ficha únicos, rutas únicas y cada
enlace de una ficha presente en `rutas`. Un archivo inválido falla al cargar, nunca en mitad de una respuesta.

Recuperación: texto en minúsculas y sin tildes, palabras vacías del español fuera, raíz ligera por sufijos y un BM25
sobre campos ponderados (`titulo` ×3, `palabras_clave` ×2, `contenido` ×1), más una bonificación cuando una palabra
clave completa aparece en la consulta. Mismo archivo y misma consulta → mismo orden (empates por posición).
"""

from __future__ import annotations

import json
import math
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from functools import lru_cache
from importlib import resources
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError

Audiencia = Literal["publico", "personal"]
Superficie = Literal["portal", "backoffice", "todo"]

PATRON_CAMINO = r"^/([a-z0-9_-][a-z0-9/_-]{0,158})?$"
PATRON_ID_FICHA = r"^[a-z0-9.-]{3,60}$"
PATRON_FUENTE = r"^[A-Za-z0-9_.-][A-Za-z0-9_./-]{0,199}(#\S{1,80})?$"
PESO_TITULO = 3
PESO_PALABRAS_CLAVE = 2
PESO_CONTENIDO = 1
BM25_K1 = 1.2
BM25_B = 0.75
BONO_FRASE_CLAVE = 1.5
LONGITUD_MINIMA_RAIZ = 4

PALABRAS_VACIAS = frozenset(
    """
    a al algo algun alguna algunas alguno algunos ante antes aqui asi aun cada como con contra cual cuales cuando
    de del desde donde dos e el ella ellas ellos en entre era eran es esa esas ese eso esos esta estan estar estas
    este esto estos fue fueron ha hace hacer han hasta hay la las le les lo los mas me mi mis mucho muy nada ni no
    nos nosotros o os otra otras otro otros para pero poco por porque puede pueden puedo que quien se sea ser si
    sin sobre solo son su sus tambien tan tanto te tengo ti tiene tienen todo todos tu tus un una unas uno unos
    usted ustedes va van y ya yo quiero quisiera saber necesito dime decir favor hola gracias buenas buenos dias
    tardes noches pasa cosa cosas
    """.split()
)
SUFIJOS = (
    "aciones", "amientos", "imientos", "amiento", "imiento", "acion", "mente", "ancias", "ancia", "ando", "iendo",
    "ados", "adas", "idos", "idas", "ado", "ada", "ido", "ida", "ar", "er", "ir", "es", "os", "as", "s", "o", "a", "e",
)
_TOKEN = re.compile(r"[a-z]\.\d{2}|[a-z0-9]+")

Texto80 = Annotated[str, StringConstraints(min_length=1, max_length=80)]
Camino = Annotated[str, StringConstraints(min_length=1, max_length=160, pattern=PATRON_CAMINO)]


class _Estricto(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class RutaMapa(_Estricto):
    """Ruta de la app con su etiqueta, para quién es y en qué builds existe."""

    ruta: Camino
    etiqueta: Texto80
    descripcion: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    audiencia: Audiencia
    superficies: tuple[Superficie, ...] = Field(min_length=1, max_length=3)


class Ficha(_Estricto):
    """Hechos verificados de un tema, con enlaces del mapa, preguntas de seguimiento y fuentes del repo."""

    id: Annotated[str, StringConstraints(min_length=3, max_length=60, pattern=PATRON_ID_FICHA)]
    titulo: Texto80
    audiencia: Audiencia
    palabras_clave: tuple[Annotated[str, StringConstraints(min_length=1, max_length=40)], ...] = Field(min_length=3, max_length=20)
    contenido: Annotated[str, StringConstraints(min_length=1, max_length=1600)]
    enlaces: tuple[Camino, ...] = Field(max_length=4)
    preguntas: tuple[Annotated[str, StringConstraints(min_length=1, max_length=120)], ...] = Field(min_length=1, max_length=3)
    fuentes: tuple[Annotated[str, StringConstraints(min_length=1, max_length=240, pattern=PATRON_FUENTE)], ...] = Field(
        min_length=1, max_length=4
    )


class _Archivo(_Estricto):
    version: Annotated[str, StringConstraints(min_length=10, max_length=10, pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")]
    rutas: tuple[RutaMapa, ...] = Field(min_length=1, max_length=60)
    fichas: tuple[Ficha, ...] = Field(min_length=1, max_length=120)


class ConocimientoInvalido(ValueError):
    """El archivo de conocimiento no cumple su forma o sus reglas; el mensaje nombra la regla, nunca el contenido."""


def normalizar(texto: str) -> str:
    """Minúsculas y sin marcas diacríticas (ñ → n), para comparar sin depender de tildes."""
    descompuesto = unicodedata.normalize("NFD", texto.lower())
    return "".join(c for c in descompuesto if unicodedata.category(c) != "Mn")


def raiz(palabra: str) -> str:
    """Raíz ligera: quita el primer sufijo común que deje al menos cuatro letras (reportes, reportar → report)."""
    if palabra[:1].isdigit() or "." in palabra:
        return palabra
    for sufijo in SUFIJOS:
        if palabra.endswith(sufijo) and len(palabra) - len(sufijo) >= LONGITUD_MINIMA_RAIZ:
            return palabra[: -len(sufijo)]
    return palabra


def terminos(texto: str) -> list[str]:
    """Términos indexables de un texto: normalizado, sin palabras vacías y reducido a su raíz."""
    return [raiz(t) for t in _TOKEN.findall(normalizar(texto)) if t not in PALABRAS_VACIAS and (len(t) > 1 or t.isdigit())]


@dataclass(frozen=True)
class Coincidencia:
    """Ficha recuperada y su puntaje (redondeado a seis decimales para que el orden sea estable)."""

    ficha: Ficha
    puntaje: float


@dataclass(frozen=True)
class _Indice:
    frecuencias: tuple[Counter[str], ...]
    longitudes: tuple[float, ...]
    promedio: float
    idf: dict[str, float]
    frases: tuple[tuple[str, ...], ...]


def _indexar(fichas: Sequence[Ficha]) -> _Indice:
    frecuencias: list[Counter[str]] = []
    frases: list[tuple[str, ...]] = []
    for ficha in fichas:
        conteo: Counter[str] = Counter()
        for termino in terminos(ficha.titulo):
            conteo[termino] += PESO_TITULO
        for clave in ficha.palabras_clave:
            for termino in terminos(clave):
                conteo[termino] += PESO_PALABRAS_CLAVE
        for termino in terminos(ficha.contenido):
            conteo[termino] += PESO_CONTENIDO
        frecuencias.append(conteo)
        frases.append(tuple(f" {' '.join(_TOKEN.findall(normalizar(c)))} " for c in ficha.palabras_clave))
    total = len(fichas)
    documentos: Counter[str] = Counter()
    for conteo in frecuencias:
        documentos.update(conteo.keys())
    idf = {t: math.log(1 + (total - df + 0.5) / (df + 0.5)) for t, df in documentos.items()}
    longitudes = tuple(float(sum(c.values())) for c in frecuencias)
    promedio = sum(longitudes) / total if total else 1.0
    return _Indice(tuple(frecuencias), longitudes, promedio or 1.0, idf, tuple(frases))


@dataclass(frozen=True)
class Conocimiento:
    """Mapa de rutas y fichas validados, con su índice léxico."""

    version: str
    rutas: tuple[RutaMapa, ...]
    fichas: tuple[Ficha, ...]
    _indice: _Indice = field(repr=False, compare=False)

    @classmethod
    def desde_datos(cls, datos: object) -> Conocimiento:
        try:
            archivo = _Archivo.model_validate(datos)
        except ValidationError as exc:
            rutas = sorted({"/".join(str(p) for p in e["loc"]) for e in exc.errors(include_input=False, include_url=False)})
            raise ConocimientoInvalido(f"conocimiento: no cumple asistente_conocimiento.v1 en {', '.join(rutas[:5])}") from None
        caminos = [r.ruta for r in archivo.rutas]
        if len(set(caminos)) != len(caminos):
            raise ConocimientoInvalido("conocimiento: rutas repetidas")
        ids = [f.id for f in archivo.fichas]
        if len(set(ids)) != len(ids):
            raise ConocimientoInvalido("conocimiento: ids de ficha repetidos")
        huerfanos = sorted({e for f in archivo.fichas for e in f.enlaces} - set(caminos))
        if huerfanos:
            raise ConocimientoInvalido(f"conocimiento: enlaces sin ruta en el mapa: {', '.join(huerfanos[:5])}")
        return cls(archivo.version, archivo.rutas, archivo.fichas, _indexar(archivo.fichas))

    # ------------------------------------------------------------------------------------------ audiencia

    @staticmethod
    def visible(audiencia_ficha: str, audiencia: Audiencia) -> bool:
        """Lo público lo ven todos; lo del personal, solo el personal."""
        return audiencia_ficha == "publico" or audiencia == "personal"

    def fichas_para(self, audiencia: Audiencia) -> tuple[Ficha, ...]:
        return tuple(f for f in self.fichas if self.visible(f.audiencia, audiencia))

    def rutas_para(self, audiencia: Audiencia, superficie: Superficie) -> tuple[RutaMapa, ...]:
        """Rutas visibles para la audiencia que existen en el build; en `backoffice` también las públicas, que la
        web abre en el portal."""
        return tuple(
            r
            for r in self.rutas
            if self.visible(r.audiencia, audiencia)
            and (superficie in r.superficies or (superficie == "backoffice" and r.audiencia == "publico"))
        )

    def ruta_actual(self, camino: str, audiencia: Audiencia, superficie: Superficie) -> RutaMapa | None:
        """Ruta del mapa que mejor describe `camino`: la exacta o la de prefijo más largo (sin identificadores)."""
        candidatas = [
            r for r in self.rutas_para(audiencia, superficie)
            if camino == r.ruta or (r.ruta != "/" and camino.startswith(r.ruta + "/"))
        ]
        return max(candidatas, key=lambda r: len(r.ruta)) if candidatas else None

    # ------------------------------------------------------------------------------------------ recuperación

    def buscar(self, consulta: str, audiencia: Audiencia, *, limite: int = 3, minimo: float = 0.0) -> list[Coincidencia]:
        """Fichas visibles ordenadas por afinidad con `consulta`; solo las de puntaje mayor que `minimo`."""
        consulta_terminos = list(dict.fromkeys(terminos(consulta)))
        frase = f" {' '.join(_TOKEN.findall(normalizar(consulta)))} "
        indice = self._indice
        resultados: list[tuple[float, int, Ficha]] = []
        for posicion, ficha in enumerate(self.fichas):
            if not self.visible(ficha.audiencia, audiencia):
                continue
            frecuencias = indice.frecuencias[posicion]
            normal = 1 - BM25_B + BM25_B * indice.longitudes[posicion] / indice.promedio
            puntaje = 0.0
            for termino in consulta_terminos:
                tf = frecuencias.get(termino, 0)
                if tf:
                    puntaje += indice.idf[termino] * tf * (BM25_K1 + 1) / (tf + BM25_K1 * normal)
            puntaje += BONO_FRASE_CLAVE * sum(1 for clave in indice.frases[posicion] if clave.strip() and clave in frase)
            puntaje = round(puntaje, 6)
            if puntaje > minimo:
                resultados.append((puntaje, posicion, ficha))
        resultados.sort(key=lambda r: (-r[0], r[1]))
        return [Coincidencia(ficha, puntaje) for puntaje, _, ficha in resultados[:limite]]

    def ficha(self, id_ficha: str) -> Ficha | None:
        return next((f for f in self.fichas if f.id == id_ficha), None)


def _leer(origen: str | Path | None) -> str:
    if origen is None:
        return resources.files("qtpillo_dominio.asistente").joinpath("conocimiento.json").read_text(encoding="utf-8")
    return Path(origen).read_text(encoding="utf-8")


def cargar_conocimiento(origen: str | Path | None = None) -> Conocimiento:
    """Conocimiento desde `origen` (por defecto el `conocimiento.json` del paquete); el del paquete queda en caché."""
    if origen is None:
        return _conocimiento_del_paquete()
    return Conocimiento.desde_datos(json.loads(_leer(origen)))


@lru_cache(maxsize=1)
def _conocimiento_del_paquete() -> Conocimiento:
    return Conocimiento.desde_datos(json.loads(_leer(None)))


def unir(textos: Iterable[str]) -> str:
    """Concatena textos para una consulta de recuperación."""
    return " ".join(t for t in textos if t)


__all__ = [
    "Audiencia",
    "Coincidencia",
    "Conocimiento",
    "ConocimientoInvalido",
    "Ficha",
    "RutaMapa",
    "Superficie",
    "cargar_conocimiento",
    "normalizar",
    "raiz",
    "terminos",
    "unir",
]
