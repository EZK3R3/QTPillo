import type { User } from '@supabase/supabase-js';

import { ROLES_BACKOFFICE, type AceptacionCuenta, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { VERSION_POLITICA_PRIVACIDAD } from '../../compartido/privacidad/privacidad.logica';
import { correoValido } from '../acceso/acceso.logica';
import type { CodigoErrorCredenciales } from '../credenciales/credenciales.logica';
import { VERSION_TERMINOS } from '../legal/contenido/version-terminos';

/*
 * Lógica pura de la cuenta ciudadana (DA-18, DA-76): estados de la sesión, textos de las pantallas de cuenta y
 * aceptación de los documentos al crear la cuenta. Lo común con las páginas de credenciales (código de 6 dígitos,
 * correo enmascarado y sus mensajes) vive en `credenciales/credenciales.logica.ts` y se reexporta aquí.
 */

export {
  MENSAJE_CODIGO_FORMATO,
  MENSAJE_CODIGO_INVALIDO,
  MENSAJE_ENLACE_INVALIDO,
  enmascararCorreo,
  normalizarCodigo,
  type CodigoNormalizado,
} from '../credenciales/credenciales.logica';

/** Estados de la cuenta, leídos de la sesión persistida sin crear ninguna. */
export type EstadoCuenta = 'sin_sesion' | 'anonima' | 'pendiente_confirmacion' | 'con_correo' | 'personal';

export type UsuarioCuenta = Pick<User, 'is_anonymous' | 'email' | 'new_email'>;

export const DESCRIPCION_CUENTA: Readonly<Record<EstadoCuenta, string>> = {
  sin_sesion:
    'No has iniciado sesión en este dispositivo. Puedes reportar sin cuenta: la sesión anónima se crea al abrir «Reportar» o «Mis reportes», nunca al abrir esta pantalla.',
  anonima: 'Este dispositivo tiene una sesión anónima: tus reportes están ligados a él.',
  pendiente_confirmacion: 'Te falta confirmar tu correo para terminar de crear tu cuenta.',
  con_correo: 'Tus reportes están guardados con tu cuenta. Entras con tu correo y tu contraseña desde cualquier dispositivo.',
  personal: 'Tu cuenta es del equipo de validación o de administración.',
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

// ── Errores ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Códigos que muestran las pantallas de cuenta: los `ACC-*` y `CAP-*` del mapa de errores de DA-76. */
export type CodigoErrorCuenta = CodigoErrorCredenciales;

export interface ErrorCuentaHumano {
  readonly codigo: CodigoErrorCuenta;
  readonly mensaje: string;
}

/** ACC-DATOS del campo de correo: vacío o sin la forma `nombre@dominio.tld`. */
export const MENSAJE_CORREO_INVALIDO = 'Escribe un correo válido, por ejemplo nombre@dominio.com.';

/** `null` si el correo tiene forma válida; si no, ACC-DATOS con `MENSAJE_CORREO_INVALIDO` (sin llamar a Auth). */
export function validarCorreo(correo: string | null | undefined): ErrorCuentaHumano | null {
  return correoValido(correo ?? '') ? null : { codigo: 'ACC-DATOS', mensaje: MENSAJE_CORREO_INVALIDO };
}

// ── Crear cuenta ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Modo de `/crear-cuenta` según la sesión con que se abre: sin sesión → `alta` (`signUp`); sesión anónima, también
 * con el correo por confirmar → `conversion` (la misma sesión pasa a ser la cuenta, con su `uid` y sus reportes);
 * cuenta con correo o del personal → `ya_tiene`.
 */
export type ModoCrearCuenta = 'alta' | 'conversion' | 'ya_tiene';

export function modoCrearCuenta(estado: EstadoCuenta): ModoCrearCuenta {
  switch (estado) {
    case 'sin_sesion':
      return 'alta';
    case 'anonima':
    case 'pendiente_confirmacion':
      return 'conversion';
    default:
      return 'ya_tiene';
  }
}

/**
 * Versiones de los Términos y de la Política vigentes, que la persona acepta al marcar la casilla de autorización.
 * `SesionService` las envía en `user_metadata` al crear la cuenta o al convertir la sesión anónima (DA-76, D10).
 */
export function aceptacionActual(): AceptacionCuenta {
  return { terminos_version: VERSION_TERMINOS, politica_version: VERSION_POLITICA_PRIVACIDAD };
}

/**
 * Aviso del último paso de `/crear-cuenta`. `alta`: la cuenta quedó creada. `conversion`: cuántos reportes de la sesión
 * anónima conserva la cuenta (`reportes`, de `v_mis_reportes`; `null` si no se pudo leer).
 */
export function textoCuentaLista(modo: Exclude<ModoCrearCuenta, 'ya_tiene'>, reportes: number | null): string {
  if (modo === 'alta') return 'Tu cuenta quedó creada. Desde ahora entras con tu correo y tu contraseña, en cualquier dispositivo.';
  if (reportes === null || !Number.isInteger(reportes) || reportes < 0) return 'Tus reportes quedaron guardados con tu cuenta.';
  if (reportes === 0) return 'Tu cuenta quedó creada. Los reportes que envíes desde ahora quedarán guardados con ella.';
  if (reportes === 1) return 'Tu reporte quedó guardado con tu cuenta.';
  return `Tus ${reportes} reportes quedaron guardados con tu cuenta.`;
}

/** Texto de la espera para pedir otro correo: vacío cuando ya se puede. */
export function textoEsperaReenvio(segundos: number): string {
  if (!Number.isFinite(segundos) || segundos <= 0) return '';
  return `Podrás pedir otro código en ${Math.ceil(segundos)} s.`;
}

// ── Invitación a crear cuenta (sesión anónima) ─────────────────────────────────────────────────────────────────

/** Título de `qx-invitacion-cuenta` con el número de reportes de la sesión anónima si se conoce. */
export function textoInvitacion(reportes: number | null | undefined): string {
  if (typeof reportes !== 'number' || !Number.isInteger(reportes) || reportes < 1) return 'Crea tu cuenta para conservar tus reportes';
  if (reportes === 1) return 'Crea tu cuenta para conservar tu reporte';
  return `Crea tu cuenta para conservar tus ${reportes} reportes`;
}

/** Cuerpo de la invitación: qué gana la persona. `/reportar` sigue sin pedir cuenta. */
export const TEXTO_INVITACION_CUENTA =
  'Hoy quedan ligados a este teléfono. Con una cuenta, que es opcional, entras con tu correo y una contraseña y los ves desde cualquier dispositivo, aunque borres los datos del navegador.';

// ── Código de 6 dígitos ────────────────────────────────────────────────────────────────────────────────────────

/** Ayuda del formulario del código: los correos traen el código y el enlace. */
export const TEXTO_ENLACE_O_CODIGO = 'Abre el enlace del correo o escribe el código de 6 dígitos';

/**
 * Aviso tras confirmar el correo de la conversión (mismo `uid`) desde otra pestaña, en `/mi-cuenta`, la portada,
 * `/mis-reportes` y `/mis-reportes/:id`.
 */
export const MENSAJE_CORREO_CONFIRMADO = 'Correo confirmado. Tus reportes ya están guardados con él.';

// ── Transición de la sesión ────────────────────────────────────────────────────────────────────────────────────

/** Foto mínima de la sesión para comparar un cambio con el siguiente: si ya es una cuenta con correo y su `uid`. */
export interface InstanteSesion {
  /** Sesión de una cuenta con correo confirmado (no anónima), sea ciudadana o del personal. */
  readonly conCuenta: boolean;
  readonly uid: string | null;
}

/**
 * `correo_confirmado`: la misma sesión (mismo `uid`) dejó de ser anónima, es decir, confirmó el correo de la conversión.
 * `entro_con_cuenta`: aparece una sesión con cuenta distinta de la anterior (alta confirmada, entrada o restauración).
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
