import type { Database } from '@contratos/generated/database.types';

/** Los diez valores del enum `estado_reporte` (tipo generado, nunca escrito a mano). */
export type EstadoReporte = Database['public']['Enums']['estado_reporte'];

/** Familia de color semántica de diseno-marca.md §5.1. */
export type TonoEstado = 'info' | 'warning' | 'success' | 'danger' | 'neutral';

export interface PresentacionEstado {
  readonly tono: TonoEstado;
  /** Lo que se le dice al ciudadano (§5.1). Nunca acusa; `descartado` es neutro. */
  readonly etiqueta: string;
}

export const PRESENTACION_ESTADOS: Readonly<Record<EstadoReporte, PresentacionEstado>> = {
  recibido: { tono: 'info', etiqueta: 'Recibido' },
  en_analisis: { tono: 'info', etiqueta: 'Analizando' },
  en_revision: { tono: 'warning', etiqueta: 'En revisión' },
  aprobado: { tono: 'success', etiqueta: 'Aprobado' },
  rechazado: { tono: 'danger', etiqueta: 'No procede' },
  descartado: { tono: 'neutral', etiqueta: 'No verificable' },
  duplicado: { tono: 'neutral', etiqueta: 'Ya reportado' },
  devuelto: { tono: 'warning', etiqueta: 'Reprocesando' },
  error_analisis: { tono: 'danger', etiqueta: 'Error técnico' },
  purgado: { tono: 'neutral', etiqueta: 'Archivado' },
};

const DESCONOCIDO: PresentacionEstado = { tono: 'neutral', etiqueta: 'Sin estado' };

/** Función pura de mapeo estado → tono + etiqueta. Un valor fuera del enum se presenta neutro. */
export function presentarEstado(estado: string | null | undefined): PresentacionEstado {
  if (!estado) return DESCONOCIDO;
  return (PRESENTACION_ESTADOS as Record<string, PresentacionEstado>)[estado] ?? DESCONOCIDO;
}
