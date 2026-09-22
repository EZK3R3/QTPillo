import type { User } from '@supabase/supabase-js';

import { ROLES_BACKOFFICE, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { traducirErrorAcceso, type CodigoErrorAcceso } from '../acceso/acceso.logica';

/** Estados de `/mi-cuenta` (DA-18), leídos de la sesión persistida sin crear ninguna. */
export type EstadoCuenta = 'sin_sesion' | 'anonima' | 'pendiente_confirmacion' | 'con_correo' | 'personal';

export type UsuarioCuenta = Pick<User, 'is_anonymous' | 'email' | 'new_email'>;

export const DESCRIPCION_CUENTA: Readonly<Record<EstadoCuenta, string>> = {
  sin_sesion:
    'En este dispositivo no hay una sesión. La sesión anónima se crea al abrir «Reportar» o «Mis reportes», nunca al abrir esta pantalla.',
  anonima: 'Este dispositivo tiene una sesión anónima: tus reportes están ligados a él.',
  pendiente_confirmacion: 'Te falta confirmar el correo para que tus reportes queden guardados con él.',
  con_correo: 'Tus reportes están guardados con tu correo. Puedes verlos desde cualquier dispositivo.',
  personal: 'Tu sesión es del personal de validación o administración.',
};

/**
 * Estado de la cuenta a partir del usuario de Auth y del rol de `perfiles.rol`:
 * personal (validador o administrador con cuenta) → `personal`; anónimo con correo por confirmar
 * (`new_email`) → `pendiente_confirmacion`; anónimo → `anonima`; cuenta con correo → `con_correo`.
 */
export function estadoCuenta(usuario: UsuarioCuenta | null | undefined, rol: RolUsuario | null): EstadoCuenta {
  if (!usuario) return 'sin_sesion';
  const anonima = usuario.is_anonymous ?? true;
  if (!anonima && rol !== null && ROLES_BACKOFFICE.includes(rol)) return 'personal';
  if (anonima && usuario.new_email) return 'pendiente_confirmacion';
  if (anonima) return 'anonima';
  return 'con_correo';
}

/** `persona@example.com` → `p***a@example.com`; el dominio se conserva para que la persona lo reconozca. */
export function enmascararCorreo(correo: string | null | undefined): string {
  const [local = '', dominio = ''] = (correo ?? '').trim().split('@');
  if (!local || !dominio) return '***';
  const fin = local.length > 2 ? local.slice(-1) : '';
  return `${local.slice(0, 1)}***${fin}@${dominio}`;
}

/** `ACC-*` de acceso (incluidos los `CAP-*` del CAPTCHA que ya traduce `traducirErrorAcceso`) más los del código. */
export type CodigoErrorCuenta = CodigoErrorAcceso | 'ACC-CODIGO' | 'ACC-CODIGO-FORMATO';

export interface ErrorCuentaHumano {
  readonly codigo: CodigoErrorCuenta;
  readonly mensaje: string;
}

/** Resultado de pedir un enlace y un código: «enviado» (mensaje neutro) o un error que sí se puede decir. */
export type ResultadoEnvio =
  | { readonly tipo: 'enviado'; readonly mensaje: string }
  | { readonly tipo: 'error'; readonly codigo: CodigoErrorCuenta; readonly mensaje: string };

export type CodigoNormalizado = { readonly valido: true; readonly codigo: string } | { readonly valido: false; readonly error: ErrorCuentaHumano };

/** Mensaje único al pedir acceso (E7.3): igual exista o no una cuenta con ese correo. */
export const MENSAJE_ACCESO_CIUDADANO =
  'Si ese correo guarda tus reportes, te enviamos un enlace y un código para entrar. Puede tardar unos minutos.';
/**
 * Mensaje único al entrar o crear cuenta desde la portada (DA-46, E7.3): el mismo texto para una cuenta nueva, una
 * existente o el límite de envío de correos, así que no revela si el correo ya tenía cuenta.
 */
export const MENSAJE_ACCESO_PORTADA =
  'Listo. Si el correo está bien escrito, te llegará un enlace y un código de 6 dígitos para entrar; si es tu primera vez, así queda creada tu cuenta. Puede tardar unos minutos.';
/** Mensaje único al vincular (E7.3): igual si el correo ya tiene reportes de otra sesión. */
export const MENSAJE_VINCULAR =
  'Te enviamos un enlace y un código para confirmar el correo. Si no llega, puede que ese correo ya tenga reportes: entra con él.';
export const MENSAJE_CODIGO_INVALIDO = 'El código no es válido o venció. Pide uno nuevo.';
export const MENSAJE_CODIGO_FORMATO = 'El código tiene 6 dígitos. Revísalo e inténtalo de nuevo.';
export const MENSAJE_ENLACE_INVALIDO = 'El enlace no es válido o venció. Pide uno nuevo.';
export const TEXTO_ENLACE_O_CODIGO = 'Abre el enlace del correo o escribe el código de 6 dígitos';
/** Aviso tras confirmar el correo vinculado (mismo `uid`), en `/mi-cuenta`, `/mis-reportes` y `/mis-reportes/:id`. */
export const MENSAJE_CORREO_CONFIRMADO = 'Correo confirmado. Tus reportes ya están guardados con él.';

/** Foto mínima de la sesión para comparar un cambio con el siguiente: si ya es una cuenta con correo y su `uid`. */
export interface InstanteSesion {
  /** Sesión de una cuenta con correo confirmado (no anónima), sea ciudadana o del personal. */
  readonly conCuenta: boolean;
  readonly uid: string | null;
}

/**
 * `correo_confirmado`: la misma sesión (mismo `uid`) dejó de ser anónima, es decir, confirmó el correo vinculado.
 * `entro_con_cuenta`: aparece una sesión con cuenta distinta de la anterior (se entró con el correo o se restauró).
 */
export type TransicionCuenta = 'correo_confirmado' | 'entro_con_cuenta';

/**
 * Transición de la sesión hacia una cuenta con correo desde un estado sin ella (sin sesión, anónima o pendiente de
 * confirmar). Cualquier otro cambio es `null`: seguir con cuenta (p. ej. cuando llega el rol del personal), perderla
 * al cerrar sesión o pasar de una anónima a otra.
 */
export function transicionCuenta(anterior: InstanteSesion, actual: InstanteSesion): TransicionCuenta | null {
  if (anterior.conCuenta || !actual.conCuenta) return null;
  return anterior.uid !== null && anterior.uid === actual.uid ? 'correo_confirmado' : 'entro_con_cuenta';
}

/** Solo `^[0-9]{6}$` (tolerando espacios y guiones al escribirlo); si no, `ACC-CODIGO-FORMATO` sin llamar a Auth. */
export function normalizarCodigo(texto: string): CodigoNormalizado {
  const limpio = (texto ?? '').replace(/[\s-]/g, '');
  if (/^[0-9]{6}$/.test(limpio)) return { valido: true, codigo: limpio };
  return { valido: false, error: { codigo: 'ACC-CODIGO-FORMATO', mensaje: MENSAJE_CODIGO_FORMATO } };
}

function esErrorCuentaHumano(valor: unknown): valor is ErrorCuentaHumano {
  const e = valor as { codigo?: unknown; mensaje?: unknown } | null;
  return typeof e?.codigo === 'string' && /^(ACC|CAP)-/.test(e.codigo) && typeof e.mensaje === 'string';
}

/**
 * Resultado de `signInWithOtp` o `updateUser`: sin error, credenciales, cuenta inexistente, correo existente o límite
 * de envío de correos → el mismo mensaje neutro (E7.3); red, configuración, CAPTCHA y desconocido → su mensaje.
 * Auth solo envía correo (y solo entonces aplica su límite de envío) cuando la cuenta existe al entrar, o cuando el
 * correo está libre al vincular: decir «límite» revelaría la cuenta. El texto neutro ya advierte que puede tardar.
 */
export function resultadoAcceso(error: unknown, neutro: string = MENSAJE_ACCESO_CIUDADANO): ResultadoEnvio {
  if (error === null || error === undefined) return { tipo: 'enviado', mensaje: neutro };
  if (esErrorCuentaHumano(error)) return { tipo: 'error', codigo: error.codigo, mensaje: error.mensaje };
  const traducido = traducirErrorAcceso(error);
  switch (traducido.codigo) {
    case 'ACC-CREDENCIALES':
    case 'ACC-LIMITE':
      return { tipo: 'enviado', mensaje: neutro };
    default:
      return { tipo: 'error', codigo: traducido.codigo, mensaje: traducido.mensaje };
  }
}

/**
 * Error de `verifyOtp`: código inválido, vencido o de una cuenta inexistente → el mismo mensaje (`ACC-CODIGO`);
 * límite, red, configuración, CAPTCHA y desconocido → su mensaje.
 */
export function resultadoCodigo(error: unknown): ErrorCuentaHumano {
  if (esErrorCuentaHumano(error)) return error;
  const traducido = traducirErrorAcceso(error);
  if (traducido.codigo === 'ACC-CREDENCIALES') return { codigo: 'ACC-CODIGO', mensaje: MENSAJE_CODIGO_INVALIDO };
  return traducido;
}

/**
 * Error que Auth deja en el fragmento al volver de un enlace vencido o ya usado
 * (`#error=access_denied&error_code=otp_expired&error_description=…`). Sin `error` → `null`.
 */
export function errorDeEnlace(hash: string): ErrorCuentaHumano | null {
  const parametros = new URLSearchParams((hash ?? '').replace(/^#/, ''));
  const error = parametros.get('error') ?? parametros.get('error_code');
  if (!error) return null;
  const codigo = parametros.get('error_code') ?? '';
  const descripcion = parametros.get('error_description') ?? '';
  if (/otp_expired|access_denied/.test(codigo) || /invalid|expired/i.test(descripcion) || error === 'access_denied') {
    return { codigo: 'ACC-CODIGO', mensaje: MENSAJE_ENLACE_INVALIDO };
  }
  return { codigo: 'ACC-DESC', mensaje: 'No pudimos completar el acceso desde el enlace. Pide uno nuevo.' };
}

/** true si el fragmento trae una sesión del enlace mágico (flujo implícito). */
export function traeSesionEnlace(hash: string): boolean {
  return /(^#|&)access_token=/.test(hash ?? '');
}
