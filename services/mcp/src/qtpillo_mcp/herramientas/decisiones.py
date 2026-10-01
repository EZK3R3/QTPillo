"""Tools de decisión: `aprobar` y `rechazar` (scope `expedientes:decidir` + JWT de un validador humano; DA-42, DA-51).

Un agente no decide: la api key identifica al sistema integrador y `validador_jwt` a la persona de QTPillo (rol
validador o administrador) en cuyo nombre se decide. El JWT se verifica con el JWKS del proyecto (ES256, `aud`, `iss`,
`exp`) y solo sirve para fijar los claims de la transacción; nunca se registra, se audita ni se devuelve. JWT vacío,
inválido o de otra persona sin rol → `validador_invalido`. Repetir la misma decisión devuelve `repetida = true` sin
fila nueva, evento ni firma.
"""

# Sin `from __future__ import annotations`: FastMCP lee las anotaciones de estas funciones anidadas en tiempo de registro.

from typing import Annotated

from fastmcp import FastMCP
from pydantic import Field, ValidationError
from qtpillo_contratos import DecisionIntegracionV1, DecisionSolicitudV1
from qtpillo_dominio.casos_uso.integracion import PATRON_VALIDADOR_REF, decidir_integracion, exigir_confirmacion
from qtpillo_dominio.errores import ErrorDominio
from qtpillo_dominio.identidad import Usuario

from qtpillo_mcp.errores import desde_error_dominio, error_tool
from qtpillo_mcp.herramientas.comun import AVISO_DATO, DECISION, Dependencias, NumeroExpediente, esquema_salida

CategoriaMotivo = DecisionSolicitudV1.model_fields["categoria_motivo"].annotation.__args__[0]  # type: ignore[union-attr]
PATRON_CODIGO = r"^[A-H][.][0-9]{2}$"
LONGITUD_MAXIMA_JWT = 4096

Motivo = Annotated[
    str,
    Field(min_length=10, max_length=2000, description="Motivo de la persona validadora (10..2000 caracteres); se audita solo su sha256."),
]
ValidadorJwt = Annotated[
    str,
    Field(
        max_length=LONGITUD_MAXIMA_JWT,
        description="access_token (JWT) de Supabase Auth del validador humano de QTPillo en cuyo nombre se decide.",
    ),
]
ValidadorRef = Annotated[
    str | None,
    Field(
        pattern=PATRON_VALIDADOR_REF.pattern,
        max_length=80,
        description="Referencia del operador en el sistema integrador; solo viaja a la auditoría.",
    ),
]

_COMUN = (
    "Scope: expedientes:decidir. Un agente no decide: exige validador_jwt, el JWT de un validador humano de QTPillo "
    "(rol validador o administrador); sin él o inválido → validador_invalido. validador_ref es solo una etiqueta de "
    "auditoría, nunca identidad. Idempotente: la misma persona repitiendo la misma decisión recibe repetida=true. "
    "Devuelve decision_integracion.v1 (decisión, estado del reporte y evento de custodia; sin motivo ni validador). "
    + AVISO_DATO
)
DESCRIPCION_APROBAR = (
    "Aprueba un expediente en nombre de un validador humano identificado, confirmando el código de la Res. 3027/2010. "
    + _COMUN
    + ' Ejemplo: {"numero_expediente": "QTP-2026-000123", "motivo": "Placa y señal visibles en la evidencia", '
    '"codigo_confirmado": "C.02", "validador_jwt": "<access_token>"}. Errores: api_key_invalida, scope_insuficiente, '
    "validador_invalido, decision_autoevaluacion, expediente_inexistente, decision_estado_invalido, contrato_invalido, "
    "limite_llamadas, error_interno."
)
DESCRIPCION_RECHAZAR = (
    "Rechaza un expediente en nombre de un validador humano identificado, con la categoría del motivo. "
    + _COMUN
    + ' Ejemplo: {"numero_expediente": "QTP-2026-000123", "motivo": "La evidencia no muestra la infracción", '
    '"categoria_motivo": "evidencia_insuficiente", "validador_jwt": "<access_token>"}. Errores: api_key_invalida, '
    "scope_insuficiente, validador_invalido, decision_autoevaluacion, expediente_inexistente, "
    "decision_estado_invalido, contrato_invalido, limite_llamadas, error_interno."
)
ESQUEMA_DECISION = "qtpillo_contratos.decision_integracion_v1.DecisionIntegracionV1"

