import type { EstadoReporte } from '../../compartido/ui/estados';

/**
 * Lógica PURA del historial ciudadano (`/mis-reportes`): grupos de estado, filtro por grupo y rango de fechas,
 * resumen por grupo y (de)serialización de los filtros en la URL. Sin Angular, sin red y sin datos personales:
 * solo trabaja con `estado` y `analisis_creado_en` de `v_mis_reportes`, nunca con score, señales ni motivo.
 */

export type GrupoHistorial = 'enviados' | 'en_revision' | 'decididos' | 'archivados' | 'con_incidencia';

/**
 * Grupo de cada valor del enum `estado_reporte`. Es un `Record` sobre el tipo generado: si el enum gana un valor,
 * este mapa deja de compilar hasta asignarle grupo (exhaustivo por tipo).
 */
export const GRUPO_DE_ESTADO: Readonly<Record<EstadoReporte, GrupoHistorial>> = {
  recibido: 'enviados',
  en_analisis: 'enviados',
  en_revision: 'en_revision',
  devuelto: 'en_revision',
  aprobado: 'decididos',
  rechazado: 'decididos',
  duplicado: 'decididos',
  descartado: 'decididos',
  purgado: 'archivados',
  error_analisis: 'con_incidencia',
};

/** Orden de presentación de los grupos (chips y resumen). */
export const ORDEN_GRUPOS: readonly GrupoHistorial[] = ['enviados', 'en_revision', 'decididos', 'archivados', 'con_incidencia'];

/** Los 5 grupos con sus estados, derivados de `GRUPO_DE_ESTADO` (una sola fuente). */
export const GRUPOS_ESTADO: Readonly<Record<GrupoHistorial, readonly EstadoReporte[]>> = Object.freeze(
  Object.fromEntries(
    ORDEN_GRUPOS.map((grupo) => [
      grupo,
      (Object.keys(GRUPO_DE_ESTADO) as EstadoReporte[]).filter((estado) => GRUPO_DE_ESTADO[estado] === grupo),
    ]),
  ) as unknown as Record<GrupoHistorial, readonly EstadoReporte[]>,
);

/** Lo que se le dice al ciudadano de cada grupo. */
export const ETIQUETA_GRUPO: Readonly<Record<GrupoHistorial, string>> = {
  enviados: 'Enviados',
  en_revision: 'En revisión',
  decididos: 'Decididos',
  archivados: 'Archivados',
  con_incidencia: 'Con incidencia',
};

/** Una frase por grupo para el resumen y los estados vacíos. */
export const DESCRIPCION_GRUPO: Readonly<Record<GrupoHistorial, string>> = {
  enviados: 'Recibidos y en análisis automático.',
  en_revision: 'Una persona del equipo de validación los está revisando.',
  decididos: 'Ya tienen una decisión.',
  archivados: 'Las fotos se retiraron al cumplir el plazo de conservación.',
  con_incidencia: 'Tuvieron un problema técnico; el equipo lo revisa.',
};

/** Fila mínima que necesita el historial: estado y fecha de envío. */
export interface FilaHistorial {
  readonly estado: EstadoReporte | null;
  readonly analisis_creado_en: string | null;
}

/** Filtros del historial. Fechas civiles `YYYY-MM-DD` en la zona de Bogotá, ambos extremos inclusive. */
export interface FiltrosHistorial {
  readonly grupo: GrupoHistorial | null;
  readonly desde: string | null;
  readonly hasta: string | null;
}

export const SIN_FILTROS: FiltrosHistorial = Object.freeze({ grupo: null, desde: null, hasta: null });

/** Presets de rango que ofrece la pantalla. */
export const PRESETS_DIAS = [7, 30, 90] as const;
export type PresetDias = (typeof PRESETS_DIAS)[number];

const ZONA = 'America/Bogota';
const FECHA_CIVIL = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORMATO_FECHA = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });

export function esGrupo(valor: unknown): valor is GrupoHistorial {
  return typeof valor === 'string' && (ORDEN_GRUPOS as readonly string[]).includes(valor);
}

/** Grupo de un estado; `null` si el estado es nulo o desconocido. */
export function grupoDe(estado: string | null | undefined): GrupoHistorial | null {
  if (!estado) return null;
  return (GRUPO_DE_ESTADO as Record<string, GrupoHistorial>)[estado] ?? null;
}

/** true si `valor` es una fecha civil real `YYYY-MM-DD` (rechaza 2026-02-30). */
export function esFechaCivil(valor: unknown): valor is string {
  if (typeof valor !== 'string') return false;
  const m = FECHA_CIVIL.exec(valor);
  if (!m) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const control = new Date(Date.UTC(anio, mes - 1, dia));
  return control.getUTCFullYear() === anio && control.getUTCMonth() === mes - 1 && control.getUTCDate() === dia;
}

