import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { EstadoEtapa, EtapaAnalisis, EtapaCorrida } from './modelo';

/** Trazabilidad del análisis (T14): nombres de etapas, estados y motivos en palabras del personal. */

/**
 * Texto neutro cuando la corrida no registró la observación de recaptura. Se reexporta desde
 * `recaptura.logica.ts` para no duplicar el microcopy: las líneas por foto lo muestran tal cual.
 */
export { TEXTO_NEUTRO_SIN_REGISTRO } from '../../../compartido/ui/recaptura.logica';

export const ETIQUETA_ETAPA: Readonly<Record<EtapaAnalisis, string>> = {
  integridad: 'Integridad del original',
  exif_gps: 'Datos del archivo y ubicación',
  contexto: 'Contexto geotemporal',
  duplicados: 'Duplicados',
  recaptura: 'Recaptura de pantalla',
  ia_generada: 'Imagen generada por IA',
  splicing: 'Empalme de imagen',
  redaccion: 'Redacción de rostros y placas',
  deteccion: 'Detección de objetos',
  ocr_placa: 'Lectura de placa',
  runt: 'Consulta RUNT',
  motor_reglas: 'Regla consultada',
  clasificacion_vlm: 'Análisis de imagen',
  embeddings: 'Comparación de imágenes',
  miniatura: 'Miniatura',
  score: 'Evaluación de la evidencia',
  comparador_vehiculo: 'Comparación de atributos del vehículo',
};

export const ETIQUETA_ESTADO_ETAPA: Readonly<Record<EstadoEtapa, string>> = {
  pendiente: 'Pendiente',
  ok: 'Completada',
  fallido: 'Fallida',
  omitida: 'Omitida',
};

const MOTIVO: Readonly<Record<string, string>> = {
  desactivada_por_configuracion: 'no se realizó en este análisis',
  sin_sospecha_previa: 'no hubo sospecha previa que la justificara',
  sin_vehiculo: 'no se detectó un vehículo',
  frontera_deshabilitada: 'capacidad deshabilitada en esta instalación',
  sin_placa: 'no hay placa legible',
  no_aplica: 'no aplica a este caso',
  vehiculo_contradictorio: 'la imagen muestra otro tipo de vehículo que el del reporte',
};

export function motivoLegible(motivo: string | null): string | null {
  if (!motivo) return null;
  return MOTIVO[motivo] ?? motivo.replaceAll('_', ' ');
}

const CAPACIDAD: Readonly<Record<string, string>> = {
  hechos_visuales: 'hechos visuales',
  casco: 'uso del casco',
  estacionamiento: 'estacionamiento',
  bloqueo_calzada: 'bloqueo de calzada',
  restriccion_por_placa: 'restricción por placa',
};

export function capacidadLegible(clave: string): string {
  return CAPACIDAD[clave] ?? clave.replaceAll('_', ' ');
}

export const ETIQUETA_NEUROCNT: Readonly<Record<string, string>> = {
  pendiente: 'Pendiente',
  en_proceso: 'En proceso',
  completada: 'Completada',
  completada_con_omisiones: 'Completada con omisiones',
  fallida_reintentable: 'Fallida (se reintenta)',
  fallida_definitiva: 'Fallida definitiva',
};

export interface ResumenEtapas {
  readonly total: number;
  readonly ok: number;
  readonly fallidas: number;
  readonly omitidas: number;
  readonly pendientes: number;
  readonly duracionMs: number;
}

export function resumenEtapas(etapas: readonly EtapaCorrida[]): ResumenEtapas {
  return {
    total: etapas.length,
    ok: etapas.filter((e) => e.estado === 'ok').length,
    fallidas: etapas.filter((e) => e.estado === 'fallido').length,
    omitidas: etapas.filter((e) => e.estado === 'omitida').length,
    pendientes: etapas.filter((e) => e.estado === 'pendiente').length,
    duracionMs: etapas.reduce((n, e) => n + (e.duracionMs ?? 0), 0),
  };
}

/** «850 ms», «7,3 s», «2 min 5 s». */
export function duracion(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${formatearNumero(ms, 0)} ms`;
  if (ms < 60_000) return `${formatearNumero(ms / 1000, 1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}
