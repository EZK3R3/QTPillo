import { DestroyRef, InjectionToken, computed, inject, signal, type Signal } from '@angular/core';

import { segundosParaReenviar } from '../credenciales/credenciales.logica';

/** Reloj (epoch ms) de la cuenta regresiva de «Reenviar código»; inyectable para las pruebas. */
export const RELOJ_REENVIO = new InjectionToken<() => number>('RELOJ_REENVIO', {
  providedIn: 'root',
  factory: () => () => Date.now(),
});

/** Cuenta regresiva de «Reenviar código» (`ESPERA_REENVIO_S`, el `max_frequency` de Auth). */
export interface RelojReenvio {
  /** Segundos que faltan para poder pedir otro correo; 0 = ya se puede. */
  readonly segundos: Signal<number>;
  /** Registra un envío (ahora o en `enviadoEn`, epoch ms): la cuenta regresiva vuelve a empezar. */
  marcarEnvio(enviadoEn?: number): void;
  /** Deja reenviar ya (p. ej. si el envío anterior no salió por un error de red). */
  liberar(): void;
}

/**
 * Crea el reloj en un contexto de inyección (constructor): late cada segundo solo mientras hay espera y se detiene al
 * llegar a 0 o al destruir la pantalla. La hora sale de `RELOJ_REENVIO` salvo que llegue `ahora`; la cuenta es la de
 * `segundosParaReenviar`.
 */
export function crearRelojReenvio(ahora: () => number = inject(RELOJ_REENVIO)): RelojReenvio {
  const enviadoEn = signal<number | null>(null);
  const instante = signal(ahora());
  let intervalo: ReturnType<typeof setInterval> | null = null;

  const parar = (): void => {
    if (intervalo !== null) clearInterval(intervalo);
    intervalo = null;
  };
  const segundos = computed(() => segundosParaReenviar(enviadoEn(), instante()));
  const latir = (): void => {
    instante.set(ahora());
    if (segundos() === 0) parar();
  };
  inject(DestroyRef).onDestroy(parar);

  return {
    segundos,
    marcarEnvio(en?: number): void {
      parar();
      enviadoEn.set(typeof en === 'number' && Number.isFinite(en) ? en : ahora());
      instante.set(ahora());
      if (segundos() > 0) intervalo = setInterval(latir, 1000);
    },
    liberar(): void {
      parar();
      enviadoEn.set(null);
      instante.set(ahora());
    },
  };
}
