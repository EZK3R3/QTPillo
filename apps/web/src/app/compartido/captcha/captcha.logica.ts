import type { Environment } from '../../../environments/environment.tipo';
import type { AccionCaptcha } from './puerto-captcha';

/**
 * Orígenes que cada proveedor de CAPTCHA necesita en `script-src` y `frame-src` de la CSP (DA-19).
 * Copia verificada de `scripts/generar-environment.mjs` (`ORIGENES_CAPTCHA`): si cambia allí, cambia aquí y
 * `scripts.test.mjs` lo comprueba. Sin clave, `src/index.html` no lleva ninguno de estos orígenes.
 */
export const ORIGENES_CAPTCHA: Readonly<Record<'turnstile', readonly string[]>> = {
  turnstile: ['https://challenges.cloudflare.com'],
};

/** Script de Turnstile en modo explícito: se carga por DOM solo cuando hay proveedor y clave (E8.1). */
export const URL_SCRIPT_TURNSTILE = `${ORIGENES_CAPTCHA.turnstile[0]}/turnstile/v0/api.js?render=explicit`;

export type CodigoErrorCaptcha = 'CAP-CARGA' | 'CAP-FALLO' | 'CAP-RECHAZADO';

export const MENSAJES_CAPTCHA: Readonly<Record<CodigoErrorCaptcha, string>> = {
  'CAP-CARGA': 'No pudimos cargar la verificación de seguridad. Revisa tu conexión e inténtalo de nuevo.',
  'CAP-FALLO': 'La verificación de seguridad no se completó. Inténtalo de nuevo.',
  'CAP-RECHAZADO': 'El servidor no aceptó la verificación de seguridad. Inténtalo de nuevo.',
};

const CODIGOS_CAPTCHA: readonly string[] = Object.keys(MENSAJES_CAPTCHA);

/** Error del CAPTCHA con código corto y mensaje humano; las pantallas lo muestran tal cual. */
export class ErrorCaptcha extends Error {
  readonly mensajeHumano: string;

  constructor(readonly codigo: CodigoErrorCaptcha) {
    super(codigo);
    this.name = 'ErrorCaptcha';
    this.mensajeHumano = MENSAJES_CAPTCHA[codigo];
  }
}

/** true cuando el entorno declara proveedor y clave pública del sitio (variables neutrales `PUBLIC_CAPTCHA_*`). */
export function captchaConfigurado(configuracion: Pick<Environment, 'captchaProveedor' | 'captchaSiteKey'>): boolean {
  return configuracion.captchaProveedor === 'turnstile' && configuracion.captchaSiteKey.length > 0;
}

/** Opciones de Auth con el token: `{ captchaToken }` si hay token, `{}` si el puerto está inactivo. */
export function opcionesCaptcha(token: string | null | undefined): { captchaToken: string } | Record<never, never> {
  return token ? { captchaToken: token } : {};
}

/**
 * Política por acción (E8.2): con el puerto activo, `contrasena`, `otp` y `verificar` siempre llevan token;
 * `anonimo` solo cuando no hay sesión persistida (una sesión ya creada no vuelve a pedir el CAPTCHA).
 */
export function requiereCaptcha(accion: AccionCaptcha, contexto: { activo: boolean; tieneSesion: boolean }): boolean {
  if (!contexto.activo) return false;
  return accion === 'anonimo' ? !contexto.tieneSesion : true;
}

function esCodigoCaptcha(valor: unknown): valor is CodigoErrorCaptcha {
  return typeof valor === 'string' && CODIGOS_CAPTCHA.includes(valor);
}

/**
 * Reconoce un error del CAPTCHA: los propios (`ErrorCaptcha` o `{ codigo: 'CAP-*' }`) y el rechazo de Auth
 * (`captcha_failed`) → `CAP-RECHAZADO`. Cualquier otro error devuelve `null` para que lo traduzca quien
 * corresponda (p. ej. los traductores de `funcionalidades/credenciales/credenciales.logica.ts`).
 */
export function traducirErrorCaptcha(error: unknown): ErrorCaptcha | null {
  if (error instanceof ErrorCaptcha) return error;
  const e = (error ?? {}) as { codigo?: unknown; code?: unknown; message?: unknown };
  if (esCodigoCaptcha(e.codigo)) return new ErrorCaptcha(e.codigo);
  const code = typeof e.code === 'string' ? e.code : '';
  const mensaje = typeof e.message === 'string' ? e.message : '';
  if (code === 'captcha_failed' || /captcha/i.test(mensaje)) return new ErrorCaptcha('CAP-RECHAZADO');
  return null;
}
