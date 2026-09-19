"""GENERADO por generar_py.py; editar los JSON Schema, no estos modelos."""
from __future__ import annotations

from collections.abc import Mapping
from functools import cache
from typing import Any
from urllib.parse import urlparse

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import ValidationError as ErrorDeEsquema
from pydantic import BaseModel, ConfigDict, model_validator
from pydantic_core import to_jsonable_python

from ._esquemas import ESQUEMAS

MAX_ERRORES = 5
FORMAT_CHECKER = FormatChecker()


@FORMAT_CHECKER.checks('uri')
def _uri(value: Any) -> bool:
    if not isinstance(value, str) or any(char.isspace() for char in value):
        return False
    parsed = urlparse(value)
    return bool(parsed.scheme and (parsed.netloc or parsed.scheme in ('mailto', 'urn')))


@cache
def validador(clave: str) -> Draft202012Validator:
    """Validador 2020-12 del contrato `clave` con verificación de formatos (uuid, date-time, date, uri)."""
    return Draft202012Validator(ESQUEMAS[clave], format_checker=FORMAT_CHECKER)


def ruta(error: ErrorDeEsquema) -> str:
    """Ruta del dato que falla, sin su valor: `$` para la raíz, `$/evidencias/0/mime` para un elemento."""
    return '$' + ''.join(f'/{parte}' for parte in error.absolute_path)


def describir(errores: list[ErrorDeEsquema]) -> str:
    """Mensaje con la ruta y la palabra clave incumplida de cada error; nunca el valor rechazado."""
    partes = [f"{ruta(error)}: no cumple '{error.validator}'" for error in errores[:MAX_ERRORES]]
    if len(errores) > MAX_ERRORES:
        partes.append(f'y {len(errores) - MAX_ERRORES} más')
    return '; '.join(partes)


def _json_compatible(datos: Any) -> Any:
    """Copia del dato con modelos anidados, UUID y fechas ya serializados, como los recibiría un cliente JSON."""
    if isinstance(datos, BaseModel):
        return datos.model_dump(mode='json', exclude_unset=True)
    if isinstance(datos, Mapping):
        return {clave: _json_compatible(valor) for clave, valor in datos.items()}
    if isinstance(datos, (list, tuple)):
        return [_json_compatible(valor) for valor in datos]
    return to_jsonable_python(datos, fallback=lambda valor: valor)


class ContratoValidado(BaseModel):
    """Base de los modelos generados.

    El modelo raíz de cada contrato (clave `<módulo>.<Clase>` en `ESQUEMAS`) valida el dato crudo contra su
    JSON Schema antes de la validación de campos de Pydantic; los modelos anidados y los `RootModel` quedan
    exentos porque su clave no está en `ESQUEMAS`. Los errores llevan solo ruta y palabra clave, y
    `hide_input_in_errors` evita que Pydantic repita el dato rechazado en el texto del `ValidationError`.
    """

    model_config = ConfigDict(hide_input_in_errors=True)

    @model_validator(mode='before')
    @classmethod
    def _validar_contrato_canonico(cls, datos: Any) -> Any:
        clave = f'{cls.__module__}.{cls.__qualname__}'
        if clave not in ESQUEMAS or not isinstance(datos, Mapping):
            return datos
        errores = sorted(validador(clave).iter_errors(_json_compatible(datos)),
                         key=lambda error: (error.json_path, str(error.validator)))
        if errores:
            raise ValueError(describir(errores))
        return datos
