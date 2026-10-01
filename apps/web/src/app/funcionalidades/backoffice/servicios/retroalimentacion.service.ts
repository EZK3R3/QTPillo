import { Injectable, inject } from '@angular/core';
import type { Item, RetroalimentacionExpedienteV1 } from '@contratos/generated/ts/retroalimentacion_expediente.v1';
import type { RetroalimentacionSolicitudV1 } from '@contratos/generated/ts/retroalimentacion_solicitud.v1';

import { TRANSPORTE_CONTRATO } from '../../../compartido/clientes/rpc-contrato';
import type { NombreEsquema } from '../../../compartido/contratos/validador-esquema';
import { ErrorContratoRetro } from '../expediente/retroalimentacion.logica';

/**
 * Retroalimentación del expediente (DA-83) contra la base: `registrar_retroalimentacion(p_solicitud)` y
 * `retroalimentaciones_reporte(p_reporte_id)`, ambas solo para validación y administración con cuenta (la base es la
 * barrera). La solicitud se valida contra `retroalimentacion_solicitud.v1` antes de salir y cada respuesta contra
 * `retroalimentacion_expediente.v1` antes de pintarse (fallo cerrado: `RET-CONTRATO`). El validador de JSON Schema se
 * carga con `import()` la primera vez. Nunca escribe al abrir el expediente: solo `registrar` escribe, por una acción
 * explícita de la persona.
 */
@Injectable({ providedIn: 'root' })
export class RetroalimentacionService {
  private readonly transporte = inject(TRANSPORTE_CONTRATO);

  get disponible(): boolean {
    return this.transporte.disponible;
  }

  async listar(reporteId: string): Promise<RetroalimentacionExpedienteV1> {
    const respuesta = await this.transporte.llamar('retroalimentaciones_reporte', { p_reporte_id: reporteId });
    await this.exigir('retroalimentacion_expediente.v1', respuesta);
    const lista = respuesta as RetroalimentacionExpedienteV1;
    if (lista.reporte_id !== reporteId) throw new ErrorContratoRetro(['reporte_id distinto del pedido']);
    return lista;
  }

  async registrar(solicitud: RetroalimentacionSolicitudV1): Promise<Item> {
    await this.exigir('retroalimentacion_solicitud.v1', solicitud);
    const respuesta = await this.transporte.llamar('registrar_retroalimentacion', { p_solicitud: solicitud });
    // La respuesta es un ítem de `retroalimentacion_expediente.v1`: se valida dentro de una lista de un elemento.
    await this.exigir('retroalimentacion_expediente.v1', { version: 1, reporte_id: solicitud.reporte_id, generado_en: new Date().toISOString(), items: [respuesta] });
    const item = respuesta as Item;
    if (item.campo !== solicitud.campo || item.veredicto !== solicitud.veredicto || !item.es_propia) throw new ErrorContratoRetro(['el ítem no corresponde a la solicitud']);
    return item;
  }

  private async exigir(nombre: NombreEsquema, valor: unknown): Promise<void> {
    const { validarContraEsquema } = await import('../../../compartido/contratos/validador-esquema');
    const resultado = await validarContraEsquema(nombre, valor);
    if (!resultado.valido) throw new ErrorContratoRetro(resultado.errores.map((e) => `${e.ruta} ${e.mensaje}`));
  }
}
