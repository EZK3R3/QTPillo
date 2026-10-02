import { DestroyRef, Injectable, InjectionToken, inject, signal } from '@angular/core';

import {
  MAX_CLIPS_SESION,
  almacenVigilancia,
  mensajeLimiteDiario,
  puedeIniciarSesion,
  registrarClips,
  registrarSesion,
  type AlmacenVigilancia,
} from './limites-vigilancia';

/**
 * Tokens y tipos del servicio de sesión. `ALMACEN_VIGILANCIA` resuelve el `localStorage` del navegador
 * (o el almacén en memoria si no está disponible) y se dobla en las pruebas para fijar los contadores.
 */
export const ALMACEN_VIGILANCIA_KEY = new InjectionToken<AlmacenVigilancia>('ALMACEN_VIGILANCIA', {
  factory: () => almacenVigilancia(),
});

/** Estados de la sesión de vigilancia. */
export type EstadoVigilancia = 'inactiva' | 'vigilando' | 'pausada' | 'finalizada';
/** Por qué terminó la sesión. */
export type MotivoFinVigilancia = 'tiempo' | 'tres_clips' | 'abandono' | 'manual';
/** Motivo por el que se pausa. */
export type MotivoPausa = 'background' | 'abandono';

/** Duración máxima de una sesión de vigilancia: 15 minutos. */
export const DURACION_SESION_MS = 15 * 60 * 1000;

const AVISO_PAUSA = 'La captura se pausó porque saliste de la app. Volvé para continuar.';

/** Señal de pantalla despierta que devuelve `navigator.wakeLock.request('screen')`. */
export interface SenalDespierta {
  liberar(): Promise<void>;
}

/** Forma mínima de la Screen Wake Lock API para no depender del tipo `WakeLock` del DOM. */
interface WakeLockNavegador {
  request(tipo: 'screen'): Promise<SenalDespierta>;
}

/**
 * Sesión de vigilancia de hasta 15 minutos, activa solo en primer plano. Mantiene el estado, el tiempo
 * restante, el cupo de capturas y el bloqueo de pantalla; escucha `visibilitychange`/`pagehide` para
 * pausar (nunca graba en segundo plano) y registra los contadores diarios. Se provee por componente.
 */
@Injectable()
export class SesionVigilanciaService {
  private readonly almacen = inject(ALMACEN_VIGILANCIA_KEY);

  private readonly _estado = signal<EstadoVigilancia>('inactiva');
  readonly estado = this._estado.asReadonly();

  private readonly _clipsSesion = signal(0);
  readonly clipsSesion = this._clipsSesion.asReadonly();

  private readonly _restanteMs = signal(DURACION_SESION_MS);
  readonly restanteMs = this._restanteMs.asReadonly();

  private readonly _motivoFin = signal<MotivoFinVigilancia | null>(null);
  readonly motivoFin = this._motivoFin.asReadonly();

  private readonly _aviso = signal<string | null>(null);
  readonly aviso = this._aviso.asReadonly();

  private readonly _limiteDiario = signal(false);
  readonly limiteDiario = this._limiteDiario.asReadonly();

  private readonly _mensajeLimite = signal(mensajeLimiteDiario());
  readonly mensajeLimite = this._mensajeLimite.asReadonly();

  private finEn = 0;
  private reloj: ReturnType<typeof setInterval> | null = null;
  private wakeLock: SenalDespierta | null = null;
  /** La sesión consume cupo diario recién con su primer clip: abrirla y abandonarla no gasta intentos. */
  private sesionRegistrada = false;

  private readonly alCambiarVisibilidad = (): void => {
    // Oculto: pausa (nunca se graba en segundo plano). Visible: reanuda la sesión que quedó pausada.
    if (document.visibilityState === 'hidden') this.pausar('background');
    else this.reanudar();
  };
  private readonly alSalir = (): void => this.pausar('abandono');

