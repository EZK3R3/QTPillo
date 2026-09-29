import { Injectable, InjectionToken, inject } from '@angular/core';
import type { EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { SupabaseService } from '../clientes/supabase.service';
import { validarContraEsquema } from '../contratos/validador-esquema';
import { traducirErrorTransparencia, type ErrorTransparencia } from './cifras.logica';

/** Respuesta cruda de `estadisticas_publicas()` (`{ data, error }` de PostgREST), antes de validar el contrato. */
export interface RespuestaEstadisticas {
  readonly data: unknown;
  readonly error: unknown;
}

export type FuenteEstadisticas = () => PromiseLike<RespuestaEstadisticas>;

/**
 * Puerto de `public.estadisticas_publicas()` (ejecutable por `anon` y `authenticated`):
 * `SupabaseService.cliente.rpc('estadisticas_publicas')`. Sin proyecto Supabase configurado no hay a quién preguntar y
 * responde que las cifras no están disponibles (`TRA-NO-DISPONIBLE`), nunca datos de relleno.
 */
export const FUENTE_ESTADISTICAS_PUBLICAS = new InjectionToken<FuenteEstadisticas>('FUENTE_ESTADISTICAS_PUBLICAS', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    if (!supabase.configurado) return async () => ({ data: null, error: { message: 'rpc_no_disponible: entorno sin proyecto configurado' } });
    return () => supabase.cliente.rpc('estadisticas_publicas');
  },
});

/** Error ya traducido para la persona (código `TRA-*` y mensaje humano). */
export class ErrorCifras extends Error implements ErrorTransparencia {
  constructor(
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorCifras';
  }

  get mensaje(): string {
    return this.message;
  }
}

/** La instantánea se recalcula cada hora: una lectura sirve durante 10 minutos (el sondeo de la bandeja no la repite). */
export const VIGENCIA_LECTURA_MS = 10 * 60_000;

/**
 * Cifras públicas del piloto (`estadisticas_publicas.v1`) para `/transparencia` (sin sesión), el resumen de la bandeja del
 * backoffice y la herramienta de cifras del asistente. La respuesta se valida contra el contrato antes de pintarla
 * (`TRA-CONTRATO`); `null` significa que la base todavía no calculó ninguna instantánea. Una lectura correcta se
 * reutiliza 10 minutos; una fallida no se guarda.
 */
@Injectable({ providedIn: 'root' })
export class EstadisticasPublicasService {
  private readonly fuente = inject(FUENTE_ESTADISTICAS_PUBLICAS);
  private memoria: { readonly promesa: Promise<EstadisticasPublicasV1 | null>; readonly hasta: number } | null = null;

  cargar(ahora = Date.now()): Promise<EstadisticasPublicasV1 | null> {
    if (this.memoria && this.memoria.hasta > ahora) return this.memoria.promesa;
    const promesa = this.leer();
    this.memoria = { promesa, hasta: ahora + VIGENCIA_LECTURA_MS };
    promesa.catch(() => {
      if (this.memoria?.promesa === promesa) this.memoria = null;
    });
    return promesa;
  }

  private async leer(): Promise<EstadisticasPublicasV1 | null> {
    let respuesta: RespuestaEstadisticas;
    try {
      respuesta = await this.fuente();
    } catch (e) {
      throw aError(e);
    }
    if (respuesta.error) throw aError(respuesta.error);
    if (respuesta.data === null || respuesta.data === undefined) return null;
    const contrato = await validarContraEsquema('estadisticas_publicas.v1', respuesta.data);
    if (!contrato.valido) throw new ErrorCifras('TRA-CONTRATO', 'Las cifras recibidas no tienen la forma publicada y no se muestran.');
    return respuesta.data as EstadisticasPublicasV1;
  }
}

function aError(error: unknown): ErrorCifras {
  const t = traducirErrorTransparencia(error);
  return new ErrorCifras(t.codigo, t.mensaje);
}
