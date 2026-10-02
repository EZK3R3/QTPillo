"""Rechazos de credenciales de `/v1/integracion/*` con `qtpillo_adaptadores.rechazos.RegistroRechazos` (DA-83).

Orden en cada operación de integración, antes de que la api key llegue a la base:

1. `comprobar_bloqueo(request, accion)`: si la dirección (`seguridad.red.ip_de`) ya agotó sus rechazos en la ventana,
   429 `limite_llamadas` (código del catálogo cerrado de integración) con `Retry-After`, sin conexión ni fila.
2. Si la credencial falta, está mal formada o la base no la reconoce, o FastAPI rechaza la entrada sin cliente
   autenticado, `rechazar(request, servicio, registro)` cuenta el rechazo y escribe la fila solo cuando
   `RegistroRechazos` lo decide: la primera de cada (dirección, `code`) por ventana, con
   `detalle.rechazos_agregados = n` si antes se contaron n sin fila.

`VolcadoRechazos` escribe, una fila por clave, lo que ninguna fila nueva recogió (`RegistroRechazos.drenar`): lo llama
el hilo de poda cada minuto y el `lifespan` al apagar (`volcar(todo=True)`). Esas filas llevan la acción del último
rechazo de la clave, `actor_tipo = integracion`, el `code` como resultado y la dirección normalizada (una IPv6 como su
/64) o null para el acumulado de claves expulsadas del LRU. Una fila que no se puede escribir queda en el log del
proceso con la acción, el `code` y la cuenta, sin dirección.
"""

from __future__ import annotations

import ipaddress
import logging
from dataclasses import replace

from starlette.requests import Request

from qtpillo_adaptadores.rechazos import RegistroRechazos
from qtpillo_dominio.casos_uso.integracion import ACCION_INTEGRIDAD
from qtpillo_dominio.modelos import RegistroAuditoria
from qtpillo_dominio.puertos import RepositorioServicio

from qtpillo_api.adaptadores.auditoria import ServicioConContexto
from qtpillo_api.rutas.errores import DETALLES_FIJOS, ProblemaHttp
from qtpillo_api.seguridad.red import ip_de

CODE_BLOQUEO = "limite_llamadas"
CLAVE_AGREGADOS = "rechazos_agregados"
_log = logging.getLogger("qtpillo_api.rechazos")


def registro_de(request: Request) -> RegistroRechazos:
    return request.app.state.rechazos


def comprobar_bloqueo(request: Request, accion: str) -> None:
    """429 `limite_llamadas` + `Retry-After` si la dirección agotó sus rechazos; no toca la base."""
    espera = registro_de(request).bloqueo(ip_de(request), accion=accion)
    if espera is not None:
        raise ProblemaHttp(429, CODE_BLOQUEO, detail=DETALLES_FIJOS[CODE_BLOQUEO], cabeceras={"Retry-After": str(espera)})


def rechazar(request: Request, servicio: ServicioConContexto, registro: RegistroAuditoria) -> bool:
    """Cuenta el rechazo de `registro.resultado` para la dirección y lo audita solo si toca; True si escribió la fila."""
    decision = registro_de(request).registrar(ip_de(request), registro.resultado, accion=registro.accion)
    if not decision.auditar:
        return False
    if decision.agregados:
        registro = replace(registro, detalle={**registro.detalle, CLAVE_AGREGADOS: decision.agregados})
    servicio.auditar(registro)
    return True


def _ip_para_base(ip: str | None) -> str | None:
    """La dirección normalizada si cabe en `inet` (IPv4, IPv6 o red /64); si no, None."""
    if ip is None:
        return None
    try:
        ipaddress.ip_network(ip, strict=False)
    except ValueError:
        return None
    return ip


class VolcadoRechazos:
    """Escribe en `auditoria_log` las cuentas pendientes de `RegistroRechazos`; `podar()` lo hace apto para `iniciar_poda`."""

    def __init__(self, rechazos: RegistroRechazos, servicio: RepositorioServicio) -> None:
        self._rechazos = rechazos
        self._servicio = servicio

    def volcar(self, *, todo: bool = False) -> int:
        """Audita lo drenado y devuelve cuántas filas intentó escribir."""
        pendientes = self._rechazos.drenar(todo=todo)
        for pendiente in pendientes:
            registro = RegistroAuditoria(
                accion=pendiente.accion or ACCION_INTEGRIDAD,
                actor_tipo="integracion",
                resultado=pendiente.codigo,
                detalle={CLAVE_AGREGADOS: pendiente.cantidad},
            )
            ServicioConContexto(self._servicio, ip=_ip_para_base(pendiente.ip)).auditar(registro)
        if pendientes:
            _log.info("rechazos_volcados filas=%d rechazos=%d", len(pendientes), sum(p.cantidad for p in pendientes))
        return len(pendientes)

    def podar(self) -> None:
        self._rechazos.podar()
        self.volcar()


__all__ = ["CLAVE_AGREGADOS", "CODE_BLOQUEO", "VolcadoRechazos", "comprobar_bloqueo", "rechazar", "registro_de"]
