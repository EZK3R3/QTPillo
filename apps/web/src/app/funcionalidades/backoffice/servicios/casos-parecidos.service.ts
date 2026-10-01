import { Injectable, inject } from '@angular/core';
import type { CasosParecidosV1 } from '@contratos/generated/ts/casos_parecidos.v1';

import { TRANSPORTE_CONTRATO } from '../../../compartido/clientes/rpc-contrato';

/** Respuesta fuera de `casos_parecidos.v1` o de otro origen (código estable `CP-CONTRATO`). */
export class ErrorContratoCasos extends Error {
  readonly code = 'CP-CONTRATO';

  constructor() {
    super('casos_parecidos: la respuesta no cumple su contrato');
    this.name = 'ErrorContratoCasos';
  }
}

/**
 * Casos parecidos del expediente (DA-85): `casos_parecidos(p_reporte_id, p_origen)` con la sesión del personal (la base
 * exige validación o administración). Solo lee; la respuesta se valida contra `casos_parecidos.v1` y su origen contra
 * el pedido antes de pintarse (fallo cerrado).
 */
@Injectable({ providedIn: 'root' })
export class CasosParecidosService {
  private readonly transporte = inject(TRANSPORTE_CONTRATO);

  get disponible(): boolean {
    return this.transporte.disponible;
  }

  async leer(reporteId: string, origen: 'real' | 'simulado'): Promise<CasosParecidosV1> {
    const respuesta = await this.transporte.llamar('casos_parecidos', { p_reporte_id: reporteId, p_origen: origen });
    const { validarContraEsquema } = await import('../../../compartido/contratos/validador-esquema');
    if (!(await validarContraEsquema('casos_parecidos.v1', respuesta)).valido) throw new ErrorContratoCasos();
    const casos = respuesta as CasosParecidosV1;
    if (casos.origen !== origen) throw new ErrorContratoCasos();
    return casos;
  }
}
