import { traducirErrorCaptcha, type CodigoErrorCaptcha } from '../../compartido/captcha/captcha.logica';
import {
  ROLES_BACKOFFICE,
  type ResultadoComprobacionContrasena,
  type RolUsuario,
  type TipoEnlaceCorreo,
} from '../../compartido/clientes/sesion.service';
import type { Superficie } from '../../compartido/superficie/superficie';
import { correoValido, destinoSeguro } from '../acceso/acceso.logica';

/*
 * Lógica pura de las credenciales (DA-76): política de contraseña, enlaces de los correos de Auth, destinos tras
 * entrar, reemplazo de la sesión anónima, la contraseña que se asegura tras confirmar un alta, aviso de otra cuenta
 * abierta y traducción de los errores de Auth a códigos `ACC-*` y `CAP-*` que nunca revelan si una cuenta existe. Sin
 * Angular, sin `window` y sin reloj propio (`ahora` llega como argumento). La única carga diferida es la lista de
 * contraseñas comunes (`cargarContrasenasComunes`), que viaja en su propio chunk. La usan las páginas de
 * `credenciales/` (las tres superficies), las de `cuenta/` (portal) y `SesionService` (con `import()`).
 */

// ── Constantes ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Mínimo de caracteres (puntos de código Unicode, NIST SP 800-63B-4) de una contraseña nueva; Auth exige 8. */
export const LONGITUD_MINIMA_CONTRASENA = 8;
/** Máximo en bytes UTF-8: bcrypt, el algoritmo de Auth, usa 72 bytes y Auth rechaza una contraseña más larga. */
export const BYTES_MAXIMOS_CONTRASENA = 72;
/** Segundos entre dos envíos del mismo correo (`max_frequency` de Auth). */
export const ESPERA_REENVIO_S = 60;
/** Destino de la cuenta ciudadana cuando `volver` falta o no es seguro. */
export const DESTINO_CUENTA = '/mis-reportes';
/** Destino del personal en la superficie `backoffice` cuando `volver` falta o no es seguro. */
export const DESTINO_PERSONAL = '/backoffice';
/** Página para pedir el código de recuperación y crear una contraseña nueva (las tres superficies). */
export const RUTA_RECUPERAR_CONTRASENA = '/recuperar-contrasena';

/**
 * Páginas de credenciales (las cinco de DA-76) más `/entrar`: nunca son destino de `volver`, porque volver a ellas
 * tras entrar repetiría el acceso. Las usan `destinoCuenta` y `destinoTrasAcceso`.
 */
export const RUTAS_DE_CREDENCIALES: readonly string[] = [
  '/ingresar',
  '/crear-cuenta',
  '/recuperar-contrasena',
  '/restablecer-contrasena',
  '/confirmar-correo',
  '/entrar',
];

/** Rutas del personal: la cuenta ciudadana nunca sigue a ellas (en el portal saldrían solas al backoffice, AC-03). */
const RUTAS_SOLO_PERSONAL: readonly string[] = ['/backoffice', '/autorizar-mcp', '/confirmar-decision'];

/** Hosts de loopback que Auth admite como `RedirectTo` por http (desarrollo local). */
const HOSTS_LOOPBACK: readonly string[] = ['localhost', '127.0.0.1'];

/** `token_hash` de un correo de Auth: el hash hexadecimal (o `pkce_…`); cualquier otra forma es un enlace roto. */
export const PATRON_TOKEN_HASH = /^[A-Za-z0-9_-]{16,256}$/;

// ── Errores ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Códigos `ACC-*` del mapa de errores de DA-76. */
export type CodigoErrorAcc =
  | 'ACC-DATOS'
  | 'ACC-CREDENCIALES'
  | 'ACC-CONFIRMAR'
  | 'ACC-AUTORIZACION'
  | 'ACC-CONTRASENA-CORTA'
  | 'ACC-CONTRASENA-LARGA'
  | 'ACC-CONTRASENA-COMUN'
  | 'ACC-CONTRASENA-DEBIL'
  | 'ACC-CONTRASENA-IGUAL'
  | 'ACC-CONTRASENA-ACTUAL'
  | 'ACC-REAUTENTICAR'
  | 'ACC-CODIGO'
  | 'ACC-CODIGO-FORMATO'
  | 'ACC-ENLACE'
  | 'ACC-SESION'
  | 'ACC-LIMITE'
  | 'ACC-RED'
  | 'ACC-CONFIG'
  | 'ACC-DESC';

/** `ACC-*` más los `CAP-*` del CAPTCHA (DA-19), que conservan su código y el mensaje de `captcha.logica`. */
export type CodigoErrorCredenciales = CodigoErrorAcc | CodigoErrorCaptcha;

export interface ErrorCredencialesHumano {
  readonly codigo: CodigoErrorCredenciales;
  readonly mensaje: string;
}

export const MENSAJE_CODIGO_INVALIDO = 'El código no es válido o venció. Pide uno nuevo.';
export const MENSAJE_CODIGO_FORMATO = 'El código tiene 6 dígitos. Revísalo e inténtalo de nuevo.';
export const MENSAJE_ENLACE_INVALIDO = 'El enlace no es válido o venció. Pide uno nuevo.';
/** ACC-ENLACE: el fragmento no trae un `token_hash` y un tipo válidos para esta página (se detecta sin llamar a Auth). */
export const MENSAJE_ENLACE_INCOMPLETO =
  'Este enlace está incompleto o no corresponde a esta página. Ábrelo de nuevo desde el correo o pide uno nuevo.';
/** ACC-DATOS al validar una contraseña nueva vacía. */
export const MENSAJE_CONTRASENA_VACIA = 'Escribe la contraseña.';
/** ACC-CONTRASENA-COMUN cuando la contraseña es el correo, su parte local o esa parte con dígitos o símbolos. */
export const MENSAJE_CONTRASENA_CORREO = 'La contraseña no puede ser tu correo ni parecerse a él. Elige otra.';

