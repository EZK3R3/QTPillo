import type { EntradaCola } from './almacen-cola';

/** Código de una entrada guardada por otra sesión del mismo dispositivo. */
export const CODIGO_OTRA_SESION = 'COL-UID';

/**
 * Días que el dispositivo conserva una captura que YA NO puede enviarse desde la sesión actual (de
 * otra sesión o rechazada de forma definitiva). Minimización y retención (Ley 1581/2012, L07): cada
 * entrada guarda los originales JPEG, la ubicación y la huella del dispositivo; una semana cubre el
 * caso legítimo (volver a entrar con la misma cuenta o aceptar un aviso nuevo) sin dejar fotos de
 * terceros indefinidamente en un teléfono. Las pendientes vigentes de la sesión actual nunca se purgan:
 * esperan conexión y la persona decide.
 */
export const PLAZO_RETENCION_DISPOSITIVO_DIAS = 7;
export const PLAZO_RETENCION_DISPOSITIVO_MS = PLAZO_RETENCION_DISPOSITIVO_DIAS * 24 * 60 * 60 * 1000;

/**
 * La entrada no puede enviarse desde la sesión actual: pertenece a otra sesión o quedó en error
 * definitivo. Una entrada marcada `COL-UID` cuyo dueño volvió a entrar deja de estar bloqueada (la cola
 * la reactiva). Sin sesión, solo cuenta lo que ya quedó en error.
 */
export function estaBloqueada(entrada: EntradaCola, uidActual: string | null): boolean {
  if (uidActual === null) return entrada.estado === 'error';
  if (entrada.uid !== uidActual) return true;
  return entrada.estado === 'error' && entrada.ultimo_codigo !== CODIGO_OTRA_SESION;
}

/** Bloqueada y con más de `PLAZO_RETENCION_DISPOSITIVO_DIAS` desde la captura (fecha ilegible = vencida). */
export function esPurgable(entrada: EntradaCola, uidActual: string | null, ahoraMs: number): boolean {
  if (!estaBloqueada(entrada, uidActual)) return false;
  const creada = Date.parse(entrada.creado_en);
  return !Number.isFinite(creada) || ahoraMs - creada > PLAZO_RETENCION_DISPOSITIVO_MS;
}
