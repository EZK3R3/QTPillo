import { TestBed } from '@angular/core/testing';

import { CaptchaNuloAdapter } from './captcha-nulo.adapter';
import { CaptchaTurnstileAdapter } from './captcha-turnstile.adapter';
import { PUERTO_CAPTCHA, captchaConfigurado, elegirPuertoCaptcha } from './puerto-captcha';

describe('PUERTO_CAPTCHA (E8.1: sin clave no hay script ni widget)', () => {
  it('sin PUBLIC_CAPTCHA_SITE_KEY resuelve el adaptador nulo, inactivo y sin token', async () => {
    const puerto = TestBed.inject(PUERTO_CAPTCHA);
    expect(puerto).toBeInstanceOf(CaptchaNuloAdapter);
    expect(puerto.activo).toBe(false);
    const contenedor = document.createElement('div');
    document.body.append(contenedor);
    expect(await puerto.obtenerToken('anonimo', contenedor)).toBeNull();
    expect(() => puerto.reiniciar()).not.toThrow();
    expect(contenedor.childElementCount).toBe(0);
    expect(document.querySelectorAll('script[src*="challenges.cloudflare.com"]')).toHaveLength(0);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    contenedor.remove();
  });

  it('captchaConfigurado exige proveedor y clave a la vez', () => {
    expect(captchaConfigurado({ captchaProveedor: '', captchaSiteKey: '' })).toBe(false);
    expect(captchaConfigurado({ captchaProveedor: 'turnstile', captchaSiteKey: '' })).toBe(false);
    expect(captchaConfigurado({ captchaProveedor: '', captchaSiteKey: '1x00000000000000000000AA' })).toBe(false);
    expect(captchaConfigurado({ captchaProveedor: 'turnstile', captchaSiteKey: '1x00000000000000000000AA' })).toBe(true);
  });

  it('la factoría elige Turnstile solo con proveedor y clave; en cualquier otro caso, el nulo', () => {
    const adaptadores = { turnstile: () => 'turnstile' as const, nulo: () => 'nulo' as const };
    expect(elegirPuertoCaptcha({ captchaProveedor: 'turnstile', captchaSiteKey: '1x00000000000000000000AA' }, adaptadores)).toBe('turnstile');
    expect(elegirPuertoCaptcha({ captchaProveedor: 'turnstile', captchaSiteKey: '' }, adaptadores)).toBe('nulo');
    expect(elegirPuertoCaptcha({ captchaProveedor: '', captchaSiteKey: '1x00000000000000000000AA' }, adaptadores)).toBe('nulo');
    expect(elegirPuertoCaptcha({ captchaProveedor: '', captchaSiteKey: '' }, adaptadores)).toBe('nulo');
  });

  it('el adaptador de Turnstile existe en el inyector pero solo se instancia si la factoría lo elige', () => {
    // Con el entorno de pruebas (sin clave) el puerto es el nulo; crear el de Turnstile a mano tampoco toca el DOM.
    const turnstile = TestBed.inject(CaptchaTurnstileAdapter);
    expect(turnstile.activo).toBe(true);
    expect(document.querySelectorAll('script[src*="challenges.cloudflare.com"]')).toHaveLength(0);
  });
});
