const FECHA_HORA = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' });
const HORA = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Bogota' });

/** Fecha y hora en es-CO, zona America/Bogota. `null` si no hay valor o no es una fecha. */
export function formatearFechaHora(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? null : FECHA_HORA.format(fecha);
}

export function formatearHora(fecha: Date = new Date()): string {
  return HORA.format(fecha);
}