/** Mensaje de cada código `ACC-*`: nunca el texto crudo de Auth ni una pista de si la cuenta existe (AC-12). */
export const MENSAJES_ERROR: Readonly<Record<CodigoErrorAcc, string>> = {
  'ACC-DATOS': 'Revisa los datos que escribiste e inténtalo de nuevo.',
  'ACC-CREDENCIALES': 'No pudimos entrar con ese correo y esa contraseña. Revísalos o, si no recuerdas la contraseña, recupérala.',
  'ACC-CONFIRMAR': 'Tu correo todavía no está confirmado. Te enviamos un código de 6 dígitos para confirmarlo; puede tardar unos minutos.',
  'ACC-AUTORIZACION': 'Para crear la cuenta, marca la casilla de autorización.',
  'ACC-CONTRASENA-CORTA': 'La contraseña debe tener al menos 8 caracteres.',
  'ACC-CONTRASENA-LARGA':
    'La contraseña es demasiado larga: usa hasta 72 bytes, unos 72 caracteres (las tildes, la ñ y los emojis ocupan más).',
  'ACC-CONTRASENA-COMUN': 'Esa contraseña es muy común o fácil de adivinar. Elige otra; una frase de varias palabras funciona bien.',
  'ACC-CONTRASENA-DEBIL': 'Esa contraseña no cumple la política de seguridad. Elige otra más larga.',
  'ACC-CONTRASENA-IGUAL': 'La contraseña nueva es igual a la anterior. Elige una distinta.',
  'ACC-CONTRASENA-ACTUAL': 'La contraseña actual no es correcta. Revísala o, si no la recuerdas, recupérala.',
  'ACC-REAUTENTICAR': 'Por seguridad, vuelve a iniciar sesión antes de cambiar la contraseña.',
  'ACC-CODIGO': MENSAJE_CODIGO_INVALIDO,
  'ACC-CODIGO-FORMATO': MENSAJE_CODIGO_FORMATO,
  'ACC-ENLACE': MENSAJE_ENLACE_INCOMPLETO,
  'ACC-SESION': 'La sesión de este paso ya no está activa. Pide un enlace o un código nuevo para continuar.',
  'ACC-LIMITE': 'Demasiados intentos seguidos. Espera un momento antes de volver a intentarlo.',
  'ACC-RED': 'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
  'ACC-CONFIG': 'El acceso con cuenta no está disponible en esta instalación. Inténtalo más tarde.',
  'ACC-DESC': 'No pudimos completar la operación. Inténtalo de nuevo; si persiste, informa el código.',
};

/** Error `ACC-*` con su mensaje del mapa (p. ej. `errorCredenciales('ACC-AUTORIZACION')` en la página de alta). */
export function errorCredenciales(codigo: CodigoErrorAcc): ErrorCredencialesHumano {
  return { codigo, mensaje: MENSAJES_ERROR[codigo] };
}

// ── Mensajes neutros de envío (alta, conversión, reenvío y recuperación) ─────────────────────────────────────────

/** Flujos que envían un correo; el reenvío usa el mensaje del flujo que reenvía (alta o conversión). */
export type FlujoEnvio = 'alta' | 'conversion' | 'recuperacion';

export const MENSAJE_ENVIO_NEUTRO_ALTA =
  'Si el correo está bien escrito, te enviamos un código de 6 dígitos y un enlace para confirmarlo. Puede tardar unos minutos; revisa también el correo no deseado. Si ese correo ya tiene una cuenta confirmada, no te llegará: entra con tu contraseña o recupérala.';
export const MENSAJE_ENVIO_NEUTRO_CONVERSION =
  'Si el correo está bien escrito, te enviamos un código de 6 dígitos y un enlace para confirmarlo y guardar tus reportes con él. Puede tardar unos minutos; revisa también el correo no deseado. Si ese correo ya tiene una cuenta, no te llegará: entra con ella.';
export const MENSAJE_ENVIO_NEUTRO_RECUPERACION =
  'Si hay una cuenta con ese correo, te enviamos un código de 6 dígitos y un enlace para crear una contraseña nueva. Puede tardar unos minutos; revisa también el correo no deseado.';

export const MENSAJES_ENVIO_NEUTRO: Readonly<Record<FlujoEnvio, string>> = {
  alta: MENSAJE_ENVIO_NEUTRO_ALTA,
  conversion: MENSAJE_ENVIO_NEUTRO_CONVERSION,
  recuperacion: MENSAJE_ENVIO_NEUTRO_RECUPERACION,
};

export type ResultadoEnvioNeutro =
  | { readonly tipo: 'enviado'; readonly mensaje: string }
  | { readonly tipo: 'error'; readonly codigo: CodigoErrorCredenciales; readonly mensaje: string };

// ── Lectura de un error de Auth ────────────────────────────────────────────────────────────────────────────────

/** Lo que se lee de un `AuthError` de auth-js 2.116 (o de cualquier valor lanzado), sin suponer su clase. */
interface ErrorLeido {
  readonly nombre: string;
  readonly mensaje: string;
  readonly codigo: string;
  readonly estado: number;
  readonly razones: readonly string[];
}

function leerError(error: unknown): ErrorLeido {
  const e = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
  const razones = Array.isArray(e['reasons']) ? (e['reasons'] as unknown[]).filter((r): r is string => typeof r === 'string') : [];
  return {
    nombre: typeof e['name'] === 'string' ? e['name'] : '',
    mensaje: typeof e['message'] === 'string' ? e['message'] : typeof error === 'string' ? error : '',
    codigo: typeof e['code'] === 'string' ? e['code'] : '',
    estado: typeof e['status'] === 'number' ? e['status'] : 0,
    razones,
  };
}

/**
 * Sin respuesta del servidor: auth-js lanza `AuthRetryableFetchError` con estado 0 cuando `fetch` falla, y con el
 * estado HTTP (500–504, 520–530) cuando el servidor o la pasarela fallan; esos segundos no son «red».
 */
function esErrorDeRed(e: ErrorLeido): boolean {
  if (e.nombre === 'AuthRetryableFetchError') return e.estado < 500;
  return /failed to fetch|networkerror|network request failed|load failed/i.test(e.mensaje);
}

