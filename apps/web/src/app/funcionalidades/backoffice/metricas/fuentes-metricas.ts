import { InjectionToken, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import type { OrigenDato } from './metricas.logica';

/** Respuesta cruda de una RPC de PostgREST (`{ data, error }`), antes de validar el contrato. */
export interface RespuestaRpc {
  readonly data: unknown;
  readonly error: unknown;
}

/** Argumentos de `public.metricas_operacion(p_origen, p_desde, p_hasta, p_ciudad_id)`. */
export interface ArgumentosOperacion {
  readonly p_origen: OrigenDato;
  /** Día de Bogotá `AAAA-MM-DD`. */
  readonly p_desde: string;
  readonly p_hasta: string;
  /** Código DANE de 5 dígitos; `null` = todas las ciudades. */
  readonly p_ciudad_id: string | null;
}

/** Argumentos de `public.metricas_uso(p_desde, p_hasta)`. */
export interface ArgumentosUso {
  readonly p_desde: string;
  readonly p_hasta: string;
}

export type FuenteRpc<A> = (argumentos: A) => PromiseLike<RespuestaRpc>;

/**
 * Puerto de `metricas_operacion` (pestaña Operación): `SupabaseService.cliente.rpc('metricas_operacion', …)` con la
 * sesión del personal (la base exige validación o administración). Sin ciudad, `p_ciudad_id` no viaja y la función usa
 * su valor por defecto (todas las ciudades). Inyectable en las pruebas.
 */
export const FUENTE_METRICAS_OPERACION = new InjectionToken<FuenteRpc<ArgumentosOperacion>>('FUENTE_METRICAS_OPERACION', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return (a) =>
      supabase.cliente.rpc('metricas_operacion', {
        p_origen: a.p_origen,
        p_desde: a.p_desde,
        p_hasta: a.p_hasta,
        ...(a.p_ciudad_id === null ? {} : { p_ciudad_id: a.p_ciudad_id }),
      });
  },
});

/** Puerto de `metricas_uso` (pestaña Uso de la app): `SupabaseService.cliente.rpc('metricas_uso', …)` con la sesión del personal. */
export const FUENTE_METRICAS_USO = new InjectionToken<FuenteRpc<ArgumentosUso>>('FUENTE_METRICAS_USO', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return (a) => supabase.cliente.rpc('metricas_uso', { p_desde: a.p_desde, p_hasta: a.p_hasta });
  },
});
