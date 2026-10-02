import { InjectionToken } from '@angular/core';

import { intervaloConJitter, type Aleatorio } from './red';

/** Azar de las esperas de red (sondeos, agrupación, reintentos). Inyectable para las pruebas. */
export const ALEATORIO_RED = new InjectionToken<Aleatorio>('ALEATORIO_RED', { providedIn: 'root', factory: () => Math.random });

/** Lo que el sondeo usa del documento: visibilidad y su evento. Inyectable para las pruebas. */
export type DocumentoVisible = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

/** Resultado de una vuelta: `false` = sin cambios (alarga la espera hasta `maximoMs`); cualquier otro, vuelve a `baseMs`. */
export type VueltaSondeo = () => boolean | void | Promise<boolean | void>;

export interface OpcionesSondeo {
  readonly tarea: VueltaSondeo;
  /** Espera entre vueltas mientras hay cambios (o sin backoff). */
  readonly baseMs: number;
  /** Techo de la espera cuando las vueltas no traen cambios (se duplica por vuelta). Sin él, la espera es fija. */
  readonly maximoMs?: number;
  readonly aleatorio?: Aleatorio;
  /** Sin documento (pruebas sin DOM) el sondeo nunca se pausa. */
  readonly documento?: DocumentoVisible | null;
}

export interface Sondeo {
  /** Programa la primera vuelta tras una espera (no corre la tarea de inmediato). */
  iniciar(): void;
  /** Corre la tarea ahora (p. ej. «Actualizar») y reinicia la espera desde la base. */
  forzar(): Promise<void>;
  /** Para el temporizador y deja de escuchar la visibilidad. */
  detener(): void;
  /** Espera de la próxima vuelta (ms), sin el azar. */
  readonly esperaActual: () => number;
}

/**
 * Sondeo periódico que respeta a la persona y al servidor:
 * - cada espera lleva ±20 % de azar (`intervaloConJitter`): las pestañas abiertas a la vez no se sincronizan;
 * - con la pestaña oculta no corre: la vuelta vencida queda pendiente y se hace al volver a la pestaña;
 * - al volver a la pestaña refresca de inmediato y vuelve a la espera base;
 * - con `maximoMs`, cada vuelta sin cambios duplica la espera hasta ese techo; una con cambios la devuelve a la base.
 * Nunca hay dos vueltas a la vez: una vuelta pedida mientras otra corre se descarta.
 */
export function crearSondeo(opciones: OpcionesSondeo): Sondeo {
  const { tarea, baseMs, maximoMs, aleatorio = Math.random } = opciones;
  const documento = opciones.documento === undefined ? (typeof document === 'undefined' ? null : document) : opciones.documento;
  let espera = baseMs;
  let temporizador: ReturnType<typeof setTimeout> | null = null;
  let activo = false;
  let corriendo = false;
  let pendiente = false;

  const oculta = () => documento?.visibilityState === 'hidden';

  const programar = () => {
    if (temporizador) clearTimeout(temporizador);
    temporizador = activo ? setTimeout(vencer, intervaloConJitter(espera, aleatorio)) : null;
  };

  const vuelta = async (): Promise<void> => {
    if (corriendo) return;
    corriendo = true;
    try {
      const cambio = await tarea();
      if (maximoMs !== undefined) espera = cambio === false ? Math.min(maximoMs, espera * 2) : baseMs;
    } catch {
      /* la tarea informa su propio error; el sondeo sigue */
    } finally {
      corriendo = false;
      programar();
    }
  };

  function vencer(): void {
    temporizador = null;
    if (!activo) return;
    if (oculta()) {
      pendiente = true;
      return;
    }
    void vuelta();
  }

  const alCambiarVisibilidad = () => {
    if (!activo || oculta()) return;
    espera = baseMs;
    if (pendiente || temporizador) {
      pendiente = false;
      if (temporizador) clearTimeout(temporizador);
      temporizador = null;
      void vuelta();
    }
  };

  return {
    iniciar() {
      if (activo) return;
      activo = true;
      documento?.addEventListener('visibilitychange', alCambiarVisibilidad);
      programar();
    },
    async forzar() {
      espera = baseMs;
      pendiente = false;
      await vuelta();
    },
    detener() {
      activo = false;
      pendiente = false;
      if (temporizador) clearTimeout(temporizador);
      temporizador = null;
      documento?.removeEventListener('visibilitychange', alCambiarVisibilidad);
    },
    esperaActual: () => espera,
  };
}

/**
 * Agrupa disparos seguidos (eventos de Realtime): la tarea corre `esperaMs` después del último disparo y, con un flujo
 * continuo, como mucho cada `maximoMs`. `cancelar` descarta lo pendiente.
 */
export function crearAgrupador(tarea: () => void, esperaMs: number, maximoMs: number): { disparar(): void; cancelar(): void } {
  let temporizador: ReturnType<typeof setTimeout> | null = null;
  let primero: number | null = null;
  const correr = () => {
    temporizador = null;
    primero = null;
    tarea();
  };
  return {
    disparar() {
      const ahora = Date.now();
      primero ??= ahora;
      if (temporizador) clearTimeout(temporizador);
      const restante = Math.max(0, Math.min(esperaMs, primero + maximoMs - ahora));
      temporizador = setTimeout(correr, restante);
    },
    cancelar() {
      if (temporizador) clearTimeout(temporizador);
      temporizador = null;
      primero = null;
    },
  };
}
