"""E6: integración con Innti/SSDD/Dei. La api key solo se compara en `autenticar_cliente_integracion()`; cada llamada se audita.

La clave debe tener la forma `qtp_<64 hex>`; con otra forma se responde `api_key_invalida` sin tocar la base.
`verificar_integridad_integracion` exige el scope `integridad:verificar` y deja `integracion.integridad_consultada`
en todo desenlace (ok, sin scope, no encontrado, número inválido), con `cliente_integracion_id`.
"""

from __future__ import annotations

import re

from qtpillo_dominio.casos_uso.comun import auditar_sin_fallar
from qtpillo_dominio.casos_uso.verificacion import verificar_expediente
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import ClienteIntegracion
from qtpillo_dominio.modelos import RegistroAuditoria, VerificacionExpedienteV1
from qtpillo_dominio.puertos import Auditor, RepositorioServicio

PATRON_API_KEY = re.compile(r"^qtp_[0-9a-f]{64}$")
SCOPE_INTEGRIDAD = "integridad:verificar"
ACCION_INTEGRIDAD = "integracion.integridad_consultada"


def autenticar_cliente(api_key: str, *, servicio: RepositorioServicio) -> ClienteIntegracion:
    """Cliente de integración por api key; formato inválido o clave desconocida → `api_key_invalida`."""
    if not PATRON_API_KEY.fullmatch(api_key):
        raise ErrorDominio("api_key_invalida", "no_autenticado")
    cliente = servicio.autenticar_cliente(api_key)
    if cliente is None:
        raise ErrorDominio("api_key_invalida", "no_autenticado")
    return cliente


def verificar_integridad_integracion(
    cliente: ClienteIntegracion, numero: str, *, servicio: RepositorioServicio, auditor: Auditor
) -> VerificacionExpedienteV1:
    """Espejo REST de la tool `verificar_integridad`: scope `integridad:verificar` y auditoría en todo desenlace."""

    def auditar(resultado: str) -> None:
        auditar_sin_fallar(
            auditor,
            RegistroAuditoria(
                accion=ACCION_INTEGRIDAD, actor_tipo="integracion", resultado=resultado, cliente_integracion_id=cliente.id
            ),
        )

    if not cliente.tiene_scope(SCOPE_INTEGRIDAD):
        auditar("scope_insuficiente")
        raise ErrorDominio("scope_insuficiente", "prohibido")
    try:
        verificacion = verificar_expediente(numero, servicio=servicio)
    except ErrorDominio as exc:
        auditar(exc.code)
        raise
    auditar("ok")
    return verificacion


__all__ = ["ACCION_INTEGRIDAD", "PATRON_API_KEY", "SCOPE_INTEGRIDAD", "autenticar_cliente", "verificar_integridad_integracion"]
