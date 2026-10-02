import type { Superficie } from '../superficie/superficie';

/** Sin interacción durante este tiempo se cierra la sesión del personal en la superficie del backoffice. */
export const LIMITE_INACTIVIDAD_MS = 30 * 60_000;
/** Antes del cierre se avisa con esta anticipación y la persona puede seguir. */
export const AVISO_INACTIVIDAD_MS = 60_000;
/** Cada pestaña avisa a las demás de su actividad como mucho con esta frecuencia. */
export const INTERVALO_DIFUSION_MS = 15_000;
/** Canal entre pestañas del mismo origen: la actividad en una cuenta para todas, y el cierre se replica. */
export const CANAL_ACTIVIDAD = 'qtpillo-actividad-personal';

export type FaseInactividad = 'activa' | 'aviso' | 'vencida';

/** Fase según el tiempo sin interacción: activa, en el último minuto (aviso) o vencida. */
export function faseInactividad(ahora: number, ultimaActividad: number, limiteMs = LIMITE_INACTIVIDAD_MS, avisoMs = AVISO_INACTIVIDAD_MS): FaseInactividad {
  const inactiva = ahora - ultimaActividad;
  if (inactiva >= limiteMs) return 'vencida';
  if (inactiva >= limiteMs - avisoMs) return 'aviso';
  return 'activa';
}

/** Milisegundos hasta el próximo cambio de fase (0 si ya venció). */
export function esperaHastaSiguienteFase(ahora: number, ultimaActividad: number, limiteMs = LIMITE_INACTIVIDAD_MS, avisoMs = AVISO_INACTIVIDAD_MS): number {
  const fase = faseInactividad(ahora, ultimaActividad, limiteMs, avisoMs);
  if (fase === 'vencida') return 0;
  const objetivo = fase === 'activa' ? ultimaActividad + limiteMs - avisoMs : ultimaActividad + limiteMs;
  return Math.max(0, objetivo - ahora);
}

export interface EstadoSesionInactividad {
  readonly tieneSesion: boolean;
  readonly esAnonimo: boolean;
  readonly esBackoffice: boolean;
}

/**
 * Si el cierre por inactividad aplica: en la superficie `backoffice`, a toda sesión con cuenta; en `todo` (un solo
 * origen), solo a la del personal (validador o administrador); en el portal ciudadano, nunca.
 */
export function aplicaCierrePorInactividad(superficie: Superficie, sesion: EstadoSesionInactividad): boolean {
  if (!sesion.tieneSesion || sesion.esAnonimo) return false;
  if (superficie === 'backoffice') return true;
  if (superficie === 'todo') return sesion.esBackoffice;
  return false;
}

/** Mensaje entre pestañas: hubo actividad en `en` (ms), o una pestaña cerró la sesión por inactividad. */
export type MensajeActividad = { readonly tipo: 'actividad'; readonly en: number } | { readonly tipo: 'cierre' };

export function esMensajeActividad(valor: unknown): valor is MensajeActividad {
  if (!valor || typeof valor !== 'object') return false;
  const m = valor as Record<string, unknown>;
  return (m['tipo'] === 'actividad' && typeof m['en'] === 'number' && Number.isFinite(m['en'])) || m['tipo'] === 'cierre';
}

/** Ruta de entrada tras el cierre: `/entrar` con la marca que muestra el motivo. */
export const RUTA_TRAS_INACTIVIDAD = '/entrar?inactividad=1';
