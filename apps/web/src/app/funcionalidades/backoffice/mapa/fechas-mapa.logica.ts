/**
 * Fechas del mapa de reportes: días calendario `AAAA-MM-DD` de America/Bogota (la base corta los días en esa zona sobre
 * `recibido_en`), sin horas. Funciones puras; el reloj llega como argumento cuando hace falta.
 */

/** `p_hasta - p_desde > 366` es error en la base: 366 días de diferencia todavía se aceptan. */
export const MAXIMO_DIAS_RANGO = 366;
/** Rango inicial de la pantalla: los últimos 30 días de America/Bogota, ambos extremos incluidos. */
export const DIAS_RANGO_POR_DEFECTO = 30;
export const ZONA_HORARIA = 'America/Bogota';

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86_400_000;

/** `AAAA-MM-DD` que además existe en el calendario (rechaza `2026-02-30`). */
export function esFechaIso(texto: unknown): texto is string {
  if (typeof texto !== 'string' || !FECHA_ISO.test(texto)) return false;
  const [anio, mes, dia] = texto.split('-').map(Number);
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === dia;
}

function aUtc(iso: string): number {
  const [anio, mes, dia] = iso.split('-').map(Number);
  return Date.UTC(anio, mes - 1, dia);
}

/** Días calendario entre dos fechas ISO válidas (negativo si `hasta` es anterior). */
export function diasEntre(desde: string, hasta: string): number {
  return Math.round((aUtc(hasta) - aUtc(desde)) / DIA_MS);
}

export function sumarDias(iso: string, dias: number): string {
  return new Date(aUtc(iso) + dias * DIA_MS).toISOString().slice(0, 10);
}

const partesBogota = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Fecha de hoy en America/Bogota como `AAAA-MM-DD`. */
export function hoyEnBogota(ahora: Date = new Date()): string {
  const partes = partesBogota.formatToParts(ahora);
  const leer = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? '';
  return `${leer('year')}-${leer('month')}-${leer('day')}`;
}

export interface RangoFechas {
  readonly desde: string;
  readonly hasta: string;
}

/** Los últimos 30 días de Bogotá hasta hoy, ambos incluidos. */
export function rangoPorDefecto(ahora: Date = new Date()): RangoFechas {
  const hasta = hoyEnBogota(ahora);
  return { desde: sumarDias(hasta, -(DIAS_RANGO_POR_DEFECTO - 1)), hasta };
}
