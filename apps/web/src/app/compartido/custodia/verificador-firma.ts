import { claveVigenteEn, type VerificacionFirma } from './firma.logica';

/**
 * El `isDevMode` de @angular/core no se usa: ancla este chunk diferido a los mismos módulos que los demás para que
 * esbuild deje sus ayudantes de runtime en el chunk inicial compartido en vez de sacarlos a un chunk inicial propio
 * (mismo arreglo que `captura/deteccion/mediapipe.ts`; medido: +0,1 kB y una petición más sin él).
 */
export { isDevMode } from '@angular/core';

/**
 * Verificador Ed25519 de la cadena de custodia en el navegador. Se carga con `import()` (chunk propio) solo cuando el
 * expediente tiene eventos firmados: no entra en el bundle inicial ni en el del expediente.
 *
 * Contrato (hash-chain-custodia): solo `decision_registrada` se firma; mensaje = bytes UTF-8 de los 64 hex del hash del
 * evento (no los 32 bytes crudos); `claves_firma.clave_publica` = base64 de los 32 bytes crudos (se acepta también su
 * SPKI de 44); `huella` = SHA-256 hex de esos 32 bytes; `custodia_eventos.firma` es `bytea` y PostgREST la entrega como
 * `\x` + 128 hex (se aceptan también 128 hex sueltos o base64).
 *
 * Primero WebCrypto (`crypto.subtle`, Ed25519 nativo); si el navegador no lo ofrece, `@noble/ed25519` (MIT, JS puro,
 * sin WebAssembly: el backoffice no admite `wasm-unsafe-eval`). Nada sale a la red: todo se calcula en memoria.
 */

/** Evento tal como lo lee el expediente: solo lo necesario para verificar. */
export interface EventoFirmable {
  readonly secuencia: number;
  readonly hash: string;
  readonly firma: string | null;
  readonly claveFirmaId: string | null;
  /** `ocurrido_en` del evento: la clave debe estar vigente en ese instante. */
  readonly ocurridoEn?: string | null;
}

/** Fila de `claves_firma` (solo la parte pública). */
export interface ClavePublicaFirma {
  readonly id: string;
  readonly nombre: string;
  readonly algoritmo: string;
  readonly clavePublica: string;
  readonly huella: string;
  /** Vigencia de la clave (`claves_firma.vigente_desde` / `vigente_hasta`). */
  readonly vigenteDesde?: string | null;
  readonly vigenteHasta?: string | null;
}

export type MotorEd25519 = 'webcrypto' | 'noble';

const BYTES_CLAVE = 32;
const BYTES_FIRMA = 64;
const HEX = /^[0-9a-f]*$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
/** Prefijo DER de una SubjectPublicKeyInfo Ed25519 (RFC 8410). */
const PREFIJO_SPKI = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];
/** Clave pública del test 1 de RFC 8032 §7.1: sirve para saber si WebCrypto soporta Ed25519 sin tocar datos reales. */
const CLAVE_SONDA = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';

