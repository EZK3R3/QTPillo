import { traducirErrorCaptcha, type CodigoErrorCaptcha } from '../../compartido/captcha/captcha.logica';

/** Destino por defecto tras entrar. */
export const DESTINO_POR_DEFECTO = '/backoffice';

/** Mensaje único del enlace mágico: igual exista o no la cuenta. */
export const MENSAJE_ENLACE_ENVIADO =
  'Si el correo tiene acceso al backoffice, te enviamos un enlace para entrar. Revisa tu bandeja de entrada.';

export type CodigoErrorAcceso =
  | 'ACC-DATOS'
  | 'ACC-CREDENCIALES'
  | 'ACC-LIMITE'
  | 'ACC-RED'
  | 'ACC-CONFIG'
  | 'ACC-DESC'
  | 'ACC-TRASPASO'
  | CodigoErrorCaptcha;

export interface ErrorAccesoHumano {
  readonly codigo: CodigoErrorAcceso;
  readonly mensaje: string;
}

/**
 * Traspaso de sesión rechazado (DA-39): el acceso desde el portal venció (más de 120 s), llegó incompleto o Auth
 * no aceptó el token (ya usado o revocado). No dice cuál: la persona solo necesita entrar de nuevo.
 */
export const ERROR_TRASPASO: ErrorAccesoHumano = {
  codigo: 'ACC-TRASPASO',
  mensaje: 'No pudimos continuar tu sesión desde el portal: el acceso venció o ya se usó. Entra de nuevo con tu correo.',
};

/**
 * `volver` solo acepta rutas internas de la app: empieza por una sola `/`, sin esquema, sin
 * barra invertida, sin caracteres de control y sin volver a `/entrar`. Cualquier otra cosa → defecto.
 * Evita la redirección abierta a un dominio ajeno.
 */
export function destinoSeguro(volver: string | null | undefined, porDefecto = DESTINO_POR_DEFECTO): string {
  const valor = (volver ?? '').trim();
  if (!valor.startsWith('/') || valor.startsWith('//') || valor.includes('\\')) return porDefecto;
  for (let i = 0; i < valor.length; i++) {
    const codigo = valor.charCodeAt(i);
    if (codigo < 32 || codigo === 127) return porDefecto;
  }
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(valor)) return porDefecto;
  if (valor === '/entrar' || valor.startsWith('/entrar?') || valor.startsWith('/entrar/')) return porDefecto;
  return valor;
}

export function correoValido(correo: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim());
}

/**
 * Traduce un error de Supabase Auth a un mensaje humano con código corto. Credenciales inválidas,
 * correo sin confirmar, código vencido o usuario inexistente dan el MISMO mensaje: no se revela si la
 * cuenta existe. Un error del CAPTCHA (propio o `captcha_failed` de Auth) conserva su código `CAP-*`.
 */
export function traducirErrorAcceso(error: unknown): ErrorAccesoHumano {
  const captcha = traducirErrorCaptcha(error);
  if (captcha) return { codigo: captcha.codigo, mensaje: captcha.mensajeHumano };

  const e = (error ?? {}) as { message?: unknown; status?: unknown; code?: unknown; name?: unknown };
  const mensaje = typeof e.message === 'string' ? e.message : '';
  const codigo = typeof e.code === 'string' ? e.code : '';
  const estado = typeof e.status === 'number' ? e.status : 0;

  if (e.name === 'AuthRetryableFetchError' || /failed to fetch|networkerror|network request failed/i.test(mensaje)) {
    return { codigo: 'ACC-RED', mensaje: 'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.' };
  }
  if (estado === 429 || /rate_limit/.test(codigo) || /rate limit/i.test(mensaje)) {
    return { codigo: 'ACC-LIMITE', mensaje: 'Demasiados intentos seguidos. Espera un momento antes de volver a intentarlo.' };
  }
  if (
    [400, 401, 403, 404, 422].includes(estado) ||
    /invalid_credentials|email_not_confirmed|user_not_found|otp_disabled|otp_expired|signup_disabled|email_exists/.test(codigo) ||
    /invalid login credentials|email not confirmed|signups not allowed|expired or is invalid/i.test(mensaje)
  ) {
    return { codigo: 'ACC-CREDENCIALES', mensaje: 'No pudimos entrar con esos datos. Revisa el correo y la contraseña.' };
  }
  return { codigo: 'ACC-DESC', mensaje: 'No pudimos iniciar la sesión. Inténtalo de nuevo; si persiste, informa el código.' };
}
