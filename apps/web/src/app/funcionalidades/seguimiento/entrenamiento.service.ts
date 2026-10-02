import { Injectable, inject } from '@angular/core';
import type { PreferenciaEntrenamientoV1 } from '@contratos/generated/ts/preferencia_entrenamiento.v1';

import { TRANSPORTE_CONTRATO, type FuncionContrato } from '../../compartido/clientes/rpc-contrato';

/** Respuesta fuera de `preferencia_entrenamiento.v1` o de otro reporte (código estable `ENT-CONTRATO`). */
export class ErrorContratoEntrenamiento extends Error {
  readonly code = 'ENT-CONTRATO';

  constructor() {
    super('preferencia_entrenamiento: la respuesta no cumple su contrato');
    this.name = 'ErrorContratoEntrenamiento';
  }
}

/**
 * Uso de las fotos de un reporte para entrenar (DA-94, RD-05) con la sesión de quien reportó, incluida la anónima:
 * `preferencia_entrenamiento(p_reporte_id)` lee y `excluir_reporte_entrenamiento(p_reporte_id)` excluye (irreversible e
 * idempotente; la base solo deja al autor). Ambas responden `preferencia_entrenamiento.v1`, que se valida antes de
 * pintarse. `excluir` solo corre por la acción confirmada de la persona.
 */
@Injectable({ providedIn: 'root' })
export class EntrenamientoService {
  private readonly transporte = inject(TRANSPORTE_CONTRATO);

  get disponible(): boolean {
    return this.transporte.disponible;
  }

  preferencia(reporteId: string): Promise<PreferenciaEntrenamientoV1> {
    return this.llamar('preferencia_entrenamiento', reporteId);
  }

  excluir(reporteId: string): Promise<PreferenciaEntrenamientoV1> {
    return this.llamar('excluir_reporte_entrenamiento', reporteId);
  }

  private async llamar(funcion: FuncionContrato, reporteId: string): Promise<PreferenciaEntrenamientoV1> {
    const respuesta = await this.transporte.llamar(funcion, { p_reporte_id: reporteId });
    const { validarContraEsquema } = await import('../../compartido/contratos/validador-esquema');
    if (!(await validarContraEsquema('preferencia_entrenamiento.v1', respuesta)).valido) throw new ErrorContratoEntrenamiento();
    const preferencia = respuesta as PreferenciaEntrenamientoV1;
    if (preferencia.reporte_id.toLowerCase() !== reporteId.toLowerCase()) throw new ErrorContratoEntrenamiento();
    return preferencia;
  }
}
