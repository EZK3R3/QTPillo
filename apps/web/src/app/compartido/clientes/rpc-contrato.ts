import { InjectionToken } from '@angular/core';

/**
 * Funciones de la base que responden un `jsonb` con su propio JSON Schema (retroalimentación, métricas de
 * retroalimentación y de concordancia, casos parecidos, preferencia y exclusión de entrenamiento). Quien llama siempre
 * valida la respuesta contra su contrato antes de pintarla: el transporte solo lleva argumentos y devuelve `unknown`.
 */
export type FuncionContrato =
  | 'registrar_retroalimentacion'
  | 'retroalimentaciones_reporte'
  | 'metricas_retroalimentacion'
  | 'casos_parecidos'
  | 'metricas_concordancia_evaluador'
  | 'preferencia_entrenamiento'
  | 'excluir_reporte_entrenamiento';

/** Error con la forma de PostgREST (`code` SQLSTATE y `message` «<clave>: …»). */
export interface ErrorBase {
  readonly code?: string;
  readonly message?: string;
}

export interface TransporteContrato {
  /** `false` mientras este entorno no expone las funciones: la pantalla oculta la acción y lo dice. */
  readonly disponible: boolean;
  llamar(funcion: FuncionContrato, argumentos: Readonly<Record<string, unknown>>): Promise<unknown>;
}

/** La función existe en el contrato, pero este entorno todavía no la expone (código estable `RPC-NO-DISPONIBLE`). */
export class FuncionNoDisponible extends Error {
  readonly code = 'RPC-NO-DISPONIBLE';

  constructor(readonly funcion: FuncionContrato) {
    super(`${funcion}: no disponible en este entorno`);
    this.name = 'FuncionNoDisponible';
  }
}

export const TRANSPORTE_NO_DISPONIBLE: TransporteContrato = {
  disponible: false,
  llamar: (funcion) => Promise.reject(new FuncionNoDisponible(funcion)),
};

/**
 * Transporte de las funciones con contrato. En este entorno las funciones aún no figuran en `database.types.ts`, así
 * que el predeterminado no llama a la red y declara `disponible: false`; el adaptador por `SupabaseService.cliente.rpc`
 * entra aquí cuando los tipos de la base las publiquen. Las pruebas lo reemplazan con un doble.
 */
export const TRANSPORTE_CONTRATO = new InjectionToken<TransporteContrato>('TRANSPORTE_CONTRATO', {
  providedIn: 'root',
  factory: () => TRANSPORTE_NO_DISPONIBLE,
});