_COMUN_OPENCODE = (
    "Scope: expedientes:decidir. Un agente no decide: la persona identificada por la conexión OAuth de QTPillo "
    "decide en su nombre; NO se pasa `validador_jwt`. Antes de registrar nada se exige una confirmación humana "
    "por operación: si devuelve `confirmacion_requerida`, la persona abre /confirmar-decision, confirma el "
    "expediente y la acción mostrados, y el agente reintenta LA MISMA llamada dentro de la vigencia de la "
    "confirmación (que se consume con la decisión). Cancelar devuelve `confirmacion_rechazada`. Idempotente: la "
    "misma persona repitiendo la misma decisión recibe repetida=true. "
    "Devuelve decision_integracion.v1 (decisión, estado del reporte y evento de custodia; sin motivo ni validador). "
    + AVISO_DATO
)
DESCRIPCION_APROBAR_OPENCODE = (
    "Aprueba un expediente en nombre de la persona identificada por OAuth, confirmando el código de la Res. 3027/2010. "
    + _COMUN_OPENCODE
    + ' Ejemplo: {"numero_expediente": "QTP-2026-000123", "motivo": "Placa y señal visibles en la evidencia", '
    '"codigo_confirmado": "C.02"}. Errores: api_key_invalida, scope_insuficiente, validador_invalido, '
    "confirmacion_requerida, confirmacion_rechazada, decision_autoevaluacion, expediente_inexistente, "
    "decision_estado_invalido, contrato_invalido, limite_llamadas, error_interno."
)
DESCRIPCION_RECHAZAR_OPENCODE = (
    "Rechaza un expediente en nombre de la persona identificada por OAuth, con la categoría del motivo. "
    + _COMUN_OPENCODE
    + ' Ejemplo: {"numero_expediente": "QTP-2026-000123", "motivo": "La evidencia no muestra la infracción", '
    '"categoria_motivo": "evidencia_insuficiente"}. Errores: api_key_invalida, scope_insuficiente, '
    "validador_invalido, confirmacion_requerida, confirmacion_rechazada, decision_autoevaluacion, "
    "expediente_inexistente, decision_estado_invalido, contrato_invalido, limite_llamadas, error_interno."
)


def registrar(servidor: FastMCP, dependencias: Dependencias) -> None:
    if dependencias.perfil == "opencode":
        _registrar_opencode(servidor, dependencias)
    else:
        _registrar_legacy(servidor, dependencias)


def _registrar_legacy(servidor: FastMCP, dependencias: Dependencias) -> None:
    adaptadores = dependencias.adaptadores

    def validador(token: str) -> Usuario | None:
        """`Usuario` verificado o `None` (el dominio audita `validador_invalido`); el token no sale de aquí. Si el JWKS no
        responde (`autenticacion_no_disponible`) no es un validador inválido: se propaga como `error_interno`."""
        if not token or len(token) > LONGITUD_MAXIMA_JWT:
            return None
        try:
            return adaptadores.verificador_jwt.verificar(token)
        except ErrorDominio as exc:
            if exc.tipo == "dependencia":
                raise
            return None

    def decidir(numero: str, cuerpo: dict[str, object], token: str, validador_ref: str | None) -> DecisionIntegracionV1:
        try:
            solicitud = DecisionSolicitudV1.model_validate({k: v for k, v in cuerpo.items() if v is not None})
        except (ValidationError, ValueError) as exc:
            raise error_tool("contrato_invalido") from exc
        try:
            return decidir_integracion(
                dependencias.cliente(),
                validador(token),
                numero,
                solicitud,
                validador_ref,
                servicio=adaptadores.servicio,
                firmador=adaptadores.firmador,
                calendario=adaptadores.calendario,
                reloj=adaptadores.reloj,
                auditor=dependencias.auditor(),
                huella=adaptadores.huella,
            )
        except ErrorDominio as exc:
            raise desde_error_dominio(exc) from exc

    @servidor.tool(
        name="aprobar",
        title="Aprobar expediente (validador humano)",
        description=DESCRIPCION_APROBAR,
        annotations=DECISION,
        output_schema=esquema_salida(ESQUEMA_DECISION),
        tags={"expedientes:decidir"},
    )
    def aprobar(
        numero_expediente: NumeroExpediente,
        motivo: Motivo,
        codigo_confirmado: Annotated[
            str, Field(pattern=PATRON_CODIGO, max_length=4, description="Código confirmado de la Res. 3027/2010, p. ej. C.02.")
        ],
        validador_jwt: ValidadorJwt,
        literal_confirmado: Annotated[
            str | None, Field(pattern=r"^[a-z]$", max_length=1, description="Literal del código, si aplica (p. ej. e).")
        ] = None,
        validador_ref: ValidadorRef = None,
    ) -> DecisionIntegracionV1:
        cuerpo = {
            "accion": "aprobar",
            "motivo": motivo,
            "codigo_confirmado": codigo_confirmado,
            "literal_confirmado": literal_confirmado,
        }
        return decidir(numero_expediente, cuerpo, validador_jwt, validador_ref)

    @servidor.tool(
        name="rechazar",
        title="Rechazar expediente (validador humano)",
        description=DESCRIPCION_RECHAZAR,
        annotations=DECISION,
        output_schema=esquema_salida(ESQUEMA_DECISION),
        tags={"expedientes:decidir"},
    )
    def rechazar(
        numero_expediente: NumeroExpediente,
        motivo: Motivo,
        categoria_motivo: Annotated[CategoriaMotivo, Field(description="Categoría del motivo del rechazo.")],  # type: ignore[valid-type]
        validador_jwt: ValidadorJwt,
        validador_ref: ValidadorRef = None,
    ) -> DecisionIntegracionV1:
        cuerpo = {"accion": "rechazar", "motivo": motivo, "categoria_motivo": categoria_motivo}
        return decidir(numero_expediente, cuerpo, validador_jwt, validador_ref)