  constructor() {
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    globalThis.addEventListener?.('pagehide', this.alSalir);
    inject(DestroyRef).onDestroy(() => this.limpiar());
  }

  /** Inicia una sesión si queda cupo diario; si no, deja `limiteDiario` en true y no arranca. */
  iniciar(): void {
    if (this._estado() === 'vigilando' || this._estado() === 'pausada') return;
    if (!puedeIniciarSesion(this.almacen)) {
      this._limiteDiario.set(true);
      this._estado.set('inactiva');
      return;
    }
    this._limiteDiario.set(false);
    this._clipsSesion.set(0);
    this.sesionRegistrada = false;
    this._motivoFin.set(null);
    this._aviso.set(null);
    this._restanteMs.set(DURACION_SESION_MS);
    this.finEn = Date.now() + DURACION_SESION_MS;
    this._estado.set('vigilando');
    this.arrancarReloj();
    void this.pedirWakeLock();
  }

  /** Pausa una sesión activa (al salir de la app); conserva el tiempo restante y el conteo. */
  pausar(_motivo: MotivoPausa = 'background'): void {
    if (this._estado() !== 'vigilando') return;
    this._restanteMs.set(Math.max(0, this.finEn - Date.now()));
    this.detenerReloj();
    this._estado.set('pausada');
    this._aviso.set(AVISO_PAUSA);
    void this.liberarWakeLock();
  }

  /** Reanuda una sesión pausada sin resetear el conteo ni el tiempo consumido. */
  reanudar(): void {
    if (this._estado() !== 'pausada') return;
    if (this._restanteMs() <= 0) {
      this.finalizar('tiempo');
      return;
    }
    this.finEn = Date.now() + this._restanteMs();
    this._aviso.set(null);
    this._estado.set('vigilando');
    this.arrancarReloj();
    void this.pedirWakeLock();
  }

  /** Cierra la sesión con su motivo; idempotente. */
  finalizar(motivo: MotivoFinVigilancia): void {
    if (this._estado() === 'finalizada') return;
    this.detenerReloj();
    void this.liberarWakeLock();
    this._motivoFin.set(motivo);
    this._estado.set('finalizada');
  }

  /** Suma una captura a la sesión; a la tercera, la termina. Registra la sesión al primer clip. */
  registrarClip(): void {
    if (this._estado() !== 'vigilando' && this._estado() !== 'pausada') return;
    if (!this.sesionRegistrada) {
      registrarSesion(this.almacen);
      this.sesionRegistrada = true;
    }
    const total = this._clipsSesion() + 1;
    this._clipsSesion.set(total);
    registrarClips(1, this.almacen);
    if (total >= MAX_CLIPS_SESION) this.finalizar('tres_clips');
  }

  private arrancarReloj(): void {
    this.detenerReloj();
    this.reloj = setInterval(() => this.tick(), 1000);
  }

  private tick(): void {
    const restante = Math.max(0, this.finEn - Date.now());
    this._restanteMs.set(restante);
    if (restante <= 0) this.finalizar('tiempo');
  }

  private detenerReloj(): void {
    if (this.reloj !== null) {
      clearInterval(this.reloj);
      this.reloj = null;
    }
  }

  private async pedirWakeLock(): Promise<void> {
    try {
      const navegador = globalThis.navigator as unknown as { wakeLock?: WakeLockNavegador } | undefined;
      this.wakeLock = (await navegador?.wakeLock?.request('screen')) ?? null;
    } catch {
      this.wakeLock = null;
    }
  }

  private async liberarWakeLock(): Promise<void> {
    const wakeLock = this.wakeLock;
    this.wakeLock = null;
    try {
      await wakeLock?.liberar();
    } catch {
      /* sin señal que liberar */
    }
  }

  private limpiar(): void {
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
    globalThis.removeEventListener?.('pagehide', this.alSalir);
    this.detenerReloj();
    void this.liberarWakeLock();
  }
}
