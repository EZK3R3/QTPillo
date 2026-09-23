import { DestroyRef, Injectable, InjectionToken, inject, isDevMode, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

import { ENTORNO_PWA } from './entorno-pwa';
import { INTERVALO_COMPROBACION_MS, debeComprobarVersion } from './instalacion.logica';

/** `isDevMode()` detrás de un token: las pruebas simulan producción. */
export const MODO_DESARROLLO_PWA = new InjectionToken<boolean>('MODO_DESARROLLO_PWA', {
  providedIn: 'root',
  factory: () => isDevMode(),
});

/**
 * Actualización del service worker con confirmación (DA-46). Nunca recarga sola: una recarga
 * automática perdería la captura en curso o una escritura de la cola offline. Con `VERSION_READY`
 * enciende `nuevaVersion`; la persona decide «Actualizar ahora» (`activateUpdate()` + recarga) o
 * «Después» (oculto hasta la siguiente versión). Comprueba cada 6 h y al volver a primer plano si
 * pasaron 6 h desde la última comprobación. Sin service worker (desarrollo) no hace nada.
 */
@Injectable({ providedIn: 'root' })
export class ActualizacionPwaService {
  private readonly sw = inject(SwUpdate);
  private readonly entorno = inject(ENTORNO_PWA);
  private readonly desarrollo = inject(MODO_DESARROLLO_PWA);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _nuevaVersion = signal(false);
  private readonly _aplicando = signal(false);
  readonly nuevaVersion = this._nuevaVersion.asReadonly();
  readonly aplicando = this._aplicando.asReadonly();

  private iniciado = false;
  private avisoFallo = false;
  private ultimaComprobacion: number | null = null;

  /** Activo solo con el service worker registrado y fuera de desarrollo. */
  get activo(): boolean {
    return this.sw.isEnabled && !this.desarrollo;
  }

  iniciar(): void {
    if (this.iniciado || !this.activo) return;
    this.iniciado = true;
    // La primera comprobación la hace el propio service worker al registrarse.
    this.ultimaComprobacion = this.entorno.ahora();

    const sub = this.sw.versionUpdates.subscribe((evento) => {
      if (evento.type === 'VERSION_READY') this._nuevaVersion.set(true);
      else if (evento.type === 'VERSION_INSTALLATION_FAILED' && !this.avisoFallo) {
        this.avisoFallo = true;
        console.warn('QTPillo: no se pudo instalar la versión nueva de la app; se reintentará más tarde.');
      }
    });

    const ventana = this.entorno.ventana;
    const intervalo = ventana?.setInterval(() => this.comprobar(), INTERVALO_COMPROBACION_MS);
    const documento = ventana?.document;
    const alVolver = () => {
      if (documento?.visibilityState === 'visible') this.comprobarSiToca();
    };
    documento?.addEventListener('visibilitychange', alVolver);

    this.destroyRef.onDestroy(() => {
      sub.unsubscribe();
      if (intervalo !== undefined) ventana?.clearInterval(intervalo);
      documento?.removeEventListener('visibilitychange', alVolver);
    });
  }

  /** Pregunta al servidor por una versión nueva (errores de red: silencio, se reintenta). */
  async comprobar(): Promise<void> {
    if (!this.activo) return;
    this.ultimaComprobacion = this.entorno.ahora();
    try {
      await this.sw.checkForUpdate();
    } catch {
      /* sin red o servidor caído: la próxima comprobación lo reintenta */
    }
  }

  comprobarSiToca(): void {
    if (debeComprobarVersion(this.ultimaComprobacion, this.entorno.ahora())) void this.comprobar();
  }

  /**
   * «Actualizar ahora»: activa la versión descargada y recarga. Si activar falla, recarga igual. Si la recarga no
   * llega a pedirse (sin ventana, o `location.reload` lanza), el botón vuelve a estar disponible en lugar de quedarse
   * «Actualizando…» para siempre.
   */
  async aplicar(): Promise<void> {
    if (this._aplicando()) return;
    this._aplicando.set(true);
    try {
      await this.sw.activateUpdate();
    } catch {
      /* la recarga carga la versión que el service worker tenga lista */
    }
    try {
      if (this.entorno.recargar()) return;
    } catch {
      /* sin recarga posible: el botón vuelve a estar disponible */
    }
    this._aplicando.set(false);
  }

  /** «Después»: oculto hasta la siguiente `VERSION_READY`. */
  posponer(): void {
    this._nuevaVersion.set(false);
  }
}