function esLimite(e: ErrorLeido): boolean {
  return e.estado === 429 || /rate_limit/.test(e.codigo) || /rate limit/i.test(e.mensaje);
}

function esConfiguracion(e: ErrorLeido): boolean {
  return ['signup_disabled', 'email_provider_disabled', 'provider_disabled'].includes(e.codigo) || /invalid api key|no api key/i.test(e.mensaje);
}

function esDatos(e: ErrorLeido): boolean {
  return ['validation_failed', 'email_address_invalid', 'bad_json'].includes(e.codigo);
}

/**
 * Auth rechaza una contraseña de más de 72 bytes con `validation_failed` y un mensaje que nombra la contraseña y el
 * límite («Password cannot be longer than 72 characters»); un correo demasiado largo no cuenta.
 */
function esContrasenaLarga(e: ErrorLeido): boolean {
  return /password/i.test(e.mensaje) && /\b72\b|too long|longer than/i.test(e.mensaje) && (e.codigo === 'validation_failed' || e.codigo === '');
}

/**
 * Contraseña actual al cambiarla desde Mi cuenta: Auth responde 400 con `current_password_invalid` si es errónea y
 * `current_password_required` si falta (la sesión de recuperación está exenta). `current_password_mismatch` se
 * acepta por compatibilidad.
 */
const CODIGOS_CONTRASENA_ACTUAL: readonly string[] = ['current_password_invalid', 'current_password_required', 'current_password_mismatch'];

function esContrasenaDebil(e: ErrorLeido): boolean {
  return e.codigo === 'weak_password' || e.nombre === 'AuthWeakPasswordError';
}

function esSinSesion(e: ErrorLeido): boolean {
  return (
    e.nombre === 'AuthSessionMissingError' ||
    e.mensaje === 'sesion_no_anonima' ||
    e.estado === 401 ||
    ['session_not_found', 'session_expired', 'refresh_token_not_found', 'refresh_token_already_used', 'bad_jwt', 'no_authorization', 'user_not_found'].includes(
      e.codigo,
    )
  );
}

/** Un error ya traducido (`{ codigo: 'ACC-…', mensaje }`) o del CAPTCHA (propio o `captcha_failed`): pasa tal cual. */
function errorYaTraducido(error: unknown): ErrorCredencialesHumano | null {
  const captcha = traducirErrorCaptcha(error);
  if (captcha) return { codigo: captcha.codigo, mensaje: captcha.mensajeHumano };
  const e = error as { codigo?: unknown; mensaje?: unknown } | null;
  if (typeof e?.codigo === 'string' && Object.hasOwn(MENSAJES_ERROR, e.codigo) && typeof e.mensaje === 'string') {
    return { codigo: e.codigo as CodigoErrorAcc, mensaje: e.mensaje };
  }
  return null;
}

function comoResultado(error: ErrorCredencialesHumano): ResultadoEnvioNeutro {
  return { tipo: 'error', codigo: error.codigo, mensaje: error.mensaje };
}

// ── Traductores (mapa de errores de DA-76) ─────────────────────────────────────────────────────────────────────

/**
 * Resultado de alta (`signUp`), conversión (`updateUser` con correo), reenvío (`resend`) y recuperación
 * (`resetPasswordForEmail`). Éxito, usuario ficticio, `email_exists`, 429, 5xx, `email_address_not_authorized` y
 * cualquier otra respuesta de Auth dan el MISMO mensaje neutro del flujo (AC-12, D9): Auth solo envía, y solo entonces
 * aplica su límite o falla al enviar, en algunos de esos casos, así que distinguirlos revelaría la cuenta. Solo se dicen
 * los errores que no dependen de la cuenta: red (sin respuesta), CAPTCHA, datos mal formados, contraseña rechazada por
 * su forma (Auth la valida antes de buscar al usuario), configuración y sesión perdida en la conversión.
 */
export function resultadoEnvioNeutro(error: unknown, flujo: FlujoEnvio): ResultadoEnvioNeutro {
  const enviado: ResultadoEnvioNeutro = { tipo: 'enviado', mensaje: MENSAJES_ENVIO_NEUTRO[flujo] };
  if (error === null || error === undefined) return enviado;
  const traducido = errorYaTraducido(error);
  if (traducido) return comoResultado(traducido);
  const e = leerError(error);
  if (esErrorDeRed(e)) return comoResultado(errorCredenciales('ACC-RED'));
  if (e.nombre === 'AuthSessionMissingError' || e.mensaje === 'sesion_no_anonima') return comoResultado(errorCredenciales('ACC-SESION'));
  if (esContrasenaDebil(e) || esContrasenaLarga(e)) return comoResultado(traducirErrorContrasena(error));
  if (esConfiguracion(e)) return comoResultado(errorCredenciales('ACC-CONFIG'));
  if (esDatos(e)) return comoResultado(errorCredenciales('ACC-DATOS'));
  // Cualquier otra respuesta del servidor, también la que auth-js no sabe leer (`AuthUnknownError`), es neutra.
  if (e.estado >= 400 || e.nombre === 'AuthUnknownError') return enviado;
  return comoResultado(errorCredenciales('ACC-DESC'));
}

/**
 * Error de `signInWithPassword` en `/ingresar` y `/entrar`. Contraseña errónea, correo inexistente, cuenta sin
 * contraseña o bloqueada → el mismo `ACC-CREDENCIALES` (E2.2). `email_not_confirmed` (Auth solo lo da con la contraseña
 * correcta) → `ACC-CONFIRMAR`: la página reenvía el código y lo pide (E2.3).
 */
export function traducirErrorEntrada(error: unknown): ErrorCredencialesHumano {
  const traducido = errorYaTraducido(error);
  if (traducido) return traducido;
  const e = leerError(error);
  if (esErrorDeRed(e)) return errorCredenciales('ACC-RED');
  if (esLimite(e)) return errorCredenciales('ACC-LIMITE');
  if (e.codigo === 'email_not_confirmed') return errorCredenciales('ACC-CONFIRMAR');
  if (esConfiguracion(e)) return errorCredenciales('ACC-CONFIG');
  if (esDatos(e)) return errorCredenciales('ACC-DATOS');
  if (['invalid_credentials', 'user_banned', 'user_not_found'].includes(e.codigo) || (e.estado >= 400 && e.estado < 500)) {
    return errorCredenciales('ACC-CREDENCIALES');
  }
  return errorCredenciales('ACC-DESC');
}

