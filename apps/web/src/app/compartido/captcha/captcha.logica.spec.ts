import {
  ErrorCaptcha,
  MENSAJES_CAPTCHA,
  ORIGENES_CAPTCHA,
  URL_SCRIPT_TURNSTILE,
  captchaConfigurado,
  opcionesCaptcha,
  requiereCaptcha,
  traducirErrorCaptcha,
} from './captcha.logica';

/** DA-19 — lógica pura del CAPTCHA: orígenes de la CSP, configuración, política por acción y errores `CAP-*`. */

describe('ORIGENES_CAPTCHA y script de Turnstile', () => {
  it('coincide con la copia de scripts/generar-environment.mjs y el script sale de ese origen', () => {
    expect(ORIGENES_CAPTCHA).toEqual({ turnstile: ['https://challenges.cloudflare.com'] });
    expect(URL_SCRIPT_TURNSTILE).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    expect(URL_SCRIPT_TURNSTILE.startsWith(ORIGENES_CAPTCHA.turnstile[0] ?? '')).toBe(true);
    expect(URL_SCRIPT_TURNSTILE.startsWith('https://')).toBe(true);
  });
});

describe('captchaConfigurado', () => {
  it('exige proveedor turnstile y clave no vacía a la vez', () => {
    expect(captchaConfigurado({ captchaProveedor: '', captchaSiteKey: '' })).toBe(false);
    expect(captchaConfigurado({ captchaProveedor: 'turnstile', captchaSiteKey: '' })).toBe(false);
    expect(captchaConfigurado({ captchaProveedor: '', captchaSiteKey: '1x00000000000000000000AA' })).toBe(false);
    expect(captchaConfigurado({ captchaProveedor: 'turnstile', captchaSiteKey: '1x00000000000000000000AA' })).toBe(true);
  });
});

describe('opcionesCaptcha', () => {
  it('con token devuelve { captchaToken }; sin token, un objeto vacío (Auth sin el campo)', () => {
    expect(opcionesCaptcha('tok-1')).toEqual({ captchaToken: 'tok-1' });
    expect(opcionesCaptcha(null)).toEqual({});
    expect(opcionesCaptcha(undefined)).toEqual({});
    expect(opcionesCaptcha('')).toEqual({});
  });
});

describe('requiereCaptcha (política por acción, E8.2)', () => {
  it('con el puerto inactivo nunca pide token', () => {
    for (const accion of ['anonimo', 'otp', 'verificar', 'contrasena'] as const) {
      expect(requiereCaptcha(accion, { activo: false, tieneSesion: false })).toBe(false);
      expect(requiereCaptcha(accion, { activo: false, tieneSesion: true })).toBe(false);
    }
  });

  it('activo: anonimo solo sin sesión persistida; contrasena, otp y verificar siempre', () => {
    expect(requiereCaptcha('anonimo', { activo: true, tieneSesion: false })).toBe(true);
    expect(requiereCaptcha('anonimo', { activo: true, tieneSesion: true })).toBe(false);
    for (const accion of ['otp', 'verificar', 'contrasena'] as const) {
      expect(requiereCaptcha(accion, { activo: true, tieneSesion: false })).toBe(true);
      expect(requiereCaptcha(accion, { activo: true, tieneSesion: true })).toBe(true);
    }
  });
});

describe('ErrorCaptcha y traducirErrorCaptcha', () => {
  it('cada código tiene mensaje humano sin jerga y el error lo expone', () => {
    for (const codigo of ['CAP-CARGA', 'CAP-FALLO', 'CAP-RECHAZADO'] as const) {
      const error = new ErrorCaptcha(codigo);
      expect(error.codigo).toBe(codigo);
      expect(error.message).toBe(codigo);
      expect(error.name).toBe('ErrorCaptcha');
      expect(error.mensajeHumano).toBe(MENSAJES_CAPTCHA[codigo]);
      expect(error.mensajeHumano).not.toMatch(/turnstile|cloudflare|token/i);
    }
  });

  it('devuelve el propio ErrorCaptcha y reconoce objetos con codigo CAP-*', () => {
    const propio = new ErrorCaptcha('CAP-CARGA');
    expect(traducirErrorCaptcha(propio)).toBe(propio);
    expect(traducirErrorCaptcha({ codigo: 'CAP-FALLO', mensaje: 'x' })?.codigo).toBe('CAP-FALLO');
  });

  it('el rechazo de Auth (captcha_failed) es CAP-RECHAZADO', () => {
    expect(traducirErrorCaptcha({ code: 'captcha_failed', message: 'captcha protection: request disallowed', status: 400 })?.codigo).toBe('CAP-RECHAZADO');
    expect(traducirErrorCaptcha({ message: 'captcha verification process failed', status: 500 })?.codigo).toBe('CAP-RECHAZADO');
  });

  it('cualquier otro error (o nada) devuelve null para que lo traduzca Auth/acceso', () => {
    expect(traducirErrorCaptcha(null)).toBeNull();
    expect(traducirErrorCaptcha(undefined)).toBeNull();
    expect(traducirErrorCaptcha({ codigo: 'ACC-RED' })).toBeNull();
    expect(traducirErrorCaptcha({ code: 'invalid_credentials', message: 'Invalid login credentials', status: 400 })).toBeNull();
    expect(traducirErrorCaptcha(new TypeError('Failed to fetch'))).toBeNull();
  });
});
