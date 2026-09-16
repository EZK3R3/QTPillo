import { DOCUMENT } from '@angular/common';
import { Injectable, InjectionToken, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { ErrorCaptcha, URL_SCRIPT_TURNSTILE } from './captcha.logica';
import type { AccionCaptcha, PuertoCaptcha } from './puerto-captcha';

/** Subconjunto de la API de Turnstile que usa el adaptador (`window.turnstile` tras cargar el script). */
export interface OpcionesRenderTurnstile {
  readonly sitekey: string;
  readonly action?: string;
  readonly appearance?: 'always' | 'execute' | 'interaction-only';
  readonly callback?: (token: string) => void;
  readonly 'error-callback'?: (codigo: string) => boolean | void;
  readonly 'expired-callback'?: () => void;
  readonly 'timeout-callback'?: () => void;
}

export interface ApiTurnstile {
  render(contenedor: HTMLElement | string, opciones: OpcionesRenderTurnstile): string | undefined | null;
  remove(widgetId: string): void;
  reset(widgetId?: string): void;
}

type VentanaTurnstile = Window & { turnstile?: ApiTurnstile };

/** Clave pública del sitio (`PUBLIC_CAPTCHA_SITE_KEY`); las pruebas la sustituyen. */
export const CLAVE_SITIO_CAPTCHA = new InjectionToken<string>('CLAVE_SITIO_CAPTCHA', {
  providedIn: 'root',
  factory: () => environment.captchaSiteKey,
});

/** Espera máxima para que el script del proveedor cargue antes de `CAP-CARGA`. */
export const TIEMPO_CARGA_CAPTCHA_MS = new InjectionToken<number>('TIEMPO_CARGA_CAPTCHA_MS', {
  providedIn: 'root',
  factory: () => 15_000,
});

/**
 * Adaptador de Cloudflare Turnstile (DA-19). La factoría de `PUERTO_CAPTCHA` solo lo instancia con proveedor
 * y clave; el script `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` se añade al DOM
 * la primera vez que una pantalla pide un token (nunca al arrancar) y una sola vez. Cada `obtenerToken`
 * renderiza el widget en el contenedor con la acción, `appearance: 'interaction-only'` y resuelve el token
 * de un solo uso; el widget se retira en cuanto lo entrega. 15 s sin script → `CAP-CARGA`; fallo, vencimiento
 * o tiempo agotado del widget → `CAP-FALLO`.
 */
@Injectable({ providedIn: 'root' })
export class CaptchaTurnstileAdapter implements PuertoCaptcha {
  readonly activo = true;

  private readonly documento = inject(DOCUMENT);
  private readonly siteKey = inject(CLAVE_SITIO_CAPTCHA);
  private readonly tiempoCarga = inject(TIEMPO_CARGA_CAPTCHA_MS);
  private api: Promise<ApiTurnstile> | null = null;
  private widgetId: string | null = null;

  async obtenerToken(accion: AccionCaptcha, contenedor: HTMLElement): Promise<string | null> {
    const api = await this.cargar();
    this.reiniciar();
    return new Promise<string>((resolver, rechazar) => {
      let cerrado = false;
      const terminar = (fin: () => void) => {
        if (cerrado) return;
        cerrado = true;
        fin();
      };
      const fallar = () => terminar(() => rechazar(new ErrorCaptcha('CAP-FALLO')));
      const id = api.render(contenedor, {
        sitekey: this.siteKey,
        action: accion,
        appearance: 'interaction-only',
        callback: (token) =>
          terminar(() => {
            resolver(token);
            // El token sirve una sola vez: el widget ya no hace falta (fuera del callback del proveedor).
            setTimeout(() => this.reiniciar(), 0);
          }),
        'error-callback': () => {
          fallar();
          return true;
        },
        'expired-callback': fallar,
        'timeout-callback': fallar,
      });
      if (id === undefined || id === null) fallar();
      else this.widgetId = id;
    });
  }

  reiniciar(): void {
    const api = this.ventana()?.turnstile;
    if (this.widgetId !== null && api) {
      try {
        api.remove(this.widgetId);
      } catch {
        /* el widget ya no existe */
      }
    }
    this.widgetId = null;
  }

  private ventana(): VentanaTurnstile | null {
    return this.documento.defaultView as VentanaTurnstile | null;
  }

  /** Carga el script una sola vez; si falla o tarda más de `tiempoCarga`, la siguiente llamada lo reintenta. */
  private cargar(): Promise<ApiTurnstile> {
    this.api ??= new Promise<ApiTurnstile>((resolver, rechazar) => {
      const existente = this.ventana()?.turnstile;
      if (existente) {
        resolver(existente);
        return;
      }
      const script = this.documento.createElement('script');
      let temporizador: ReturnType<typeof setTimeout> | null = null;
      const fallarCarga = () => {
        if (temporizador !== null) clearTimeout(temporizador);
        this.api = null;
        script.remove();
        rechazar(new ErrorCaptcha('CAP-CARGA'));
      };
      temporizador = setTimeout(fallarCarga, this.tiempoCarga);
      script.src = URL_SCRIPT_TURNSTILE;
      script.async = true;
      script.defer = true;
      script.addEventListener('load', () => {
        const api = this.ventana()?.turnstile;
        if (!api) {
          fallarCarga();
          return;
        }
        if (temporizador !== null) clearTimeout(temporizador);
        resolver(api);
      });
      script.addEventListener('error', fallarCarga);
      this.documento.head.append(script);
    });
    return this.api;
  }
}
