import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { ErrorDecisionRegistrada, traducirErrorDecision, type DecisionInsert } from '../decision.logica';
import type { PuertoDecision, ResultadoDecision } from './puerto-decision';

/**
 * Camino `insert` (DA-22): un único INSERT directo en `decisiones` con el JWT del validador. Las decisiones exigen
 * la API de custodia: con la migración 50 ninguna sesión tiene privilegio INSERT sobre `decisiones`, la base
 * responde 42501 «permission denied for table decisiones» y `traducirErrorDecision` lo convierte en
 * `DEC-SOLO-API`. Es el adaptador al que cae un entorno sin `PUBLIC_API_URL`; solo una base sin esa migración
 * acepta la fila, que queda **sin firma** ni sello (la web lo dice con `aviso-sin-firma`). Nunca hace UPDATE de
 * `reportes.estado`: el trigger `decisiones_aplicar` mueve el estado.
 */
@Injectable({ providedIn: 'root' })
export class DecisionInsertAdapter implements PuertoDecision {
  readonly via = 'insert' as const;

  private readonly supabase = inject(SupabaseService);

  async registrar(fila: DecisionInsert): Promise<ResultadoDecision> {
    let error: unknown = null;
    try {
      ({ error } = await this.supabase.cliente.from('decisiones').insert(fila));
    } catch (e) {
      error = e;
    }
    if (error) {
      const t = traducirErrorDecision(error);
      throw new ErrorDecisionRegistrada(t.codigo, t.mensaje);
    }
    return { via: 'insert', firma: 'sin_firma', sello: 'sin_sello', registrada: null };
  }
}
