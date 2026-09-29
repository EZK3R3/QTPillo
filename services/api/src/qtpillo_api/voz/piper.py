"""Texto → frases con fonemas e ids para el modelo Piper (`preparar`) y configuración del modelo (`cargar_config`).

`preparar(texto, config)` normaliza (`normalizacion.normalizar`), divide en frases de hasta 300 caracteres
(`dividir_frases`), fonemiza cada una con la voz espeak del modelo (`fonetica.fonemizar(frase, config.voz_espeak)`) y
la convierte a ids (`ids_fonemas`); omite las frases que se quedan sin fonemas. Cada `FrasePreparada` se sintetiza por
separado: el motor concatena el audio. Nunca lanza con un `str`.

`ids_fonemas` sigue la convención de Piper: `^`, `_`, y tras cada fonema su id y `_`, y al final `$`; el texto se pasa a
NFD antes de mapear y lo que no está en `phoneme_id_map` (por ejemplo `¿` y `¡`, que espeak conserva) se omite. Los ids
salen siempre del mapa del modelo: cada voz tiene el suyo.

`cargar_config` lee el `.onnx.json` del modelo y falla con `ErrorConfigVoz` si falta la forma mínima:
`audio.sample_rate` entero positivo, `phoneme_id_map` con listas de enteros no negativos e ids para `^`, `$` y `_`,
`espeak.voice` en `VOCES_ESPEAK` (`es` o `es-419`, las que reproduce el G2P propio) y `phoneme_type` `espeak` si viene.
Las escalas de `inference` son opcionales (por defecto, las de Piper: 0.667, 1.0 y 0.8). Nada de este módulo carga el
modelo ONNX.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType

from qtpillo_api.voz.fonetica import VOCES, fonemizar
from qtpillo_api.voz.normalizacion import normalizar

__all__ = [
    "MAXIMO_FRASE",
    "VOCES_ESPEAK",
    "ConfigVoz",
    "ErrorConfigVoz",
    "FrasePreparada",
    "cargar_config",
    "dividir_frases",
    "ids_fonemas",
    "preparar",
]

VOCES_ESPEAK = VOCES
MAXIMO_FRASE = 300
INICIO, FIN, RELLENO = "^", "$", "_"
_INFERENCIA_PIPER = {"noise_scale": 0.667, "length_scale": 1.0, "noise_w": 0.8}


class ErrorConfigVoz(ValueError):
    """El `.onnx.json` no tiene la forma que necesita la voz; el mensaje dice qué campo falla."""


@dataclass(frozen=True)
class ConfigVoz:
    """Lo que la voz necesita del `.onnx.json`: audio, escalas de inferencia y el mapa fonema → ids."""

    sample_rate: int
    noise_scale: float
    length_scale: float
    noise_w: float
    mapa: Mapping[str, tuple[int, ...]]
    voz_espeak: str
    nombre: str


@dataclass(frozen=True)
class FrasePreparada:
    """Una frase normalizada, sus fonemas IPA y los ids para el modelo (con `^`, `_` intercalado y `$`)."""

    texto: str
    fonemas: str
    ids: tuple[int, ...]


def _numero(valor: object, campo: str, *, entero: bool = False) -> float:
    if isinstance(valor, bool) or not isinstance(valor, int | float):
        raise ErrorConfigVoz(f"{campo} debe ser un número")
    if entero and (not isinstance(valor, int) or valor <= 0):
        raise ErrorConfigVoz(f"{campo} debe ser un entero positivo")
    if valor < 0:
        raise ErrorConfigVoz(f"{campo} no puede ser negativo")
    return valor


def cargar_config(ruta: Path) -> ConfigVoz:
    """Lee y valida el `.onnx.json` del modelo Piper; `ErrorConfigVoz` con el campo que falla."""
    try:
        datos = json.loads(Path(ruta).read_text(encoding="utf-8"))
    except OSError as error:
        raise ErrorConfigVoz(f"no se pudo leer la configuración de la voz: {ruta}") from error
    except json.JSONDecodeError as error:
        raise ErrorConfigVoz(f"la configuración de la voz no es JSON válido: {error.msg}") from error
    if not isinstance(datos, dict):
        raise ErrorConfigVoz("la configuración de la voz debe ser un objeto JSON")

    audio = datos.get("audio")
    if not isinstance(audio, dict):
        raise ErrorConfigVoz("falta el objeto audio")
    sample_rate = int(_numero(audio.get("sample_rate"), "audio.sample_rate", entero=True))

    inferencia = datos.get("inference", {})
    if not isinstance(inferencia, dict):
        raise ErrorConfigVoz("inference debe ser un objeto")
    escalas = {
        clave: float(_numero(inferencia.get(clave, defecto), f"inference.{clave}"))
        for clave, defecto in _INFERENCIA_PIPER.items()
    }

    espeak = datos.get("espeak")
    voz = espeak.get("voice") if isinstance(espeak, dict) else None
    if voz not in VOCES_ESPEAK:
        raise ErrorConfigVoz(
            f"espeak.voice debe ser una de {', '.join(repr(v) for v in VOCES_ESPEAK)} (las que reproduce el G2P); "
            f"llegó {voz!r}"
        )
    tipo = datos.get("phoneme_type", "espeak")
    if tipo != "espeak":
        raise ErrorConfigVoz(f"phoneme_type debe ser 'espeak'; llegó {tipo!r}")

    crudo = datos.get("phoneme_id_map")
    if not isinstance(crudo, dict) or not crudo:
        raise ErrorConfigVoz("falta phoneme_id_map o está vacío")
    mapa: dict[str, tuple[int, ...]] = {}
    for fonema, ids in crudo.items():
        if (not isinstance(fonema, str) or not fonema or not isinstance(ids, list) or not ids
                or not all(isinstance(i, int) and not isinstance(i, bool) and i >= 0 for i in ids)):
            raise ErrorConfigVoz(f"phoneme_id_map[{fonema!r}] debe ser una lista no vacía de enteros no negativos")
        mapa[fonema] = tuple(ids)
    faltan = [simbolo for simbolo in (INICIO, FIN, RELLENO) if simbolo not in mapa]
    if faltan:
        raise ErrorConfigVoz(f"phoneme_id_map no tiene {', '.join(repr(s) for s in faltan)}")

    return ConfigVoz(
        sample_rate=sample_rate,
        noise_scale=escalas["noise_scale"],
        length_scale=escalas["length_scale"],
        noise_w=escalas["noise_w"],
        mapa=MappingProxyType(mapa),
        voz_espeak=voz,
        nombre=_nombre(datos, Path(ruta)),
    )


def _nombre(datos: dict[str, object], ruta: Path) -> str:
    """«es_ES-carlfm-x_low» si el JSON trae idioma, conjunto y calidad; si no, el nombre del archivo."""
    idioma = datos.get("language")
    codigo = idioma.get("code") if isinstance(idioma, dict) else None
    conjunto = datos.get("dataset")
    audio = datos.get("audio")
    calidad = audio.get("quality") if isinstance(audio, dict) else None
    if all(isinstance(v, str) and v for v in (codigo, conjunto, calidad)):
        return f"{codigo}-{conjunto}-{calidad}"
    nombre = ruta.name
    for sufijo in (".onnx.json", ".json"):
        if nombre.endswith(sufijo):
            return nombre[: -len(sufijo)]
    return nombre


def ids_fonemas(fonemas: str, config: ConfigVoz) -> list[int]:
    """`^ _ (id _)* $` con el mapa del modelo; lo que no está en el mapa se omite."""
    tabla = _tabla_ids(config)
    ids = list(tabla[INICIO])
    for simbolo in unicodedata.normalize("NFD", fonemas):
        seguidos = tabla.get(simbolo)
        if seguidos is not None:
            ids.extend(seguidos)
    ids.extend(config.mapa[FIN])
    return ids


def _tabla_ids(config: ConfigVoz) -> dict[str, tuple[int, ...]]:
    """Fonema → sus ids seguidos del relleno `_` (tuplas: se construye una vez por configuración)."""
    tabla = _TABLAS.get(id(config))
    if tabla is None or tabla[0] is not config:
        relleno = config.mapa[RELLENO]
        tabla = (config, {simbolo: ids + relleno for simbolo, ids in config.mapa.items()})
        _TABLAS[id(config)] = tabla
    return tabla[1]


_TABLAS: dict[int, tuple[ConfigVoz, dict[str, tuple[int, ...]]]] = {}


_FIN_DE_ORACION = re.compile(r"(?<=[.!?…])\s+|\n+")
_PAUSA = re.compile(r"(?<=[,;:])\s+")


def dividir_frases(texto: str, maximo: int = MAXIMO_FRASE) -> list[str]:
    """Oraciones de hasta `maximo` caracteres; una más larga se parte por comas, punto y coma o dos puntos, y si aún
    sobra, por palabras (una palabra más larga que `maximo` se corta)."""
    if maximo <= 0:
        raise ValueError("maximo debe ser positivo")
    frases: list[str] = []
    for oracion in _FIN_DE_ORACION.split(texto):
        oracion = " ".join(oracion.split())
        if not oracion:
            continue
        if len(oracion) <= maximo:
            frases.append(oracion)
            continue
        for tramo in _agrupar(_PAUSA.split(oracion), maximo):
            if len(tramo) <= maximo:
                frases.append(tramo)
            else:
                frases.extend(_agrupar(_partir_palabras(tramo.split(" "), maximo), maximo))
    return frases


def _partir_palabras(palabras: list[str], maximo: int) -> list[str]:
    salida: list[str] = []
    for palabra in palabras:
        while len(palabra) > maximo:
            salida.append(palabra[:maximo])
            palabra = palabra[maximo:]
        if palabra:
            salida.append(palabra)
    return salida


def _agrupar(piezas: list[str], maximo: int) -> list[str]:
    """Une piezas consecutivas con un espacio mientras quepan en `maximo`."""
    grupos: list[str] = []
    actual = ""
    for pieza in piezas:
        if not pieza:
            continue
        candidato = f"{actual} {pieza}" if actual else pieza
        if len(candidato) <= maximo or not actual:
            actual = candidato
        else:
            grupos.append(actual)
            actual = pieza
    if actual:
        grupos.append(actual)
    return grupos


def preparar(texto: str, config: ConfigVoz) -> list[FrasePreparada]:
    """Normaliza, divide, fonemiza y convierte a ids; omite las frases que no dejan ningún fonema."""
    frases: list[FrasePreparada] = []
    for frase in dividir_frases(normalizar(texto)):
        fonemas = fonemizar(frase, config.voz_espeak)
        if not any(c.isalpha() for c in fonemas):
            continue
        frases.append(FrasePreparada(texto=frase, fonemas=fonemas, ids=tuple(ids_fonemas(fonemas, config))))
    return frases
