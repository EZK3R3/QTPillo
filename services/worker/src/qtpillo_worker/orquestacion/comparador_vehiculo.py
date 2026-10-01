"""Comparador determinístico de atributos registral↔observado (CA-runt-comparador-alerta).

Módulo PURO: sin I/O, sin red y sin inferencia. Recibe la observación del VLM
(``atributos_vehiculo.v1``) y la ficha registral minimizada (``vehiculos_reporte``
color/marca + ``runt_snapshot.clase``) y decide por atributo ``coincide`` /
``discrepa`` / ``indeterminado``.

Reglas duras (CA):
- Un atributo solo ``coincide``/``discrepa`` cuando AMBOS lados son confiables:
  el observado tiene valor y confianza ``>= 0.5``, y el registral es no-null.
- Cualquier otra combinación (ausencia, baja confianza, sin ficha) es
  ``indeterminado``: una ausencia o una duda NUNCA se convierte en discrepancia.
- ``clase`` solo se compara si la ficha la trae (``runt_snapshot.clase`` no null).
- Normalización por ``lower + trim + sin acentos + alias`` con mapas CERRADOS.
- Nunca lanza: un input raro produce ``indeterminado`` en ese atributo.

El front NO recalcula: la comparación persistida es un dato del servidor.
"""

from __future__ import annotations

import math
import unicodedata
from typing import Any

#: Umbral de confianza del lado observado por debajo del cual no se compara.
UMBRAL_CONF_OBSERVADO = 0.5
FUENTE_FICHA_MOCK = "mock"
RESULTADOS = ("coincide", "discrepa", "indeterminado")
ATRIBUTOS = ("color", "marca", "clase")

#: Mapas alias CERRADOS. Solo equivalencias conocidas del inventario; una
#: variante no listada se compara literal (normalizada). El dueño del alias es
#: el servidor: el front nunca reinterpreta.
_ALIAS_COLOR: dict[str, str] = {
    "gris": "gris", "plata": "gris", "plateado": "gris",
}
_ALIAS_MARCA: dict[str, str] = {
    "chevrolet": "chevrolet", "chevy": "chevrolet",
}
_ALIAS_CLASE: dict[str, str] = {
    "automovil": "automovil", "auto": "automovil", "carro": "automovil",
    "motocicleta": "motocicleta", "moto": "motocicleta",
}
_ALIAS: dict[str, dict[str, str]] = {
    "color": _ALIAS_COLOR, "marca": _ALIAS_MARCA, "clase": _ALIAS_CLASE,
}


def _sin_acentos(texto: str) -> str:
    return "".join(
        caracter for caracter in unicodedata.normalize("NFKD", texto)
        if not unicodedata.combining(caracter)
    )


def normalizar_valor(valor: Any, atributo: str | None = None) -> str | None:
    """Valor normalizado (``lower``+``trim``+sin acentos+alias) o ``None``.

    Un valor no textual, vacío o solo espacios no es comparable: devuelve
    ``None`` (el atributo quedará ``indeterminado``). ``atributo`` selecciona el
    mapa alias cerrado.
    """
    if not isinstance(valor, str):
        return None
    texto = _sin_acentos(valor.strip().lower())
    if not texto:
        return None
    alias = _ALIAS.get(atributo or "", {})
    return alias.get(texto, texto)


def _mostrar(valor: Any) -> str | None:
    """Valor de presentación: texto recortado a 200, o ``None`` (nunca lanza)."""
    if not isinstance(valor, str):
        return None
    texto = valor.strip()
    return texto[:200] if texto else None


def _confianza(valor: Any) -> float | None:
    """Confianza 0..1 o ``None`` (rechaza booleanos y valores no finitos)."""
    if isinstance(valor, bool) or not isinstance(valor, (int, float)):
        return None
    numero = float(valor)
    if not math.isfinite(numero) or not 0.0 <= numero <= 1.0:
        return None
    return numero


def _comparar_uno(
    observado: Any, conf_observado: Any, registral: Any, *,
    atributo: str, umbral: float,
) -> dict[str, Any]:
    obs_norm = normalizar_valor(observado, atributo)
    reg_norm = normalizar_valor(registral, atributo)
    conf = _confianza(conf_observado)
    confiable_obs = obs_norm is not None and conf is not None and conf >= umbral
    confiable_reg = reg_norm is not None
    if confiable_obs and confiable_reg:
        resultado = "coincide" if obs_norm == reg_norm else "discrepa"
    else:
        resultado = "indeterminado"
    return {
        "observado": _mostrar(observado),
        "registral": _mostrar(registral),
        "resultado": resultado,
        "confianzas": {"observado": conf, "registral": None},
    }


def _indeterminado(atributo: str) -> dict[str, Any]:
    return {
        "observado": None,
        "registral": None,
        "resultado": "indeterminado",
        "confianzas": {"observado": None, "registral": None},
    }


def comparar_atributos(
    observado: Any,
    ficha: Any,
    *,
    umbral_conf: float = UMBRAL_CONF_OBSERVADO,
) -> dict[str, Any]:
    """Compara la observación VLM contra la ficha registral, atributo a atributo.

    ``observado`` = ``{color, marca, clase, color_conf, marca_conf, clase_conf}``
    (de ``atributos_vehiculo.v1``); ``ficha`` = ``{color, marca, clase}`` donde
    ``clase`` es ``runt_snapshot.clase`` (puede ser ``None``). Devuelve la forma
    de ``comparacion_vehiculo.v1`` con ``fuente_ficha='mock'``. Nunca lanza.
    """
    try:
        obs = observado if isinstance(observado, dict) else {}
        ficha_dict = ficha if isinstance(ficha, dict) else {}
        umbral = float(umbral_conf) if isinstance(
            umbral_conf, (int, float)) and not isinstance(umbral_conf, bool) \
            else UMBRAL_CONF_OBSERVADO
        return {
            "color": _comparar_uno(
                obs.get("color"), obs.get("color_conf"), ficha_dict.get("color"),
                atributo="color", umbral=umbral,
            ),
            "marca": _comparar_uno(
                obs.get("marca"), obs.get("marca_conf"), ficha_dict.get("marca"),
                atributo="marca", umbral=umbral,
            ),
            "clase": _comparar_uno(
                obs.get("clase"), obs.get("clase_conf"), ficha_dict.get("clase"),
                atributo="clase", umbral=umbral,
            ),
            "fuente_ficha": FUENTE_FICHA_MOCK,
        }
    except Exception:  # noqa: BLE001 — un input raro queda indeterminado, jamás lanza
        return {
            "color": _indeterminado("color"),
            "marca": _indeterminado("marca"),
            "clase": _indeterminado("clase"),
            "fuente_ficha": FUENTE_FICHA_MOCK,
        }


def atributos_discrepantes(comparacion: Any) -> list[str]:
    """Atributos con resultado ``discrepa`` (lista vacía si no hay comparación)."""
    if not isinstance(comparacion, dict):
        return []
    return [
        atributo for atributo in ATRIBUTOS
        if isinstance(comparacion.get(atributo), dict)
        and comparacion[atributo].get("resultado") == "discrepa"
    ]


__all__ = [
    "ATRIBUTOS",
    "FUENTE_FICHA_MOCK",
    "RESULTADOS",
    "UMBRAL_CONF_OBSERVADO",
    "atributos_discrepantes",
    "comparar_atributos",
    "normalizar_valor",
]