export function hexABytes(hex: string): Uint8Array | null {
  const limpio = hex.trim();
  if (limpio.length % 2 !== 0 || !HEX.test(limpio)) return null;
  const bytes = new Uint8Array(limpio.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(limpio.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function bytesAHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function base64ABytes(texto: string): Uint8Array | null {
  const limpio = texto.replace(/\s+/g, '');
  if (!limpio || limpio.length % 4 !== 0 || !BASE64.test(limpio)) return null;
  try {
    return Uint8Array.from(atob(limpio), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Firma de 64 bytes desde `\x` + hex (bytea de PostgREST), hex suelto o base64; `null` con otra forma o tamaño. */
export function decodificarFirma(valor: string | null | undefined): Uint8Array | null {
  if (!valor) return null;
  const texto = valor.trim();
  const bytes = texto.startsWith('\\x')
    ? hexABytes(texto.slice(2))
    : texto.length === BYTES_FIRMA * 2 && HEX.test(texto)
      ? hexABytes(texto)
      : base64ABytes(texto);
  return bytes && bytes.length === BYTES_FIRMA ? bytes : null;
}

/** 32 bytes crudos desde el base64 de la cruda o de su SPKI DER (44 bytes); `null` con cualquier otra cosa. */
export function decodificarClavePublica(valor: string | null | undefined): Uint8Array | null {
  const bytes = valor ? base64ABytes(valor) : null;
  if (!bytes) return null;
  if (bytes.length === BYTES_CLAVE) return bytes;
  if (bytes.length === PREFIJO_SPKI.length + BYTES_CLAVE && PREFIJO_SPKI.every((b, i) => bytes[i] === b)) {
    return bytes.slice(PREFIJO_SPKI.length);
  }
  return null;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return bytesAHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))));
}

/** Mensaje firmado: los bytes UTF-8 del hash hex del evento en minúsculas (64 caracteres). */
export function mensajeDeHash(hash: string): Uint8Array {
  return new TextEncoder().encode(hash.trim().toLowerCase());
}

let soporteWebCrypto: Promise<boolean> | null = null;

/** ¿Ofrece este navegador Ed25519 en WebCrypto? Se prueba una vez importando la clave pública del RFC 8032. */
export function webCryptoSoportaEd25519(): Promise<boolean> {
  soporteWebCrypto ??= (async () => {
    try {
      const sonda = hexABytes(CLAVE_SONDA) ?? new Uint8Array(0);
      await crypto.subtle.importKey('raw', new Uint8Array(sonda), { name: 'Ed25519' }, false, ['verify']);
      return true;
    } catch {
      return false;
    }
  })();
  return soporteWebCrypto;
}

/** Solo para pruebas: olvida el resultado de la sonda. */
export function reiniciarSondaEd25519(): void {
  soporteWebCrypto = null;
}

/**
 * Verifica una firma Ed25519. `motores` fija el orden de intento (por defecto WebCrypto y, si el navegador no lo
 * soporta, `@noble/ed25519`). Una clave que no es un punto válido o una firma mal formada dan `valida = false`.
 * Lanza solo si ningún motor está disponible.
 */
export async function verificarEd25519(
  clave: Uint8Array,
  firma: Uint8Array,
  mensaje: Uint8Array,
  motores: readonly MotorEd25519[] = ['webcrypto', 'noble'],
): Promise<{ readonly valida: boolean; readonly motor: MotorEd25519 }> {
  for (const motor of motores) {
    if (motor === 'webcrypto') {
      if (!(await webCryptoSoportaEd25519())) continue;
      try {
        const llave = await crypto.subtle.importKey('raw', new Uint8Array(clave), { name: 'Ed25519' }, false, ['verify']);
        return { valida: await crypto.subtle.verify({ name: 'Ed25519' }, llave, new Uint8Array(firma), new Uint8Array(mensaje)), motor };
      } catch {
        return { valida: false, motor };
      }
    }
    let noble: typeof import('@noble/ed25519');
    try {
      noble = await import('@noble/ed25519');
    } catch {
      continue;
    }
    try {
      return { valida: await noble.verifyAsync(firma, mensaje, clave), motor };
    } catch {
      return { valida: false, motor };
    }
  }
  throw new Error('ed25519_no_soportado');
}

/**
 * Verifica la firma de un evento con su clave: huella de la clave primero, después la firma sobre el hash y, si la
 * firma corresponde, que la clave estuviera vigente en el instante del evento (R-F4-01).
 */
export async function verificarFirmaEvento(
  evento: EventoFirmable,
  clave: ClavePublicaFirma | undefined,
  motores?: readonly MotorEd25519[],
): Promise<VerificacionFirma> {
  if (!clave) return { estado: 'clave_desconocida', kid: null, huella: null, motor: null };
  const base = { kid: clave.nombre, huella: clave.huella, motor: null };
  const firma = decodificarFirma(evento.firma);
  const publica = decodificarClavePublica(clave.clavePublica);
  if (!firma || !publica || clave.algoritmo.toLowerCase() !== 'ed25519' || !/^[0-9a-f]{64}$/i.test(evento.hash.trim())) {
    return { ...base, estado: 'formato_invalido' };
  }
  if ((await sha256Hex(publica)) !== clave.huella.trim().toLowerCase()) return { ...base, estado: 'huella_no_coincide' };
  try {
    const { valida, motor } = await verificarEd25519(publica, firma, mensajeDeHash(evento.hash), motores);
    if (!valida) return { ...base, motor, estado: 'invalida' };
    const vigente = claveVigenteEn(evento.ocurridoEn, clave.vigenteDesde, clave.vigenteHasta);
    return { ...base, motor, estado: vigente ? 'valida' : 'clave_fuera_de_vigencia' };
  } catch {
    return { ...base, estado: 'no_soportado' };
  }
}

/** Verifica los eventos con firma (`firma` no nula) de la cadena; clave por `clave_firma_id`. Resultado por secuencia. */
export async function verificarFirmasCadena(
  eventos: readonly EventoFirmable[],
  claves: readonly ClavePublicaFirma[],
  motores?: readonly MotorEd25519[],
): Promise<Record<number, VerificacionFirma>> {
  const porId = new Map(claves.map((c) => [c.id, c] as const));
  // Todo evento que declara firma se verifica; una firma vacía o ilegible sale como formato inválido.
  const firmados = eventos.filter((e) => e.firma !== null);
  const resultados = await Promise.all(
    firmados.map(async (e) => [e.secuencia, await verificarFirmaEvento(e, e.claveFirmaId ? porId.get(e.claveFirmaId) : undefined, motores)] as const),
  );
  return Object.fromEntries(resultados);
}
