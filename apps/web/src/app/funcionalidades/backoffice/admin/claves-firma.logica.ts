import type { ErrorCampo } from '../admin.logica';

/** Bytes de una clave pública Ed25519 cruda: lo único que `registrar_clave_firma` acepta. */
export const BYTES_CLAVE_PUBLICA = 32;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Base64 estándar (el que `decode(..., 'base64')` entiende en la base); `null` si no lo es. */
export function decodificarBase64(texto: string): Uint8Array | null {
  const limpio = texto.replace(/\s+/g, '');
  if (!limpio || limpio.length % 4 !== 0 || !BASE64.test(limpio)) return null;
  try {
    return Uint8Array.from(atob(limpio), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export function aBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
}

/** Prefijo DER de una SubjectPublicKeyInfo Ed25519 (RFC 8410): 12 bytes seguidos de los 32 de la clave. */
const PREFIJO_SPKI_ED25519 = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];
/** Prefijo DER de una PrivateKeyInfo Ed25519 (PKCS #8, 48 bytes en total). */
const PREFIJO_PKCS8_ED25519 = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];

const empiezaCon = (bytes: Uint8Array, prefijo: readonly number[]): boolean => prefijo.every((b, i) => bytes[i] === b);

/** Quita el envoltorio PEM de una clave PÚBLICA; cualquier otro encabezado se deja para que falle. */
function sinPemPublico(texto: string): string {
  return texto
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .trim();
}

export interface ClavePublicaNormalizada {
  readonly bytes: Uint8Array;
  /** Base64 de los 32 bytes crudos: lo que se envía a la base. */
  readonly base64: string;
  readonly origen: 'cruda' | 'spki';
}

/**
 * Acepta la clave pública cruda (32 bytes en base64) o su SPKI DER (44 bytes, con o sin PEM
 * `PUBLIC KEY`) y devuelve siempre los 32 bytes crudos. Cualquier otra cosa → `null`.
 */
export function normalizarClavePublica(texto: string): ClavePublicaNormalizada | null {
  const bytes = decodificarBase64(sinPemPublico(texto));
  if (!bytes) return null;
  if (bytes.length === BYTES_CLAVE_PUBLICA) return { bytes, base64: aBase64(bytes), origen: 'cruda' };
  if (bytes.length === PREFIJO_SPKI_ED25519.length + BYTES_CLAVE_PUBLICA && empiezaCon(bytes, PREFIJO_SPKI_ED25519)) {
    const crudos = bytes.slice(PREFIJO_SPKI_ED25519.length);
    return { bytes: crudos, base64: aBase64(crudos), origen: 'spki' };
  }
  return null;
}

/**
 * Señales de que el texto es una clave PRIVADA (PEM `PRIVATE KEY`, OpenSSH, PKCS #8 Ed25519 de 48
 * bytes o semilla+pública de 64 bytes). Se rechaza en el navegador y nunca viaja a la base.
 */
export function pareceClavePrivada(texto: string): boolean {
  if (/PRIVATE KEY/i.test(texto) || /-----BEGIN (OPENSSH|EC|RSA|DSA|ENCRYPTED)/.test(texto)) return true;
  const bytes = decodificarBase64(texto);
  if (!bytes) return false;
  if (bytes.length === 64) return true;
  if (bytes.length === 48 && empiezaCon(bytes, PREFIJO_PKCS8_ED25519)) return true;
  return bytes.length > 15 && new TextDecoder().decode(bytes.slice(0, 15)) === 'openssh-key-v1\0';
}

/** SHA-256 en hexadecimal de los bytes de la clave: la misma huella que guarda la base. */
export async function huellaSha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface DatosClaveFirma {
  readonly nombre: string;
  readonly clavePublica: string;
  /** Id de la clave vigente que se cierra al registrar esta, o vacío. */
  readonly reemplazaId: string;
}

export const NOMBRE_CLAVE_MIN = 3;
export const NOMBRE_CLAVE_MAX = 80;

/** Validación local antes de `registrar_clave_firma`; una clave privada nunca sale del navegador. */
export function validarClaveFirma(datos: DatosClaveFirma): ErrorCampo[] {
  const errores: ErrorCampo[] = [];
  const nombre = datos.nombre.trim();
  if (nombre.length < NOMBRE_CLAVE_MIN || nombre.length > NOMBRE_CLAVE_MAX) {
    errores.push({ campo: 'nombre', mensaje: `El nombre debe tener entre ${NOMBRE_CLAVE_MIN} y ${NOMBRE_CLAVE_MAX} caracteres.` });
  }
  const clave = datos.clavePublica.trim();
  if (!clave) {
    errores.push({ campo: 'clavePublica', mensaje: 'Pega la clave pública Ed25519 (32 bytes en base64).' });
  } else if (pareceClavePrivada(clave)) {
    errores.push({
      campo: 'clavePublica',
      codigo: 'ADM-CLAVE-PRIVADA',
      mensaje: 'Eso parece una clave PRIVADA y no se envió. Aquí solo va la clave pública; rota la privada si ya salió de su lugar seguro.',
    });
  } else if (!normalizarClavePublica(clave)) {
    errores.push({
      campo: 'clavePublica',
      codigo: 'ADM-CLAVE-INVALIDA',
      mensaje: 'La clave debe ser Ed25519 pública: 32 bytes crudos en base64 o su SPKI (44 bytes, con o sin PEM «PUBLIC KEY»).',
    });
  }
  return errores;
}
