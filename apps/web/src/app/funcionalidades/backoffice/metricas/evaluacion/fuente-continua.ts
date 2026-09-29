import { InjectionToken, inject } from '@angular/core';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import type { ArgumentosOperacion, FuenteRpc } from '../fuentes-metricas';

/** Argumentos de `public.metricas_evaluacion_continua(p_origen, p_desde, p_hasta, p_ciudad_id)`: los de Operación. */
export type ArgumentosContinua = ArgumentosOperacion;

/**
 * Puerto de `metricas_evaluacion_continua` (subpestaña Producción): `SupabaseService.cliente.rpc(…)` con la sesión del
 * personal (la base exige validación o administración). Sin ciudad, `p_ciudad_id` no viaja y la función usa su valor
 * por defecto (todas las ciudades). Inyectable en las pruebas.
 */
export const FUENTE_METRICAS_EVALUACION_CONTINUA = new InjectionToken<FuenteRpc<ArgumentosContinua>>('FUENTE_METRICAS_EVALUACION_CONTINUA', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return (a) =>
      supabase.cliente.rpc('metricas_evaluacion_continua', {
        p_origen: a.p_origen,
        p_desde: a.p_desde,
        p_hasta: a.p_hasta,
        ...(a.p_ciudad_id === null ? {} : { p_ciudad_id: a.p_ciudad_id }),
      });
  },
});
