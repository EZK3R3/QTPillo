import { presentarEstado } from '../../compartido/ui/estados';

/** Únicas acciones de custodia que el ciudadano ve. Todo lo demás (score, clasificación, accesos…) no existe para él. */
export const ACCIONES_VISIBLES = [
  'reporte_creado',
  'evidencia_recibida',
  'analisis_encolado',
  'analisis_iniciado',
  'analisis_completado',
  'estado_cambiado',
  'decision_registrada',
] as const;

export type AccionVisible = (typeof ACCIONES_VISIBLES)[number];

const TEXTOS: Readonly<Record<Exclude<AccionVisible, 'estado_cambiado'>, string>> = {
  reporte_creado: 'Recibimos tu reporte',
  evidencia_recibida: 'Guardamos una foto con su huella',
  analisis_encolado: 'Tu reporte quedó en turno para la comprobación automática',
  analisis_iniciado: 'Empezamos a comprobar la evidencia',
  analisis_completado: 'Terminamos la comprobación automática',
  decision_registrada: 'El equipo de validación registró una decisión',
};

export interface EventoCustodiaCrudo {
  readonly secuencia: number;
  readonly accion: string;
  readonly ocurrido_en: string;
  readonly payload?: unknown;
}

/** Hito que llega a la vista: sin payload. Solo acción, hora y un texto construido aquí. */
export interface HitoLineaTiempo {
  readonly secuencia: number;
  readonly accion: AccionVisible;
  readonly ocurrido_en: string;
  readonly texto: string;
}

const esVisible = (accion: string): accion is AccionVisible => (ACCIONES_VISIBLES as readonly string[]).includes(accion);

function textoCambioEstado(payload: unknown): string {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const de = typeof p['de'] === 'string' ? presentarEstado(p['de']) : null;
  const a = typeof p['a'] === 'string' ? presentarEstado(p['a']) : null;
  // Los valores pasan por el mapa del enum: un texto fuera de él se presenta como «Sin estado», nunca crudo.
  if (de && a) return `Cambió de «${de.etiqueta}» a «${a.etiqueta}»`;
  if (a) return `Pasó a «${a.etiqueta}»`;
  return 'Cambió el estado de tu reporte';
}

/**
 * Línea de tiempo ciudadana desde `custodia_eventos` propios: filtra por lista blanca, ordena por
 * secuencia y descarta el payload. De `estado_cambiado` solo usa `de`/`a`, traducidos por el enum.
 */
export function construirLineaTiempo(eventos: readonly EventoCustodiaCrudo[]): HitoLineaTiempo[] {
  return eventos
    .filter((e) => esVisible(e.accion))
    .sort((x, y) => x.secuencia - y.secuencia)
    .map((e) => {
      const accion = e.accion as AccionVisible;
      return {
        secuencia: e.secuencia,
        accion,
        ocurrido_en: e.ocurrido_en,
        texto: accion === 'estado_cambiado' ? textoCambioEstado(e.payload) : TEXTOS[accion],
      };
    });
}

const EXPLICACIONES: Readonly<Record<string, string>> = {
  recibido: 'Recibimos tu reporte. En breve empezamos a comprobar la evidencia.',
  en_analisis: 'Estamos comprobando la evidencia de tu reporte.',
  en_revision: 'Una persona del equipo de validación está revisando tu reporte.',
  aprobado: 'El equipo de validación revisó tu reporte y lo aprobó.',
  rechazado: 'El equipo de validación revisó tu reporte y concluyó que no procede.',
  descartado: 'No pudimos verificar esta evidencia, así que el reporte no continúa.',
  duplicado: 'Alguien ya había reportado este mismo hecho. Lo tenemos en cuenta.',
  devuelto: 'Estamos volviendo a procesar tu reporte.',
  error_analisis: 'Tuvimos un problema técnico al comprobar tu reporte. Lo intentamos de nuevo.',
  purgado: 'Este reporte cumplió su tiempo de conservación y se archivó.',
};

/** Explicación ciudadana del estado (§5.1, §13). Nunca menciona puntajes ni señales. */
export function explicarEstado(estado: string | null | undefined): string {
  return (estado && EXPLICACIONES[estado]) || 'Estamos consultando el estado de tu reporte.';
}
