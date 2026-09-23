"""Tool `verificar_integridad` (scope `integridad:verificar`): cadena de custodia, sellos y firma del expediente.

Delega en `verificar_integridad_integracion` (`verificar_expediente()` en la base, sin datos personales); no añade
datos propios. `verificar_expediente()` registra además su propia fila `verify.publico`: una llamada deja esa fila y
la de integración `mcp.verificar_integridad`.
"""

# Sin `from __future__ import annotations`: FastMCP lee las anotaciones de estas funciones anidadas en tiempo de registro.

from fastmcp import FastMCP
from qtpillo_contratos import VerificacionExpedienteV1
from qtpillo_dominio.casos_uso.integracion import verificar_integridad_integracion
from qtpillo_dominio.errores import ErrorDominio

from qtpillo_mcp.errores import desde_error_dominio
from qtpillo_mcp.herramientas.comun import AVISO_DATO, LECTURA, Dependencias, NumeroExpediente, esquema_salida

DESCRIPCION_VERIFICAR = (
    "Verifica la integridad de un expediente (contrato verificacion_expediente.v1): recalcula la cadena de custodia "
    "hash-chain (íntegra o no, número de eventos, hash génesis y cabeza, detalle de eventos sin actores), las "
    "evidencias con su sha256, los sellos OpenTimestamps y la firma Ed25519. Scope: integridad:verificar. No contiene "
    "datos personales. " + AVISO_DATO + ' Ejemplo: {"numero_expediente": "QTP-2026-000123"}. Errores: '
    "api_key_invalida, scope_insuficiente, expediente_inexistente, contrato_invalido, limite_llamadas, error_interno."
)


def registrar(servidor: FastMCP, dependencias: Dependencias) -> None:
    @servidor.tool(
        name="verificar_integridad",
        title="Verificar integridad",
        description=DESCRIPCION_VERIFICAR,
        annotations=LECTURA,
        output_schema=esquema_salida("qtpillo_contratos.verificacion_expediente_v1.VerificacionExpedienteV1"),
        tags={"integridad:verificar"},
    )
    def verificar_integridad(numero_expediente: NumeroExpediente) -> VerificacionExpedienteV1:
        try:
            return verificar_integridad_integracion(
                dependencias.cliente(),
                numero_expediente,
                servicio=dependencias.adaptadores.servicio,
                auditor=dependencias.auditor(),
            )
        except ErrorDominio as exc:
            raise desde_error_dominio(exc) from exc


__all__ = ["DESCRIPCION_VERIFICAR", "registrar"]