def _registrar_opencode(servidor: FastMCP, dependencias: Dependencias) -> None:
    adaptadores = dependencias.adaptadores

    def decidir(numero: str, cuerpo: dict[str, object], validador_ref: str | None) -> DecisionIntegracionV1:
        try:
            solicitud = DecisionSolicitudV1.model_validate({k: v for k, v in cuerpo.items() if v is not None})
        except (ValidationError, ValueError) as exc:
            raise error_tool("contrato_invalido") from exc
        usuario = dependencias.usuario()
        cliente = dependencias.cliente()
        try:
            confirmacion = exigir_confirmacion(
                usuario,
                cliente,
                numero,
                solicitud,
                servicio=adaptadores.servicio,
                huella=adaptadores.huella,
                reloj=adaptadores.reloj,
                vigencia=dependencias.confirmacion_vigencia,
            )
            return decidir_integracion(
                cliente,
                usuario,
                numero,
                solicitud,
                validador_ref,
                servicio=adaptadores.servicio,
                firmador=adaptadores.firmador,
                calendario=adaptadores.calendario,
                reloj=adaptadores.reloj,
                auditor=dependencias.auditor(),
                huella=adaptadores.huella,
                confirmacion=confirmacion,
            )
        except ErrorDominio as exc:
            raise desde_error_dominio(exc) from exc

    @servidor.tool(
        name="aprobar",
        title="Aprobar expediente (persona conectada por OAuth)",
        description=DESCRIPCION_APROBAR_OPENCODE,
        annotations=DECISION,
        output_schema=esquema_salida(ESQUEMA_DECISION),
        tags={"expedientes:decidir"},
    )
    def aprobar(
        numero_expediente: NumeroExpediente,
        motivo: Motivo,
        codigo_confirmado: Annotated[
            str, Field(pattern=PATRON_CODIGO, max_length=4, description="Código confirmado de la Res. 3027/2010, p. ej. C.02.")
        ],
        literal_confirmado: Annotated[
            str | None, Field(pattern=r"^[a-z]$", max_length=1, description="Literal del código, si aplica (p. ej. e).")
        ] = None,
        validador_ref: ValidadorRef = None,
    ) -> DecisionIntegracionV1:
        cuerpo = {
            "accion": "aprobar",
            "motivo": motivo,
            "codigo_confirmado": codigo_confirmado,
            "literal_confirmado": literal_confirmado,
        }
        return decidir(numero_expediente, cuerpo, validador_ref)

    @servidor.tool(
        name="rechazar",
        title="Rechazar expediente (persona conectada por OAuth)",
        description=DESCRIPCION_RECHAZAR_OPENCODE,
        annotations=DECISION,
        output_schema=esquema_salida(ESQUEMA_DECISION),
        tags={"expedientes:decidir"},
    )
    def rechazar(
        numero_expediente: NumeroExpediente,
        motivo: Motivo,
        categoria_motivo: Annotated[CategoriaMotivo, Field(description="Categoría del motivo del rechazo.")],  # type: ignore[valid-type]
        validador_ref: ValidadorRef = None,
    ) -> DecisionIntegracionV1:
        cuerpo = {"accion": "rechazar", "motivo": motivo, "categoria_motivo": categoria_motivo}
        return decidir(numero_expediente, cuerpo, validador_ref)


__all__ = [
    "DESCRIPCION_APROBAR",
    "DESCRIPCION_APROBAR_OPENCODE",
    "DESCRIPCION_RECHAZAR",
    "DESCRIPCION_RECHAZAR_OPENCODE",
    "registrar",
]