/** De dónde llegó lo que se verificó: el código de 6 dígitos o el `token_hash` del enlace. */
export type OrigenVerificacion = 'codigo' | 'enlace';

/**
 * Error de `verifyOtp` (código o `token_hash`). Vencido, usado, inválido o de una cuenta inexistente → el mismo
 * `ACC-CODIGO` (E7.2), con el texto del código o del enlace según `origen`; 429 → `ACC-LIMITE`.
 */
export function traducirErrorVerificacion(error: unknown, origen: OrigenVerificacion = 'codigo'): ErrorCredencialesHumano {
  const traducido = errorYaTraducido(error);
  if (traducido) return traducido;
  const e = leerError(error);
  if (esErrorDeRed(e)) return errorCredenciales('ACC-RED');
  if (esLimite(e)) return errorCredenciales('ACC-LIMITE');
  if (esConfiguracion(e)) return errorCredenciales('ACC-CONFIG');
  if (
    ['otp_expired', 'otp_disabled', 'invalid_credentials', 'user_not_found', 'flow_state_expired', 'flow_state_not_found'].includes(e.codigo) ||
    esDatos(e) ||
    (e.estado >= 400 && e.estado < 500)
  ) {
    return { codigo: 'ACC-CODIGO', mensaje: origen === 'enlace' ? MENSAJE_ENLACE_INVALIDO : MENSAJE_CODIGO_INVALIDO };
  }
  return errorCredenciales('ACC-DESC');
}

/**
 * Error al fijar la contraseña (`updateUser({ password, current_password? })`) o al darla en el alta:
 * `weak_password` según sus `reasons` (`length` → CORTA, `pwned` → COMUN, otra → DEBIL), más de 72 bytes → LARGA,
 * `same_password` → IGUAL, `current_password_invalid|required` → ACTUAL, `reauthentication_needed` → REAUTENTICAR y
 * sin sesión (recuperación vencida, sesión revocada) → `ACC-SESION`.
 */
export function traducirErrorContrasena(error: unknown): ErrorCredencialesHumano {
  const traducido = errorYaTraducido(error);
  if (traducido) return traducido;
  const e = leerError(error);
  if (esErrorDeRed(e)) return errorCredenciales('ACC-RED');
  if (esConfiguracion(e)) return errorCredenciales('ACC-CONFIG');
  if (esSinSesion(e)) return errorCredenciales('ACC-SESION');
  if (esLimite(e)) return errorCredenciales('ACC-LIMITE');
  if (esContrasenaDebil(e)) {
    if (e.razones.includes('length')) return errorCredenciales('ACC-CONTRASENA-CORTA');
    if (e.razones.includes('pwned')) return errorCredenciales('ACC-CONTRASENA-COMUN');
    return errorCredenciales('ACC-CONTRASENA-DEBIL');
  }
  if (e.codigo === 'same_password') return errorCredenciales('ACC-CONTRASENA-IGUAL');
  if (CODIGOS_CONTRASENA_ACTUAL.includes(e.codigo)) return errorCredenciales('ACC-CONTRASENA-ACTUAL');
  if (['reauthentication_needed', 'reauthentication_not_valid', 'reauth_nonce_missing'].includes(e.codigo)) {
    return errorCredenciales('ACC-REAUTENTICAR');
  }
  if (esContrasenaLarga(e)) return errorCredenciales('ACC-CONTRASENA-LARGA');
  if (esDatos(e)) return errorCredenciales('ACC-DATOS');
  return errorCredenciales('ACC-DESC');
}

/** Códigos que describen la contraseña nueva escrita: su forma, su longitud o que repite la anterior. */
const CODIGOS_CONTRASENA_NUEVA: readonly CodigoErrorCredenciales[] = [
  'ACC-DATOS',
  'ACC-CONTRASENA-CORTA',
  'ACC-CONTRASENA-LARGA',
  'ACC-CONTRASENA-COMUN',
  'ACC-CONTRASENA-DEBIL',
  'ACC-CONTRASENA-IGUAL',
];

/**
 * true si el error (de `validarContrasenaNueva` o de `traducirErrorContrasena`) habla de la contraseña nueva escrita:
 * la página lo pinta en su `qx-campo-contrasena` (con `aria-invalid` y el foco). Los demás —sesión perdida, red, límite,
 * CAPTCHA, configuración, reautenticación o desconocido— van al mensaje general de la página.
 */
export function esErrorDeContrasenaNueva(error: ErrorCredencialesHumano): boolean {
  return CODIGOS_CONTRASENA_NUEVA.includes(error.codigo);
}

// ── Contraseña de un alta recién confirmada ────────────────────────────────────────────────────────────────────

/**
 * La contraseña actual no coincide: Auth responde `current_password_invalid` (su constante se llama `…Mismatch`);
 * `current_password_mismatch` se acepta por compatibilidad.
 */
const CODIGOS_CONTRASENA_AJENA: readonly string[] = ['current_password_invalid', 'current_password_mismatch'];

/**
 * Lee la respuesta de `updateUser({ password: P, current_password: P })` con que `SesionService.comprobarContrasenaPropia`
 * asegura, tras confirmar un alta, que la cuenta tiene la contraseña que la persona eligió (DA-76). Auth no cambia la
 * contraseña de un correo que ya estaba registrado sin confirmar, así que la vigente puede ser la de quien lo registró
 * primero (toma previa de la cuenta); la sesión que abre el código o el enlace (`/verify`) la cambia sin la actual:
 * - sin error (quedó fijada P, en lugar de la anterior si la había) o `same_password` (ya era P) → `propia`;
 * - `current_password_invalid` o `current_password_mismatch` → `ajena`: la cuenta guarda otra contraseña (no llega tras
 *   `/verify`; queda como defensa);
 * - cualquier otro error → `null`: `SesionService` lo propaga y la página lo traduce (red, límite, sesión perdida).
 */
