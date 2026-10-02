/**
 * Formatos es-CO de los componentes de dominio: coma decimal y hora de Bogotá.
 * La hora que se muestra es SIEMPRE la del servidor (`ocurrido_en`, `recibido_en`); el cliente solo la presenta.
 */
const ZONA = 'America/Bogota';

const numeros = new Map<number, Intl.NumberFormat>();

/** Número con `decimales` fijos y coma decimal (52,40). Null o no finito → «—». */
export function formatearNumero(valor: number | null | undefined, decimales = 2): string {
  if (valor === null || valor === undefined || !Number.isFinite(valor)) return '—';
  let formato = numeros.get(decimales);
  if (!formato) {
    formato = new Intl.NumberFormat('es-CO', { minimumFractionDigits: decimales, maximumFractionDigits: decimales });
    numeros.set(decimales, formato);
  }
  return formato.format(valor);
}

const fechaHora = new Intl.DateTimeFormat('es-CO', {
  timeZone: ZONA,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const fechaCorta = new Intl.DateTimeFormat('es-CO', {
  timeZone: ZONA,
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** Fecha y hora con segundos en America/Bogota. ISO inválido o nulo → «—». */
export function formatearFechaHora(iso: string | null | undefined): string {
  const fecha = iso ? new Date(iso) : null;
  return fecha && !Number.isNaN(fecha.getTime()) ? fechaHora.format(fecha) : '—';
}

/** Fecha y hora compactas (tabla densa) en America/Bogota. */
export function formatearFechaCorta(iso: string | null | undefined): string {
  const fecha = iso ? new Date(iso) : null;
  return fecha && !Number.isNaN(fecha.getTime()) ? fechaCorta.format(fecha) : '—';
}

/** Posición temporal de un fotograma en el clip: `mm:ss.mmm` (p. ej. `00:03.000`). Null/negativo → «—». */
export function formatearMilisegundos(valor: number | null | undefined): string {
  if (valor === null || valor === undefined || !Number.isFinite(valor) || valor < 0) return '—';
  const total = Math.round(valor);
  const minutos = Math.floor(total / 60000);
  const segundos = Math.floor((total % 60000) / 1000);
  const milis = total % 1000;
  const dos = (n: number, ancho = 2): string => String(n).padStart(ancho, '0');
  return `${dos(minutos)}:${dos(segundos)}.${dos(milis, 3)}`;
}
