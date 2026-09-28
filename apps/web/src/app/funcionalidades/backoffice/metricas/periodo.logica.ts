import { formatearNumero } from '../../../compartido/ui/formato-es-co';

/**
 * Periodo de consulta de las pestañas Operación y Uso de la app: días civiles de Bogotá (`AAAA-MM-DD`, como los
 * `desde`/`hasta` de `metricas_operacion.v1` y `metricas_uso.v1`), rango de 1 a 366 días con ambos extremos incluidos,
 * y formatos de día y de duración en es-CO. Funciones puras: el reloj llega como argumento.
 */

export const ZONA_BOGOTA = 'America/Bogota';
/** La base rechaza rangos más largos (`rango_fechas_invalido`). */
export const MAXIMO_DIAS_RANGO = 366;
/** Rango inicial de las pestañas: los últimos 30 días, hoy incluido. */
export const DIAS_POR_DEFECTO = 30;

export interface RangoFechas {
  readonly desde: string;
  readonly hasta: string;
}

export type ProblemaRango = 'formato' | 'orden' | 'largo';

const DIA = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_DIA = 86_400_000;

const partesBogota = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA_BOGOTA, year: 'numeric', month: '2-digit', day: '2-digit' });
const diaCorto = new Intl.DateTimeFormat('es-CO', { timeZone: 'UTC', day: '2-digit', month: 'short' });

/** Día civil de Bogotá de un instante (`AAAA-MM-DD`). */
export function diaBogota(instante: Date): string {
  const partes = Object.fromEntries(partesBogota.formatToParts(instante).map((p) => [p.type, p.value]));
  return `${partes['year']}-${partes['month']}-${partes['day']}`;
}

/** Milisegundos UTC de la medianoche del día, o `null` si no es un día real con la forma `AAAA-MM-DD`. */
function msDia(dia: string): number | null {
  const m = DIA.exec(dia);
  if (!m) return null;
  const [anio, mes, diaMes] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(anio, mes - 1, diaMes);
  const fecha = new Date(ms);
  return fecha.getUTCFullYear() === anio && fecha.getUTCMonth() === mes - 1 && fecha.getUTCDate() === diaMes ? ms : null;
}

export function esDiaValido(dia: unknown): dia is string {
  return typeof dia === 'string' && msDia(dia) !== null;
}

/** El día `dias` después (o antes, con negativos). Un día inválido se devuelve tal cual. */
export function sumarDias(dia: string, dias: number): string {
  const ms = msDia(dia);
  return ms === null ? dia : new Date(ms + dias * MS_DIA).toISOString().slice(0, 10);
}

/** Días del rango con ambos extremos incluidos; `null` si algún día no es válido. */
export function diasDelRango(rango: RangoFechas): number | null {
  const desde = msDia(rango.desde);
  const hasta = msDia(rango.hasta);
  return desde === null || hasta === null ? null : Math.round((hasta - desde) / MS_DIA) + 1;
}

/** Los últimos `dias` días de Bogotá hasta hoy (incluido). */
export function rangoPorDefecto(ahora: Date, dias = DIAS_POR_DEFECTO): RangoFechas {
  const hasta = diaBogota(ahora);
  return { desde: sumarDias(hasta, -(Math.max(1, dias) - 1)), hasta };
}

/** Lo que la base rechazaría del rango, antes de llamarla; `null` si es válido. */
export function problemaRango(rango: RangoFechas): ProblemaRango | null {
  const dias = diasDelRango(rango);
  if (dias === null) return 'formato';
  if (dias < 1) return 'orden';
  return dias > MAXIMO_DIAS_RANGO ? 'largo' : null;
}

export const MENSAJE_RANGO: Readonly<Record<ProblemaRango, string>> = {
  formato: 'Escribe las dos fechas completas (día, mes y año).',
  orden: 'La fecha inicial debe ser igual o anterior a la final.',
  largo: `El rango puede tener como máximo ${MAXIMO_DIAS_RANGO} días.`,
};

/** «21 de sept» para los ejes y las tablas por día (el día civil, sin conversión de zona). */
export function formatearDia(dia: string): string {
  const ms = msDia(dia);
  return ms === null ? dia : diaCorto.format(new Date(ms));
}

/**
 * Duración legible en es-CO: «4,2 s», «12,5 min», «4,4 h» o «2,1 días»; `null` (sin pares medidos) → «—».
 */
export function formatearDuracion(segundos: number | null | undefined): string {
  if (segundos === null || segundos === undefined || !Number.isFinite(segundos) || segundos < 0) return '—';
  if (segundos < 60) return `${formatearNumero(segundos, 1)} s`;
  if (segundos < 3600) return `${formatearNumero(segundos / 60, 1)} min`;
  if (segundos < 86_400) return `${formatearNumero(segundos / 3600, 1)} h`;
  return `${formatearNumero(segundos / 86_400, 1)} días`;
}
