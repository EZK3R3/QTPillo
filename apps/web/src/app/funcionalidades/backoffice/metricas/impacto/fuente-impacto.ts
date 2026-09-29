import { InjectionToken, inject } from '@angular/core';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import type { FuenteRpc } from '../fuentes-metricas';
import type { OrigenDato } from '../metricas.logica';

/** Argumentos de `public.metricas_impacto(p_origen, p_desde, p_hasta, p_ciudad_id default null)`. */
export interface ArgumentosImpacto {
  readonly p_origen: OrigenDato;
  /** Día de Bogotá `AAAA-MM-DD`. */
  readonly p_desde: string;
  readonly p_hasta: string;
  /** Código DANE de 5 dígitos; `null` = todas las ciudades. */
  readonly p_ciudad_id: string | null;
}

/**
 * Puerto de `metricas_impacto` (vista «Infracciones y ciudadanía»): `SupabaseService.cliente.rpc('metricas_impacto', …)`
 * con la sesión del personal (la base exige validación o administración). Sin ciudad, `p_ciudad_id` no viaja y la función
 * usa su valor por defecto (todas las ciudades). Vive aparte de `fuentes-metricas.ts` para que la evaluación continua y
 * esta vista no editen el mismo archivo. Inyectable en las pruebas.
 */
export const FUENTE_METRICAS_IMPACTO = new InjectionToken<FuenteRpc<ArgumentosImpacto>>('FUENTE_METRICAS_IMPACTO', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return (a) =>
      supabase.cliente.rpc('metricas_impacto', {
        p_origen: a.p_origen,
        p_desde: a.p_desde,
        p_hasta: a.p_hasta,
        ...(a.p_ciudad_id === null ? {} : { p_ciudad_id: a.p_ciudad_id }),
      });
  },
});
