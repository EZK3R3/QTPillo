import { InjectionToken, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import type { Environment } from '../../../environments/environment.tipo';
import { CaptchaNuloAdapter } from './captcha-nulo.adapter';
import { CaptchaTurnstileAdapter } from './captcha-turnstile.adapter';
import { captchaConfigurado } from './captcha.logica';

export { captchaConfigurado } from './captcha.logica';

/** Para qué se pide el token; el proveedor lo recibe como `action` y Auth lo verifica. */
export type AccionCaptcha = 'anonimo' | 'otp' | 'verificar' | 'contrasena';

/**
 * Puerto del CAPTCHA (DA-19). Las pantallas que crean sesión o entran piden un token por aquí y lo pasan a
 * `SesionService`; nunca hablan con el proveedor. `activo = false` significa «no mostrar widget ni enviar token».
 */
export interface PuertoCaptcha {
  readonly activo: boolean;
  /** Token de un solo uso, o `null` si el puerto no está activo. `contenedor` es donde el proveedor pinta el widget. */
  obtenerToken(accion: AccionCaptcha, contenedor: HTMLElement): Promise<string | null>;
  /** Invalida el widget tras usar un token (cada token sirve una sola vez). */
  reiniciar(): void;
}

/**
 * Elige el adaptador: Turnstile solo con proveedor `turnstile` y clave (`captchaConfigurado`); en cualquier otro
 * caso el nulo, que no carga script ni widget (E8.1). Pura para poder probar las dos ramas sin tocar el entorno.
 */
export function elegirPuertoCaptcha<T>(
  configuracion: Pick<Environment, 'captchaProveedor' | 'captchaSiteKey'>,
  adaptadores: { readonly turnstile: () => T; readonly nulo: () => T },
): T {
  return captchaConfigurado(configuracion) ? adaptadores.turnstile() : adaptadores.nulo();
}

export const PUERTO_CAPTCHA = new InjectionToken<PuertoCaptcha>('PUERTO_CAPTCHA', {
  providedIn: 'root',
  factory: () =>
    elegirPuertoCaptcha<PuertoCaptcha>(environment, {
      turnstile: () => inject(CaptchaTurnstileAdapter),
      nulo: () => inject(CaptchaNuloAdapter),
    }),
});