export function resultadoComprobacionContrasena(error: unknown): ResultadoComprobacionContrasena | null {
  if (error === null || error === undefined) return 'propia';
  const { codigo } = leerError(error);
  if (codigo === 'same_password') return 'propia';
  return CODIGOS_CONTRASENA_AJENA.includes(codigo) ? 'ajena' : null;
}

/** Por qué otra página abre `/recuperar-contrasena`: proteger una cuenta recién confirmada. */
export type MotivoRecuperar = 'proteger';

/**
 * Estado de navegación (router `state`: en memoria, nunca en la URL) con que `/crear-cuenta` y `/confirmar-correo` abren
 * `/recuperar-contrasena` cuando la cuenta recién confirmada guarda una contraseña que no es la que la persona escribió,
 * o cuando no la recuerda: la página prellena el correo y ofrece enviar el código de inmediato.
 */
export interface EstadoRecuperar {
  readonly motivo: MotivoRecuperar;
  readonly correo: string;
}

/** Aviso de `/recuperar-contrasena` con el motivo `proteger`: informativo y neutro (nunca afirma quién registró el correo). */
export const MENSAJE_PROTEGER_CUENTA = 'Tu correo quedó confirmado. Por seguridad, crea tu contraseña de nuevo con el código que te enviaremos.';

/** El estado de navegación que lleva a `/recuperar-contrasena` para proteger la cuenta de `correo`. */
export function estadoProtegerCuenta(correo: string): EstadoRecuperar {
  return { motivo: 'proteger', correo: correo.trim() };
}

/**
 * Lee el estado con que se abrió `/recuperar-contrasena`: solo `{ motivo: 'proteger', correo }` con un correo bien
 * formado. Sin estado, con otro motivo o con el correo ausente o mal formado → `null` y la página abre como siempre.
 */
export function leerEstadoRecuperar(estado: unknown): EstadoRecuperar | null {
  if (typeof estado !== 'object' || estado === null) return null;
  const { motivo, correo } = estado as { readonly motivo?: unknown; readonly correo?: unknown };
  if (motivo !== 'proteger' || typeof correo !== 'string' || !correoValido(correo)) return null;
  return estadoProtegerCuenta(correo);
}

// ── Código de 6 dígitos y correo ─────────────────────────────────────────────────────────────────────────────

export type CodigoNormalizado =
  | { readonly valido: true; readonly codigo: string }
  | { readonly valido: false; readonly error: ErrorCredencialesHumano };

/** Solo `^[0-9]{6}$` (tolerando espacios y guiones al escribirlo); si no, `ACC-CODIGO-FORMATO` sin llamar a Auth. */
export function normalizarCodigo(texto: string): CodigoNormalizado {
  const limpio = (texto ?? '').replace(/[\s-]/g, '');
  if (/^[0-9]{6}$/.test(limpio)) return { valido: true, codigo: limpio };
  return { valido: false, error: { codigo: 'ACC-CODIGO-FORMATO', mensaje: MENSAJE_CODIGO_FORMATO } };
}

/** `persona@example.com` → `p***a@example.com`; el dominio se conserva para que la persona lo reconozca. */
export function enmascararCorreo(correo: string | null | undefined): string {
  const [local = '', dominio = ''] = (correo ?? '').trim().split('@');
  if (!local || !dominio) return '***';
  const fin = local.length > 2 ? local.slice(-1) : '';
  return `${local.slice(0, 1)}***${fin}@${dominio}`;
}

/** true si los dos correos son el mismo (sin espacios alrededor ni mayúsculas, como los guarda Auth); vacíos, false. */
export function mismoCorreo(a: string | null | undefined, b: string | null | undefined): boolean {
  const uno = (a ?? '').trim().toLowerCase();
  return uno.length > 0 && uno === (b ?? '').trim().toLowerCase();
}

/** Lo que se lee del usuario de la sesión para saber si hay una cuenta con correo abierta. */
export interface UsuarioAbierto {
  readonly is_anonymous?: boolean;
  readonly email?: string | null;
}

/**
 * Aviso informativo de las páginas que abren otra sesión en el dispositivo al continuar (recuperar, restablecer y
 * confirmar), como el de `/ingresar`: con una cuenta con correo abierta, «Tienes abierta la cuenta p***a@…; al continuar,
 * se cerrará en este dispositivo.». Sin sesión, con la anónima (`is_anonymous` distinto de `false`, como
 * `SesionService.esAnonimo`) o sin correo, `null`.
 */
export function avisoOtraCuenta(usuario: UsuarioAbierto | null | undefined): string | null {
  if (!usuario || usuario.is_anonymous !== false || !usuario.email) return null;
  return `Tienes abierta la cuenta ${enmascararCorreo(usuario.email)}; al continuar, se cerrará en este dispositivo.`;
}

/** Segundos que faltan para poder reenviar un correo enviado en `enviadoEn` (epoch ms); 0 si ya se puede. */
export function segundosParaReenviar(enviadoEn: number | null | undefined, ahora: number, esperaS: number = ESPERA_REENVIO_S): number {
  if (typeof enviadoEn !== 'number' || !Number.isFinite(enviadoEn)) return 0;
  return Math.min(esperaS, Math.max(0, Math.ceil((enviadoEn + esperaS * 1000 - ahora) / 1000)));
}

// ── Enlace de los correos y redirección ────────────────────────────────────────────────────────────────────────

export type LecturaEnlaceCorreo =
  | { readonly valido: true; readonly tokenHash: string; readonly tipo: TipoEnlaceCorreo }
  | { readonly valido: false; readonly error: ErrorCredencialesHumano };

/**
 * Lee el fragmento de un enlace de Auth (`#token_hash=…&type=…`, DA-76) sin llamar a Auth: exactamente un
 * `token_hash` con `PATRON_TOKEN_HASH` y exactamente un `type` de los que admite la página (`permitidos`). Un parámetro
 * repetido, un tipo ajeno o un token con otra forma → `ACC-ENLACE`. La página copia el resultado a memoria, borra el
 * fragmento con `history.replaceState` antes de pintar y llama a `verifyOtp` solo cuando la persona pulsa «Continuar».
 */
