"""E5: verificación pública de un expediente. La salida de `verificar_expediente()` se valida contra el contrato.

`verificacion_expediente.v1` tiene `additionalProperties: false`: cualquier campo que la base añadiera (placa, autor,
ubicación) hace fallar la validación y la respuesta se rechaza como `respuesta_invalida` antes de salir.
"""

from __future__ import annotations

import re

from pydantic import ValidationError

from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.modelos import VerificacionExpedienteV1
from qtpillo_dominio.puertos import RepositorioServicio

PATRON_EXPEDIENTE = re.compile(r"^QTP-[0-9]{4}-[0-9]{6}$")


def verificar_expediente(numero: str, *, servicio: RepositorioServicio) -> VerificacionExpedienteV1:
    """`verificar_expediente(numero)` como `qtpillo_api`; `None` → `expediente_no_encontrado`; fuera de esquema → `respuesta_invalida`."""
    if not PATRON_EXPEDIENTE.fullmatch(numero):
        raise ErrorDominio("contrato_invalido", "invalido", {"campo": "numero_expediente"})
    datos = servicio.verificar_expediente(numero)
    if datos is None:
        raise ErrorDominio("expediente_no_encontrado", "no_encontrado")
    try:
        return VerificacionExpedienteV1.model_validate(datos)
    except ValidationError as exc:
        raise ErrorDominio("respuesta_invalida", "dependencia") from exc


__all__ = ["PATRON_EXPEDIENTE", "verificar_expediente"]
