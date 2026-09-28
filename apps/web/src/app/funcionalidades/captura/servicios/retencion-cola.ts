import type { AlmacenCola, EntradaCola } from './almacen-cola';

/** Código de una entrada guardada por otra sesión del mismo dispositivo. */
export const CODIGO_OTRA_SESION = 'COL-UID';

/** Cerrojo compartido por envíos, descartes, purga y reestampa del consentimiento (esta pestaña y las demás). */
export const NOMBRE_CERROJO = 'qtpillo-cola-envios';

export interface OpcionesEjecucion {
  /** Espera a que el cerrojo se libere en vez de rendirse; la tarea siempre corre. */
  readonly esperar?: boolean;
}

/**
 * Ejecuta `tarea` solo si nadie más (esta u otra pestaña) la está ejecutando. Devuelve si corrió: sin `esperar`, false
 * cuando otra ejecución tiene el cerrojo; con `esperar`, la tarea corre cuando se libera.
 */
export type EjecutorExclusivo = (nombre: string, tarea: () => Promise<void>, opciones?: OpcionesEjecucion) => Promise<boolean>;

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
 * la reactiva). Sin sesión, solo cuenta lo que ya quedó en error. Una entrada en espera por `limite`
 * sigue `pendiente`: no está bloqueada.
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

/**
 * Borra del almacén las entradas purgables para `uidActual` en `ahoraMs`, bajo el cerrojo de envíos
 * (nunca borra lo que otra ejecución está subiendo). Devuelve cuántas borró; 0 si el cerrojo estaba
 * ocupado. Lógica compartida por `ColaOfflineService.purgarVencidas` y `PurgaColaArranqueService`
 * (N-05: la purga al arrancar no crea sesión; recibe el uid que haya, o `null`).
 */
export async function purgarVencidasEn(
  almacen: AlmacenCola,
  uidActual: string | null,
  ahoraMs: number,
  ejecutor: EjecutorExclusivo,
): Promise<number> {
  let n = 0;
  await ejecutor(NOMBRE_CERROJO, async () => {
    for (const entrada of await almacen.listar()) {
      if (!esPurgable(entrada, uidActual, ahoraMs)) continue;
      await almacen.borrar(entrada.reporte_id);
      n++;
    }
  });
  return n;
}
