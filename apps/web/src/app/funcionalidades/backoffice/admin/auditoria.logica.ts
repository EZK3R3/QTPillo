import type { Database } from '@contratos/generated/database.types';

export type ActorTipo = Database['public']['Enums']['actor_tipo'];
export type ResultadoAuditoria = Database['public']['Enums']['resultado_auditoria'];

/**
 * Columnas que la pantalla de auditoría pide a PostgREST. NUNCA `ip`, `user_agent`, `actor_id` ni
 * `detalle` (E6.3): la administración ve qué pasó y cuándo, no quién con qué dispositivo.
 */
export const SELECT_AUDITORIA = 'id, ocurrido_en, actor_tipo, rol, accion, objeto_tipo, objeto_id, reporte_id, resultado, duracion_ms' as const;
export const COLUMNAS_AUDITORIA: readonly string[] = SELECT_AUDITORIA.split(', ');
export const COLUMNAS_EXCLUIDAS_AUDITORIA = ['ip', 'user_agent', 'actor_id', 'detalle'] as const;

export const TAMANO_PAGINA_AUDITORIA = 25;
/** Página propia de la auditoría de integración: la auditoría de administración conserva 25. */
export const TAMANO_PAGINA_AUDITORIA_INTEGRACION = 10;
export const MAX_DIAS_AUDITORIA = 31;

export const ACTOR_TIPOS: readonly ActorTipo[] = ['ciudadano', 'validador', 'administrador', 'sistema', 'ia', 'integracion', 'anonimo'];
export const RESULTADOS_AUDITORIA: readonly ResultadoAuditoria[] = ['ok', 'error', 'denegado'];

export interface FiltroAuditoria {
  /** Prefijo de la acción (`perfil.`, `cliente_integracion.rotado`); vacío = todas. */
  readonly accion: string;
  readonly actorTipo: ActorTipo | '';
  readonly resultado: ResultadoAuditoria | '';
  /** `AAAA-MM-DD` en fecha de Bogotá, ambos inclusive. */
  readonly desde: string;
  readonly hasta: string;
}

const ZONA = 'America/Bogota';
/** Bogotá no tiene horario de verano: el desfase es fijo. */
const DESFASE_BOGOTA = '-05:00';
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DIA_MS = 86_400_000;

const formatoFecha = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });

/** `AAAA-MM-DD` del instante dado en fecha de Bogotá. */
export function fechaBogota(instante: Date): string {
  return formatoFecha.format(instante);
}

/** Últimos siete días (hoy incluido), sin filtros de acción, actor ni resultado. */
export function filtroInicial(hoy: Date = new Date()): FiltroAuditoria {
  return { accion: '', actorTipo: '', resultado: '', desde: fechaBogota(new Date(hoy.getTime() - 6 * DIA_MS)), hasta: fechaBogota(hoy) };
}

const medianocheBogota = (fecha: string): Date => new Date(`${fecha}T00:00:00${DESFASE_BOGOTA}`);

/** Mensaje del error del rango, o `null` si es válido: fechas completas, ordenadas y a lo sumo 31 días. */
export function validarRangoAuditoria(desde: string, hasta: string): string | null {
  if (!FECHA_ISO.test(desde) || !FECHA_ISO.test(hasta)) return 'Indica las dos fechas (desde y hasta).';
  const a = medianocheBogota(desde);
  const b = medianocheBogota(hasta);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 'Alguna fecha no es válida.';
  if (a.getTime() > b.getTime()) return 'La fecha «desde» no puede ser posterior a «hasta».';
  const dias = Math.round((b.getTime() - a.getTime()) / DIA_MS) + 1;
  return dias > MAX_DIAS_AUDITORIA ? `El rango admite hasta ${MAX_DIAS_AUDITORIA} días; este tiene ${dias}.` : null;
}

export interface RangoIso {
  /** Inclusive: medianoche de Bogotá del día «desde». */
  readonly desdeIso: string;
  /** Exclusivo: medianoche de Bogotá del día siguiente a «hasta». */
  readonly hastaIso: string;
}

/** Límites del filtro `ocurrido_en >= desde and ocurrido_en < hasta` en UTC. */
export function rangoIso(desde: string, hasta: string): RangoIso {
  return {
    desdeIso: medianocheBogota(desde).toISOString(),
    hastaIso: new Date(medianocheBogota(hasta).getTime() + DIA_MS).toISOString(),
  };
}

/** Prefijo para `ilike`: se escapan los comodines de PostgreSQL para que el texto sea literal. */
export function prefijoLike(texto: string): string {
  return `${texto.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const ETIQUETAS_ACCION: Readonly<Record<string, string>> = {
  'perfil.borrador_creado': 'Borrador de perfil creado',
  'perfil.publicado': 'Perfil publicado',
  'configuracion.publicada': 'Configuración publicada',
  'cliente_integracion.creado': 'Cliente de integración creado',
  'cliente_integracion.rotado': 'Clave de integración rotada',
  'cliente_integracion.activo_cambiado': 'Cliente activado o desactivado',
  'clave_firma.registrada': 'Clave de firma registrada',
  'analisis.reservado_simulacion': 'Corrida reservada para simulación',
};

/** Texto humano de una acción conocida; las demás se muestran legibles a partir de su código. */
export function etiquetaAccion(accion: string): string {
  const conocida = ETIQUETAS_ACCION[accion];
  if (conocida) return conocida;
  const legible = accion.replace(/[._]+/g, ' ').trim();
  return legible ? legible.charAt(0).toUpperCase() + legible.slice(1) : accion;
}