/** Fecha civil en Bogotá de un instante ISO; `null` si no hay valor o no es una fecha. */
export function fechaCivilEnBogota(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? null : FORMATO_FECHA.format(fecha);
}

/** Hoy en Bogotá (`YYYY-MM-DD`). */
export function hoyEnBogota(ahora: Date = new Date()): string {
  return FORMATO_FECHA.format(ahora);
}

/** Suma días a una fecha civil sin pasar por la zona del navegador. */
export function sumarDiasCivil(fecha: string, dias: number): string {
  const [a, m, d] = fecha.split('-').map(Number);
  const f = new Date(Date.UTC(a ?? 1970, (m ?? 1) - 1, (d ?? 1) + dias));
  return f.toISOString().slice(0, 10);
}

/** Rango de los últimos `dias` días terminando hoy (inclusive). */
export function rangoUltimosDias(dias: number, hoy: string): Pick<FiltrosHistorial, 'desde' | 'hasta'> {
  return { desde: sumarDiasCivil(hoy, -(Math.max(1, Math.trunc(dias)) - 1)), hasta: hoy };
}

/** Preset que coincide exactamente con el rango actual, o `null`. */
export function presetActivo(filtros: FiltrosHistorial, hoy: string): PresetDias | null {
  for (const dias of PRESETS_DIAS) {
    const rango = rangoUltimosDias(dias, hoy);
    if (filtros.desde === rango.desde && filtros.hasta === rango.hasta) return dias;
  }
  return null;
}

export function hayFiltros(filtros: FiltrosHistorial): boolean {
  return filtros.grupo !== null || filtros.desde !== null || filtros.hasta !== null;
}

/**
 * Filtra por grupo y por fecha de envío (en Bogotá). Con un rango activo, una fila sin fecha no entra.
 * Conserva el orden de entrada.
 */
export function filtrarHistorial<T extends FilaHistorial>(filas: readonly T[], filtros: FiltrosHistorial): T[] {
  const { grupo, desde, hasta } = filtros;
  return filas.filter((fila) => {
    if (grupo !== null && grupoDe(fila.estado) !== grupo) return false;
    if (desde === null && hasta === null) return true;
    const fecha = fechaCivilEnBogota(fila.analisis_creado_en);
    if (fecha === null) return false;
    if (desde !== null && fecha < desde) return false;
    return hasta === null || fecha <= hasta;
  });
}

/** Conteo por grupo (los 5 siempre presentes). Estados nulos o desconocidos no suman a ningún grupo. */
export function resumirHistorial(filas: readonly Pick<FilaHistorial, 'estado'>[]): Record<GrupoHistorial, number> {
  const resumen = Object.fromEntries(ORDEN_GRUPOS.map((g) => [g, 0])) as Record<GrupoHistorial, number>;
  for (const fila of filas) {
    const grupo = grupoDe(fila.estado);
    if (grupo) resumen[grupo] += 1;
  }
  return resumen;
}

/** Lectura mínima de los query params (Angular `ParamMap` o un objeto). */
export type LectorParams = ((clave: string) => string | null | undefined) | Readonly<Record<string, unknown>>;

function leer(params: LectorParams, clave: string): unknown {
  return typeof params === 'function' ? params(clave) : params[clave];
}

/**
 * `?estado=<grupo>&desde=YYYY-MM-DD&hasta=YYYY-MM-DD` → filtros. Un grupo desconocido o una fecha inválida se ignoran
 * (sin filtro); si `desde > hasta` se descarta el rango completo. Nunca lanza.
 */
export function leerFiltrosDeParams(params: LectorParams): FiltrosHistorial {
  const grupo = leer(params, 'estado');
  let desde: string | null = esFechaCivil(leer(params, 'desde')) ? (leer(params, 'desde') as string) : null;
  let hasta: string | null = esFechaCivil(leer(params, 'hasta')) ? (leer(params, 'hasta') as string) : null;
  if (desde !== null && hasta !== null && desde > hasta) {
    desde = null;
    hasta = null;
  }
  return { grupo: esGrupo(grupo) ? grupo : null, desde, hasta };
}

/** Filtros → query params para `router.navigate(..., { queryParamsHandling: 'merge' })`: `null` borra el parámetro. */
export function aParams(filtros: FiltrosHistorial): { estado: string | null; desde: string | null; hasta: string | null } {
  const limpio = leerFiltrosDeParams({ estado: filtros.grupo, desde: filtros.desde, hasta: filtros.hasta });
  return { estado: limpio.grupo, desde: limpio.desde, hasta: limpio.hasta };
}
