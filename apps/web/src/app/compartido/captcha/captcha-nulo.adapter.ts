import { Injectable } from '@angular/core';

import type { PuertoCaptcha } from './puerto-captcha';

/**
 * Adaptador nulo del CAPTCHA (DA-19): es el que rige mientras `PUBLIC_CAPTCHA_SITE_KEY` está vacía.
 * No toca el DOM, no carga ningún script ni abre red; `obtenerToken` resuelve `null` y las llamadas a
 * Auth salen sin `captchaToken`.
 */
@Injectable({ providedIn: 'root' })
export class CaptchaNuloAdapter implements PuertoCaptcha {
  readonly activo = false;

  async obtenerToken(): Promise<string | null> {
    return null;
  }

  reiniciar(): void {
    /* sin widget no hay nada que reiniciar */
  }
}
