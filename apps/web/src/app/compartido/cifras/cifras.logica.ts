import type { Cifra, EstadisticasPublicasV1 } from '@contratos/generated/ts/estadisticas_publicas.v1';

import { formatearNumero } from '../ui/formato-es-co';

/**
 * Lógica pura común de las cifras públicas del piloto (`estadisticas_publicas.v1`, la instantánea horaria): la usan
 * «QTPillo en cifras» (`/transparencia`), el resumen «El piloto en cifras» de la bandeja del backoffice y su servicio.
 * Una cifra con menos de k reportes, o la que dejaría deducir otra oculta (supresión complementaria), llega con
 * `n: null, suprimido: true` y se muestra como «oculta por privacidad», nunca como cero ni como «menos de k» (una oculta
 * por complemento puede tener muchos reportes). Las publicadas están redondeadas al múltiplo de 5 más cercano: son
 * aproximadas y las partes pueden no sumar su total. Solo conteos: sin porcentajes, sin geografía y sin vocabulario del
 * motor de análisis. Lo propio de la página pública (tarjetas, barras, meses y datos abiertos) vive en
 * `funcionalidades/transparencia/cifras-publicas.logica.ts`. Sin Angular ni red.
 */

export type EstadisticasPublicas = EstadisticasPublicasV1;

/** Cómo leer las cifras publicadas (notas del resumen y de la página). */
export const NOTA_REDONDEO = 'Cifras aproximadas, redondeadas a múltiplos de 5.';

/** Texto de una cifra oculta: puede tener menos de k reportes o dejar deducir otra oculta; nunca se dice cuál. */
export const TEXTO_OCULTA = 'oculta por privacidad';

// ── Cifras ───────────────────────────────────────────────────────────────────────────────────

export function esSuprimida(cifra: Cifra): boolean {
  return cifra.suprimido || cifra.n === null;
}

/** «150» o, suprimida, «oculta por privacidad». */
export function textoCifra(cifra: Cifra): string {
  return esSuprimida(cifra) || cifra.n === null ? TEXTO_OCULTA : formatearNumero(cifra.n, 0);
}

/** Primera letra en mayúscula, para una cifra que va sola (tarjeta o resumen). */
export function valorSolo(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** «X de Y» con dos cifras publicadas; `null` si alguna está suprimida (no se deja deducir la otra). */
export function textoDeTotal(parte: Cifra, total: Cifra): string | null {
  if (esSuprimida(parte) || esSuprimida(total) || parte.n === null || total.n === null) return null;
  return `${formatearNumero(parte.n, 0)} de ${formatearNumero(total.n, 0)}`;
}

/**
 * `sin_datos`: la base todavía no calculó ninguna instantánea. `suprimida`: aún no hay reportes suficientes para publicar
 * sin arriesgar la privacidad (el total de recibidos está suprimido). `lista`: hay cifras publicadas.
 */
export type EstadoCifras = 'sin_datos' | 'suprimida' | 'lista';

export function estadoCifras(d: EstadisticasPublicas | null): EstadoCifras {
  if (!d) return 'sin_datos';
  return esSuprimida(d.totales.recibidos) ? 'suprimida' : 'lista';
}

/**
 * «150 de 150» expedientes íntegros (las dos cifras redondeadas: el redondeo puede ocultar una diferencia pequeña);
 * `null` si alguna de las dos cifras está suprimida.
 */
export function textoIntegridad(d: EstadisticasPublicas): string | null {
  return textoDeTotal(d.integridad.integros, d.integridad.expedientes);
}

const momento = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'long', timeStyle: 'short' });

/** Fecha y hora de Bogotá del cálculo («27 de septiembre de 2026 a las 9:07 a. m.»); sin fecha válida, «—». */
export function formatearMomento(iso: string | null | undefined): string {
  const fecha = iso ? new Date(iso) : null;
  return fecha && !Number.isNaN(fecha.getTime()) ? momento.format(fecha) : '—';
}

// ── Resumen ──────────────────────────────────────────────────────────────────────────────────

export interface CifraResumen {
  readonly testid: string;
  readonly titulo: string;
  readonly valor: string;
  /** La cifra no se publica: el valor es «Oculta por privacidad». */
  readonly oculta: boolean;
}

/**
 * Tres conteos aproximados para el resumen «El piloto en cifras»: recibidos, decididos por una persona y expedientes
 * íntegros «X de Y». Sin porcentajes ni vocabulario del motor; una cifra que no se publica dice «Oculta por privacidad».
 */
export function cifrasResumen(d: EstadisticasPublicas): CifraResumen[] {
  const integridad = textoIntegridad(d);
  return [
    { testid: 'resumen-cifra-recibidos', titulo: 'reportes recibidos', valor: valorSolo(textoCifra(d.totales.recibidos)), oculta: esSuprimida(d.totales.recibidos) },
    {
      testid: 'resumen-cifra-decididos',
      titulo: 'decididos por una persona',
      valor: valorSolo(textoCifra(d.totales.decididos_por_persona)),
      oculta: esSuprimida(d.totales.decididos_por_persona),
    },
    { testid: 'resumen-cifra-integros', titulo: 'expedientes íntegros', valor: integridad ?? valorSolo(TEXTO_OCULTA), oculta: integridad === null },
  ];
}

// ── Errores ──────────────────────────────────────────────────────────────────────────────────

export interface ErrorTransparencia {
  readonly codigo: string;
  readonly mensaje: string;
}

/** Errores de la lectura de cifras → códigos `TRA-*` con mensaje humano, nunca el texto de la base. */
export function traducirErrorTransparencia(error: unknown): ErrorTransparencia {
  const e = (error ?? {}) as { message?: unknown; code?: unknown };
  const texto = typeof e.message === 'string' ? e.message : '';
  const codigo = typeof e.code === 'string' ? e.code : '';
  if (codigo === 'PGRST202' || /rpc_no_disponible|could not find the function/i.test(texto)) {
    return { codigo: 'TRA-NO-DISPONIBLE', mensaje: 'Las cifras públicas todavía no están disponibles en este entorno.' };
  }
  if (/failed to fetch|networkerror|network request failed|load failed/i.test(texto)) {
    return { codigo: 'TRA-RED', mensaje: 'No pudimos conectar para traer las cifras. Revisa tu conexión e inténtalo de nuevo.' };
  }
  return { codigo: 'TRA-DESC', mensaje: 'No pudimos cargar las cifras en este momento. Inténtalo de nuevo más tarde.' };
}
