import { InjectionToken, inject } from '@angular/core';
import { Constants, type Database, type Json } from '@contratos/generated/database.types';

import { SupabaseService, type ClienteSupabase } from './supabase.service';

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

type Funciones = Database['public']['Functions'];
type OrigenDato = Database['public']['Enums']['origen_dato'];
type Argumentos = Readonly<Record<string, unknown>>;

/**
 * Funciones del contrato que `database.types.ts` ya publica. Se deriva de los tipos: cuando la base publique otra del
 * contrato, `LLAMADAS` deja de compilar hasta cablearla; una que los tipos todavía no publican responde
 * `FuncionNoDisponible` sin salir a la red.
 */
export type FuncionPublicada = Extract<FuncionContrato, keyof Funciones>;

/** Un argumento que no tiene la forma de la firma publicada (código estable `RPC-ARGUMENTOS`); no sale a la red. */
export class ArgumentoInvalido extends Error {
  readonly code = 'RPC-ARGUMENTOS';

  constructor(
    readonly funcion: FuncionContrato,
    readonly argumento: string,
  ) {
    super(`${funcion}: el argumento ${argumento} no cumple la firma de la función`);
    this.name = 'ArgumentoInvalido';
  }
}

const ORIGENES: readonly string[] = Constants.public.Enums.origen_dato;
const esOrigen = (v: unknown): v is OrigenDato => typeof v === 'string' && ORIGENES.includes(v);

/** Valor serializable como `jsonb`: primitivos (números finitos), listas y objetos planos de valores `Json`. */
export function esJson(v: unknown): v is Json {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(esJson);
  if (typeof v !== 'object') return false;
  const prototipo: unknown = Object.getPrototypeOf(v);
  return (prototipo === Object.prototype || prototipo === null) && Object.values(v).every((x) => x === undefined || esJson(x));
}

/** Lee los argumentos de una llamada con la forma de su firma; cualquier otra forma es `ArgumentoInvalido`. */
function lector(funcion: FuncionContrato, a: Argumentos) {
  const leer = <T>(clave: string, valido: (v: unknown) => v is T): T => {
    const v = a[clave];
    if (!valido(v)) throw new ArgumentoInvalido(funcion, clave);
    return v;
  };
  return {
    texto: (clave: string) => leer(clave, (v): v is string => typeof v === 'string'),
    origen: (clave: string) => leer(clave, esOrigen),
    json: (clave: string) => leer(clave, esJson),
    /** Un opcional nulo o ausente no viaja: aplica el `default` de la función (como en los demás puertos). */
    presente: (clave: string) => a[clave] !== null && a[clave] !== undefined,
  };
}

type Lector = ReturnType<typeof lector>;
export type ClienteRpc = Pick<ClienteSupabase, 'rpc'>;
type Llamada = (cliente: ClienteRpc, l: Lector) => PromiseLike<{ readonly data: unknown; readonly error: ErrorBase | null }>;

/** Una llamada tipada por cada función publicada (`cliente.rpc` con la firma de `database.types.ts`). */
const LLAMADAS: Readonly<Record<FuncionPublicada, Llamada>> = {
  registrar_retroalimentacion: (c, l) => c.rpc('registrar_retroalimentacion', { p_solicitud: l.json('p_solicitud') }),
  retroalimentaciones_reporte: (c, l) => c.rpc('retroalimentaciones_reporte', { p_reporte_id: l.texto('p_reporte_id') }),
  metricas_retroalimentacion: (c, l) =>
    c.rpc('metricas_retroalimentacion', {
      p_origen: l.origen('p_origen'),
      p_desde: l.texto('p_desde'),
      p_hasta: l.texto('p_hasta'),
      ...(l.presente('p_ciudad_id') && { p_ciudad_id: l.texto('p_ciudad_id') }),
    }),
  metricas_concordancia_evaluador: (c, l) =>
    c.rpc('metricas_concordancia_evaluador', {
      p_origen: l.origen('p_origen'),
      p_desde: l.texto('p_desde'),
      p_hasta: l.texto('p_hasta'),
      ...(l.presente('p_ciudad_id') && { p_ciudad_id: l.texto('p_ciudad_id') }),
    }),
  casos_parecidos: (c, l) =>
    c.rpc('casos_parecidos', { p_reporte_id: l.texto('p_reporte_id'), ...(l.presente('p_origen') && { p_origen: l.origen('p_origen') }) }),
  preferencia_entrenamiento: (c, l) => c.rpc('preferencia_entrenamiento', { p_reporte_id: l.texto('p_reporte_id') }),
  excluir_reporte_entrenamiento: (c, l) => c.rpc('excluir_reporte_entrenamiento', { p_reporte_id: l.texto('p_reporte_id') }),
};

const esPublicada = (f: FuncionContrato): f is FuncionPublicada => f in LLAMADAS;

/**
 * Transporte por `SupabaseService.cliente.rpc` (con la sesión del navegador). Una función que los tipos todavía no
 * publican responde `FuncionNoDisponible`; un argumento con otra forma, `ArgumentoInvalido`; el error de PostgREST
 * (`code` SQLSTATE y `message` «<clave>: …») se propaga tal cual para que cada pantalla lo traduzca.
 */
export function transporteRpc(cliente: () => ClienteRpc): TransporteContrato {
  return {
    disponible: true,
    async llamar(funcion, argumentos) {
      if (!esPublicada(funcion)) throw new FuncionNoDisponible(funcion);
      const { data, error } = await LLAMADAS[funcion](cliente(), lector(funcion, argumentos));
      if (error) throw error;
      return data;
    },
  };
}

/**
 * Transporte de las funciones con contrato: `transporteRpc` cuando hay Supabase configurado; sin entorno, el
 * predeterminado no sale a la red y declara `disponible: false`. Las pruebas lo reemplazan con un doble.
 */
export const TRANSPORTE_CONTRATO = new InjectionToken<TransporteContrato>('TRANSPORTE_CONTRATO', {
  providedIn: 'root',
  factory: () => {
    const supabase = inject(SupabaseService);
    return supabase.configurado ? transporteRpc(() => supabase.cliente) : TRANSPORTE_NO_DISPONIBLE;
  },
});