export function leerEnlaceCorreo(hash: string | null | undefined, permitidos: readonly TipoEnlaceCorreo[]): LecturaEnlaceCorreo {
  const parametros = new URLSearchParams((hash ?? '').replace(/^#/, ''));
  const tokens = parametros.getAll('token_hash');
  const tipos = parametros.getAll('type');
  const tokenHash = tokens[0] ?? '';
  const tipo = tipos[0] ?? '';
  if (tokens.length !== 1 || tipos.length !== 1 || !PATRON_TOKEN_HASH.test(tokenHash) || !(permitidos as readonly string[]).includes(tipo)) {
    return { valido: false, error: errorCredenciales('ACC-ENLACE') };
  }
  return { valido: true, tokenHash, tipo: tipo as TipoEnlaceCorreo };
}

/**
 * `RedirectTo` de los correos (DA-76): el origen desnudo (`https://host[:puerto]`, sin barra final) que la plantilla
 * completa con la ruta fija de la página. Solo `https:` o `http:` de loopback (`localhost`, `127.0.0.1`); con ruta,
 * consulta, fragmento, credenciales, otro esquema o un origen opaco (`"null"`) devuelve `null`, y la página muestra
 * `ACC-CONFIG` sin llamar a Auth.
 */
export function redireccionCorreo(origen: string | null | undefined): string | null {
  const valor = (origen ?? '').trim();
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && HOSTS_LOOPBACK.includes(url.hostname)) return url.origin;
  return null;
}

// ── Destinos tras entrar ───────────────────────────────────────────────────────────────────────────────────────

/**
 * `/<primer segmento>` de una ruta interna tal como la compara el router (decodificado, sin parámetros de matriz),
 * en minúsculas; `null` si no se puede decodificar.
 */
function primerSegmento(ruta: string): string | null {
  // `split` con límite 1 devuelve siempre un elemento (vacío si no hay nada que partir).
  const camino = ruta.split(/[?#]/, 1)[0];
  const segmento = camino.replace(/^\/+/, '').split('/', 1)[0].split(';', 1)[0];
  try {
    return `/${decodeURIComponent(segmento).toLowerCase()}`;
  } catch {
    return null;
  }
}

/** true si `ruta` lleva a una de las páginas de credenciales (o a `/entrar`), con consulta, fragmento o subruta. */
export function esRutaDeCredenciales(ruta: string | null | undefined): boolean {
  const primero = primerSegmento((ruta ?? '').trim());
  return primero !== null && RUTAS_DE_CREDENCIALES.includes(primero);
}

function rutaVetada(ruta: string, vetadas: readonly string[]): boolean {
  const primero = primerSegmento(ruta);
  return primero === null || vetadas.includes(primero);
}

/**
 * Destino de la cuenta ciudadana tras entrar o crear la cuenta: `destinoSeguro(volver, '/mis-reportes')` (solo rutas
 * internas: sin esquema, `//`, barra invertida ni caracteres de control) y, además, nunca una página de credenciales
 * (volvería a pedir el acceso) ni una ruta del personal (en el portal saldría sola al backoffice, AC-03).
 */
export function destinoCuenta(volver: string | null | undefined): string {
  const destino = destinoSeguro(volver, DESTINO_CUENTA);
  return rutaVetada(destino, [...RUTAS_DE_CREDENCIALES, ...RUTAS_SOLO_PERSONAL]) ? DESTINO_CUENTA : destino;
}

/** Destino del personal en la superficie `backoffice`: `volver` seguro que no sea una página de credenciales ni `/`. */
function destinoPersonal(volver: string | null | undefined): string {
  const destino = destinoSeguro(volver, DESTINO_PERSONAL);
  return rutaVetada(destino, [...RUTAS_DE_CREDENCIALES, '/']) ? DESTINO_PERSONAL : destino;
}

export type DestinoTrasAcceso =
  /** Navegar a `destino` (ruta interna ya validada). */
  | { readonly tipo: 'navegar'; readonly destino: string }
  /** Mostrar `qx-tarjeta-puente`; «Seguir en el portal» navega a `destino` (AC-03: nunca se redirige solo). */
  | { readonly tipo: 'puente'; readonly destino: string }
  /** Cuenta ciudadana en la superficie `backoffice`: sin destino posible; la página lo explica. */
  | { readonly tipo: 'sin_acceso' };

/**
 * Qué hacer cuando una página de credenciales o de cuenta termina con una sesión de cuenta (DA-76, AC-03):
 * - `portal` y `todo`: validador o administrador → `puente` (con el destino de «Seguir en el portal»); ciudadano o
 *   rol nulo tras los reintentos (E3.4) → `navegar` a `destinoCuenta(volver)`;
 * - `backoffice`: validador o administrador → `navegar` a `volver` seguro o `/backoffice`; rol nulo → también
 *   `navegar`, porque `rolGuard` relee el rol y, si no llega, pinta «Sin acceso»; ciudadano → `sin_acceso`.
 */
export function destinoTrasAcceso(rol: RolUsuario | null, superficie: Superficie, volver?: string | null): DestinoTrasAcceso {
  const personal = rol !== null && ROLES_BACKOFFICE.includes(rol);
  if (superficie === 'backoffice') {
    return rol !== null && !personal ? { tipo: 'sin_acceso' } : { tipo: 'navegar', destino: destinoPersonal(volver) };
  }
  const destino = destinoCuenta(volver);
  return personal ? { tipo: 'puente', destino } : { tipo: 'navegar', destino };
}

// ── Reemplazo de la sesión anónima (AC-04) ─────────────────────────────────────────────────────────────────────

function conteo(valor: number | null | undefined): number | null {
  return typeof valor === 'number' && Number.isInteger(valor) && valor >= 0 ? valor : null;
}

function cantidad(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/**
 * Aviso antes de reemplazar una sesión anónima (AC-04) con sus reportes enviados (`reportes`, de `v_mis_reportes`) y
 * sus envíos en la cola del dispositivo (`pendientes`). `null` si no hay nada que perder (0 y 0): no hace falta aviso
 * ni casilla. Con un conteo desconocido (`null`, negativo o no entero) el texto no da cifras y avisa igual.
 */
export function textoReemplazo(pendientes: number | null | undefined, reportes: number | null | undefined): string | null {
  const p = conteo(pendientes);
  const r = conteo(reportes);
  if (p === 0 && r === 0) return null;
  const cierre = 'crea tu cuenta desde esta sesión antes de continuar.';
  if (p === null || r === null) {
    return `En este dispositivo hay una sesión anónima que puede tener reportes o envíos pendientes. Si continúas, esa sesión se cierra: ya no podrás seguir sus reportes desde aquí y lo que esté pendiente no podrá enviarse. Para conservarlos, ${cierre}`;
  }
  if (p === 0) {
    const uno = r === 1;
    return `En este dispositivo hay una sesión anónima con ${cantidad(r, 'reporte', 'reportes')}. Si continúas, esa sesión se cierra y ya no podrás seguir ${uno ? 'ese reporte' : 'esos reportes'} desde aquí; su revisión sigue igual. Para ${uno ? 'conservarlo' : 'conservarlos'}, ${cierre}`;
  }
  if (r === 0) {
    const uno = p === 1;
    return `En este dispositivo hay una sesión anónima con ${cantidad(p, 'reporte pendiente de envío', 'reportes pendientes de envío')}. Si continúas, esa sesión se cierra y ${uno ? 'ese reporte no podrá enviarse' : 'esos reportes no podrán enviarse'}. Espera a que ${uno ? 'se envíe' : 'se envíen'} o ${cierre}`;
  }
  return `En este dispositivo hay una sesión anónima con ${cantidad(r, 'reporte', 'reportes')} y ${cantidad(p, 'pendiente de envío', 'pendientes de envío')}. Si continúas, esa sesión se cierra: ya no podrás seguir sus reportes desde aquí y ${p === 1 ? 'el pendiente no podrá enviarse' : 'los pendientes no podrán enviarse'}. Para conservarlos, ${cierre}`;
}

// ── Política de contraseña (AC-11) ─────────────────────────────────────────────────────────────────────────────

/** Caracteres de un texto como los cuenta NIST SP 800-63B-4: puntos de código Unicode (un emoji compuesto suma varios). */
export function contarCaracteres(texto: string | null | undefined): number {
  return [...(texto ?? '')].length;
}

/** Bytes UTF-8 de un texto (lo que mide Auth): 1 ASCII, 2 la ñ y las tildes, 3 el resto del BMP, 4 los emojis. */
export function bytesUtf8(texto: string | null | undefined): number {
  let bytes = 0;
  for (const caracter of texto ?? '') {
    // Cada `caracter` de un for…of es un punto de código completo (o un sustituto suelto): nunca vacío.
    const punto = caracter.codePointAt(0)!;
    bytes += punto < 0x80 ? 1 : punto < 0x800 ? 2 : punto < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * Forma con la que se compara una contraseña con la lista de comunes y con el correo: compatibilidad Unicode (NFKD:
 * dígitos de ancho completo, ligaduras), sin tildes ni diacríticos, en minúsculas y sin espacios ni caracteres de
 * formato (espacio de ancho cero). La lista de `contrasenas-comunes.ts` ya está en esta forma.
 */
export function normalizarParaComparar(texto: string | null | undefined): string {
  return (texto ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[\s\p{Cf}]+/gu, '');
}

/** La palabra sin los dígitos ni símbolos del principio y del final: «colombia2026!» → «colombia». */
function palabraBase(normalizado: string): string {
  return normalizado.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
}

/** Secuencia de 4 o más puntos de código consecutivos, ascendente o descendente: «12345678», «abcd», «87654321». */
function esSecuencia(texto: string): boolean {
  const puntos = [...texto].map((c) => c.codePointAt(0)!);
  if (puntos.length < 4) return false;
  const paso = puntos[1] - puntos[0];
  return (paso === 1 || paso === -1) && puntos.every((punto, i) => i === 0 || punto - puntos[i - 1] === paso);
}

/** Un bloque de 1 a 4 caracteres repetido de principio a fin: «aaaaaaaa», «12121212», «holahola». */
function esRepeticion(texto: string): boolean {
  return contarCaracteres(texto) >= 4 && /^(.{1,4})\1+$/u.test(texto);
}

/**
 * true si la contraseña es común (NIST SP 800-63B-4: valores de uso frecuente o esperables): está en la lista, es una
 * secuencia o una repetición, o lo es su palabra base con dígitos o símbolos alrededor («Password1!», «qtpillo2026»,
 * «abcd1234»). Una contraseña hecha solo de espacios también. `comunes` ya normalizada (vacía = solo las reglas).
 */
export function esContrasenaComun(contrasena: string, comunes: ReadonlySet<string>): boolean {
  const n = normalizarParaComparar(contrasena);
  if (!n) return true;
  const candidatas = [n];
  const base = palabraBase(n);
  if (base !== n && contarCaracteres(base) >= 4) candidatas.push(base);
  return candidatas.some((c) => comunes.has(c) || esSecuencia(c) || esRepeticion(c));
}

/**
 * true si la contraseña es el correo, su parte local o esa parte con dígitos o símbolos alrededor («juanperez2026» con
 * `juan.perez@…` no; con `juanperez@…` o `juanperez87@…`, sí). Sin correo, false.
 */
export function esContrasenaDelCorreo(contrasena: string, correo: string | null | undefined): boolean {
  const c = normalizarParaComparar(correo);
  const n = normalizarParaComparar(contrasena);
  if (!c || !n) return false;
  const arroba = c.lastIndexOf('@');
  const local = arroba > 0 ? c.slice(0, arroba) : c;
  if (n === c || n === local) return true;
  const base = palabraBase(n);
  return contarCaracteres(base) >= 4 && (base === local || base === palabraBase(local));
}

export type IdComprobacion = 'longitud' | 'maximo' | 'comun' | 'correo';
/** `pendiente`: sin nada escrito, sin correo con qué comparar o, para `comun`, con la lista aún sin cargar. */
export type EstadoComprobacion = 'cumple' | 'no_cumple' | 'pendiente';

export interface ComprobacionContrasena {
  readonly id: IdComprobacion;
  readonly estado: EstadoComprobacion;
  readonly texto: string;
}

/** Requisitos que `qx-campo-contrasena` muestra con texto (no solo color) en el modo `nueva`. */
export const TEXTOS_COMPROBACION: Readonly<Record<IdComprobacion, string>> = {
  longitud: 'Al menos 8 caracteres',
  maximo: 'Hasta 72 bytes: unos 72 caracteres; las tildes, la ñ y los emojis ocupan más',
  comun: 'Que no sea una contraseña común ni una secuencia fácil de adivinar',
  correo: 'Que no sea tu correo ni se parezca a él',
};

/** Palabra que acompaña a cada requisito evaluado; `pendiente` no lleva palabra (el requisito se lee como instrucción). */
export const ETIQUETAS_ESTADO_COMPROBACION: Readonly<Record<EstadoComprobacion, string>> = {
  cumple: 'Cumple',
  no_cumple: 'No cumple',
  pendiente: '',
};

function estado(cumple: boolean): EstadoComprobacion {
  return cumple ? 'cumple' : 'no_cumple';
}

/**
 * Comprobaciones de una contraseña nueva, en orden: longitud (8 caracteres), máximo (72 bytes), común y correo.
 * Con la contraseña vacía todas quedan `pendiente`. Sin la lista (`comunes` null) `comun` solo puede fallar por las
 * reglas de secuencia y repetición; si las pasa, queda `pendiente`. Sin correo, `correo` queda `pendiente`.
 */
export function comprobacionesContrasena(
  contrasena: string,
  correo: string | null | undefined,
  comunes: ReadonlySet<string> | null,
): readonly ComprobacionContrasena[] {
  const texto = contrasena ?? '';
  const vacia = texto.length === 0;
  const hayCorreo = normalizarParaComparar(correo).length > 0;
  const comun = esContrasenaComun(texto, comunes ?? new Set<string>());
  const estados: Readonly<Record<IdComprobacion, EstadoComprobacion>> = {
    longitud: vacia ? 'pendiente' : estado(contarCaracteres(texto) >= LONGITUD_MINIMA_CONTRASENA),
    maximo: vacia ? 'pendiente' : estado(bytesUtf8(texto) <= BYTES_MAXIMOS_CONTRASENA),
    comun: vacia ? 'pendiente' : comun ? 'no_cumple' : comunes ? 'cumple' : 'pendiente',
    correo: vacia || !hayCorreo ? 'pendiente' : estado(!esContrasenaDelCorreo(texto, correo)),
  };
  return (['longitud', 'maximo', 'comun', 'correo'] as const).map((id) => ({ id, estado: estados[id], texto: TEXTOS_COMPROBACION[id] }));
}

export type ValidacionContrasena = { readonly valida: true } | { readonly valida: false; readonly error: ErrorCredencialesHumano };

/**
 * Valida una contraseña nueva antes de llamar a Auth (AC-11, E5.3): vacía → `ACC-DATOS`; menos de 8 caracteres →
 * `ACC-CONTRASENA-CORTA`; más de 72 bytes → `ACC-CONTRASENA-LARGA`; el correo o parecida → `ACC-CONTRASENA-COMUN`
 * (`MENSAJE_CONTRASENA_CORREO`); común → `ACC-CONTRASENA-COMUN`. `comunes` es lo que devuelve
 * `cargarContrasenasComunes()` (null si no se pudo cargar: quedan las reglas de secuencia y repetición).
 */
export function validarContrasenaNueva(
  contrasena: string,
  correo: string | null | undefined,
  comunes: ReadonlySet<string> | null,
): ValidacionContrasena {
  const texto = contrasena ?? '';
  if (!texto) return { valida: false, error: { codigo: 'ACC-DATOS', mensaje: MENSAJE_CONTRASENA_VACIA } };
  if (contarCaracteres(texto) < LONGITUD_MINIMA_CONTRASENA) return { valida: false, error: errorCredenciales('ACC-CONTRASENA-CORTA') };
  if (bytesUtf8(texto) > BYTES_MAXIMOS_CONTRASENA) return { valida: false, error: errorCredenciales('ACC-CONTRASENA-LARGA') };
  if (esContrasenaDelCorreo(texto, correo)) {
    return { valida: false, error: { codigo: 'ACC-CONTRASENA-COMUN', mensaje: MENSAJE_CONTRASENA_CORREO } };
  }
  if (esContrasenaComun(texto, comunes ?? new Set<string>())) return { valida: false, error: errorCredenciales('ACC-CONTRASENA-COMUN') };
  return { valida: true };
}

// ── Carga diferida de la lista de contraseñas comunes ─────────────────────────────────────────────────────────

/**
 * Cargador memorizado de una lista: la primera llamada la importa y las siguientes reutilizan la misma promesa. Si
 * la importación falla (sin red y sin el chunk en caché) resuelve `null` y la llamada siguiente vuelve a intentarlo.
 */
export function crearCargadorComunes(importar: () => Promise<readonly string[]>): () => Promise<ReadonlySet<string> | null> {
  let carga: Promise<ReadonlySet<string> | null> | null = null;
  return () => {
    carga ??= importar().then(
      (lista): ReadonlySet<string> => new Set(lista),
      () => {
        carga = null;
        return null;
      },
    );
    return carga;
  };
}

/**
 * Lista de `contrasenas-comunes.ts` como conjunto, cargada con `import()` (chunk propio, fuera de la carga inicial):
 * `qx-campo-contrasena` la pide con la primera escritura del modo `nueva` y la página la espera antes de
 * `validarContrasenaNueva`. `null` si no se pudo cargar.
 */
export const cargarContrasenasComunes = /* @__PURE__ */ crearCargadorComunes(() =>
  import('./contrasenas-comunes').then((m) => m.CONTRASENAS_COMUNES),
);
