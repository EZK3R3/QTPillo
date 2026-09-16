"""Localización y validación de los JSON Schema canónicos de `packages/contracts`.

La base valida `score_card.v3`, `vlm_salida.v1` y `evaluacion_corrida.v1` con CHECK de
`pg_jsonschema`; el simulador valida antes de insertar con el mismo esquema para que un
rechazo de trigger nunca sea por forma.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

import jsonschema


class EsquemaNoEncontrado(RuntimeError):
    """No se localizó `packages/contracts/schemas` desde el árbol del repositorio."""


def directorio_esquemas(desde: Path | None = None) -> Path:
    """Sube por el árbol hasta hallar `packages/contracts/schemas`."""
    actual = (desde or Path(__file__)).resolve()
    for candidato in (actual, *actual.parents):
        prueba = candidato / "packages" / "contracts" / "schemas"
        if prueba.is_dir():
            return prueba
    raise EsquemaNoEncontrado("packages/contracts/schemas no está en el árbol del repositorio")


@lru_cache(maxsize=32)
def cargar_esquema(nombre: str) -> dict[str, Any]:
    """Carga `<nombre>.json` (por ejemplo `score_card.v3`) resolviendo `senal_detalle.v1` en local."""
    base = directorio_esquemas()
    with open(base / f"{nombre}.json", encoding="utf-8") as fh:
        esquema = json.load(fh)
    # resultado_antifraude.v1 referencia senal_detalle.v1.json por $ref relativo: se inserta
    # el documento para validar sin red.
    try:
        detalle_ref = esquema["$defs"]["senal"]["properties"]["detalle"]
        if detalle_ref.get("$ref") == "senal_detalle.v1.json":
            with open(base / "senal_detalle.v1.json", encoding="utf-8") as fh:
                esquema["$defs"]["senal"]["properties"]["detalle"] = json.load(fh)
    except (KeyError, TypeError):
        pass
    return esquema


def validar(instancia: Any, nombre: str) -> None:
    """Valida `instancia` contra el esquema canónico; lanza `jsonschema.ValidationError`."""
    jsonschema.validate(instancia, cargar_esquema(nombre))


def es_valido(instancia: Any, nombre: str) -> bool:
    try:
        validar(instancia, nombre)
    except jsonschema.ValidationError:
        return False
    return True


__all__ = ["EsquemaNoEncontrado", "directorio_esquemas", "cargar_esquema", "validar", "es_valido"]
