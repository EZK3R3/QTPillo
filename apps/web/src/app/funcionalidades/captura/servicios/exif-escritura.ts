import type { MetadatosCapturaV1 } from '@contratos/generated/ts/metadatos_captura.v1';
import piexifModulo from 'piexifjs';

import { version } from '../../../../../package.json';

/**
 * Escritura del EXIF del original (T10). La PWA inserta en el JPEG FINAL —después de `recodificarJpeg` y ANTES del
 * hash— una lista blanca de etiquetas: Make, Model, DateTimeOriginal (+ OffsetTimeOriginal), el bloque GPS
 * (latitud, longitud, altitud y error horizontal), Orientation = 1 (el lienzo ya está orientado) y Software. El GPS sí
 * va en el EXIF del original (bucket WORM privado; el worker lo sanea en las derivadas) pero NUNCA en
 * `metadatos_captura.v1`, que solo dice `exif_escrito.gps: true`. `piexifjs` (MIT) viaja en el chunk lazy de la
 * captura (este archivo solo lo importan la ruta `/reportar` y sus servicios) y nunca en el bundle inicial
 * (`verificar-chunks.mjs` lo prohíbe). Se importa de forma estática a propósito: piexifjs es CommonJS y un `import()`
 * propio crearía una entrada que solo alcanza los helpers de esbuild (`__commonJS`), que entonces saldrían del chunk
 * de Angular a un chunk inicial nuevo (+149 B en el bundle inicial).
 */

export const SOFTWARE_PWA = `QTPillo PWA ${version}`.slice(0, 60);

/** Tope de las cadenas EXIF que espeja el contrato (`maxLength` 60). */
const MAX_TEXTO = 60;

export interface GpsExif {
  readonly lat: number;
  readonly lon: number;
  readonly altitud_m?: number;
  /** Precisión horizontal de la Geolocation API en metros (GPSHPositioningError). */
  readonly precision_m?: number;
}

export interface DatosExifEscritura {
  readonly make?: string;
  readonly model?: string;
  /** Instante de la captura; se escribe en la hora local del dispositivo o en la zona de `desfase_min`. */
  readonly fecha: Date;
  /**
   * Desfase explícito de la zona en minutos respecto a UTC (Bogotá: -300). Sin él, la hora local del dispositivo (la
   * captura en vivo). La galería lo fija porque su fecha se declara en America/Bogota y no en la zona del navegador.
   */
  readonly desfase_min?: number;
  readonly gps?: GpsExif;
  readonly software?: string;
}

const dos = (n: number) => String(n).padStart(2, '0');

const desfaseValido = (desfaseMin: number | undefined): desfaseMin is number =>
  typeof desfaseMin === 'number' && Number.isInteger(desfaseMin) && Math.abs(desfaseMin) <= 14 * 60;

/**
 * `YYYY:MM:DD HH:MM:SS` (formato EXIF, sin zona) en la hora local del dispositivo o, con `desfaseMin`, en esa zona
 * (Bogotá: -300 → la hora de pared de Colombia, sea cual sea la zona del navegador).
 */
export function formatearFechaExif(fecha: Date, desfaseMin?: number): string {
  if (desfaseValido(desfaseMin)) {
    const pared = new Date(fecha.getTime() + desfaseMin * 60_000);
    return (
      `${pared.getUTCFullYear()}:${dos(pared.getUTCMonth() + 1)}:${dos(pared.getUTCDate())} ` +
      `${dos(pared.getUTCHours())}:${dos(pared.getUTCMinutes())}:${dos(pared.getUTCSeconds())}`
    );
  }
  return (
    `${fecha.getFullYear()}:${dos(fecha.getMonth() + 1)}:${dos(fecha.getDate())} ` +
    `${dos(fecha.getHours())}:${dos(fecha.getMinutes())}:${dos(fecha.getSeconds())}`
  );
}

/** Desfase de `fecha` como `±HH:MM` (OffsetTimeOriginal): el local o `desfaseMin`; en Colombia, `-05:00`. */
export function formatearDesfase(fecha: Date, desfaseMin?: number): string {
  const minutos = desfaseValido(desfaseMin) ? desfaseMin : -fecha.getTimezoneOffset();
  const signo = minutos < 0 ? '-' : '+';
  const abs = Math.abs(minutos);
  return `${signo}${dos(Math.floor(abs / 60))}:${dos(abs % 60)}`;
}

const recortar = (texto: string | undefined): string | undefined => {
  const limpio = texto?.replace(/[^\x20-\x7e]/g, '').trim().slice(0, MAX_TEXTO);
  return limpio ? limpio : undefined;
};

const gpsValido = (gps: GpsExif | undefined): gps is GpsExif =>
  !!gps && Number.isFinite(gps.lat) && Number.isFinite(gps.lon) && Math.abs(gps.lat) <= 90 && Math.abs(gps.lon) <= 180;

/**
 * Espejo de lo que se escribe, con la forma de `metadatos_captura.v1.exif_escrito`: textos recortados a 60 caracteres
 * ASCII imprimibles, `orientation = 1` y `gps` como booleano (nunca coordenadas). Claves opcionales omitidas.
 */
export function espejoExif(datos: DatosExifEscritura): MetadatosCapturaV1['exif_escrito'] {
  const make = recortar(datos.make);
  const model = recortar(datos.model);
  const software = recortar(datos.software ?? SOFTWARE_PWA);
  return {
    ...(make && { make }),
    ...(model && { model }),
    datetime_original: formatearFechaExif(datos.fecha, datos.desfase_min),
    orientation: 1,
    ...(software && { software }),
    gps: gpsValido(datos.gps),
  };
}

type Racional = [number, number];

/** Lo que se usa de `piexifjs` (CommonJS sin tipos). */
interface Piexif {
  TAGS: Record<string, Record<number, { name: string; type: string }>>;
  ImageIFD: Record<string, number>;
  ExifIFD: Record<string, number>;
  GPSIFD: Record<string, number>;
  GPSHelper: { degToDmsRational(grados: number): Racional[] };
  dump(exif: Record<string, Record<number, unknown>>): string;
  insert(exif: string, jpeg: string): string;
}

/** OffsetTimeOriginal (0x9011, EXIF 2.31) no está en la tabla de piexifjs 1.0.6: se registra como ASCII. */
const OFFSET_TIME_ORIGINAL = 36881;

let piexifListo: Piexif | null = null;

/** piexifjs con OffsetTimeOriginal registrado (una vez). */
function cargarPiexif(): Piexif {
  if (piexifListo) return piexifListo;
  const piexif = ((piexifModulo as { default?: unknown } | null)?.default ?? piexifModulo) as Piexif;
  const exif = piexif.TAGS['Exif'];
  if (exif && !exif[OFFSET_TIME_ORIGINAL]) exif[OFFSET_TIME_ORIGINAL] = { name: 'OffsetTimeOriginal', type: 'Ascii' };
  piexifListo = piexif;
  return piexif;
}

async function aBytes(blob: Blob): Promise<Uint8Array> {
  const buffer = typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : await new Response(blob).arrayBuffer();
  return new Uint8Array(buffer);
}

/** Bytes → cadena binaria (latin1), por bloques para no desbordar la pila con `apply`. */
export function aCadenaBinaria(bytes: Uint8Array): string {
  let salida = '';
  for (let i = 0; i < bytes.length; i += 0x8000) salida += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return salida;
}

export function desdeCadenaBinaria(texto: string): Uint8Array {
  const bytes = new Uint8Array(texto.length);
  for (let i = 0; i < texto.length; i++) bytes[i] = texto.charCodeAt(i) & 0xff;
  return bytes;
}

const racional = (valor: number, escala: number): Racional => [Math.round(Math.abs(valor) * escala), escala];

function diccionarioExif(piexif: Piexif, datos: DatosExifEscritura): Record<string, Record<number, unknown>> {
  const espejo = espejoExif(datos);
  const cero: Record<number, unknown> = { [piexif.ImageIFD['Orientation'] as number]: 1 };
  if (espejo.make) cero[piexif.ImageIFD['Make'] as number] = espejo.make;
  if (espejo.model) cero[piexif.ImageIFD['Model'] as number] = espejo.model;
  if (espejo.software) cero[piexif.ImageIFD['Software'] as number] = espejo.software;

  const exif: Record<number, unknown> = {
    [piexif.ExifIFD['DateTimeOriginal'] as number]: espejo.datetime_original,
    [OFFSET_TIME_ORIGINAL]: formatearDesfase(datos.fecha, datos.desfase_min),
  };

  const gps: Record<number, unknown> = {};
  if (gpsValido(datos.gps)) {
    const g = datos.gps;
    const id = piexif.GPSIFD;
    gps[id['GPSVersionID'] as number] = [2, 3, 0, 0];
    gps[id['GPSLatitudeRef'] as number] = g.lat < 0 ? 'S' : 'N';
    gps[id['GPSLatitude'] as number] = piexif.GPSHelper.degToDmsRational(Math.abs(g.lat));
    gps[id['GPSLongitudeRef'] as number] = g.lon < 0 ? 'W' : 'E';
    gps[id['GPSLongitude'] as number] = piexif.GPSHelper.degToDmsRational(Math.abs(g.lon));
    if (g.altitud_m !== undefined && Number.isFinite(g.altitud_m)) {
      gps[id['GPSAltitudeRef'] as number] = g.altitud_m < 0 ? 1 : 0;
      gps[id['GPSAltitude'] as number] = racional(g.altitud_m, 100);
    }
    if (g.precision_m !== undefined && Number.isFinite(g.precision_m) && g.precision_m >= 0) {
      gps[id['GPSHPositioningError'] as number] = racional(g.precision_m, 10);
    }
  }
  return { '0th': cero, Exif: exif, GPS: gps };
}

/**
 * Inserta la lista blanca en `jpeg` (reemplaza cualquier APP1 EXIF previo) y devuelve el Blob final `image/jpeg`.
 * Lanza `exif_no_jpeg` si los bytes no empiezan por SOI.
 */
export async function escribirExif(jpeg: Blob, datos: DatosExifEscritura): Promise<Blob> {
  const bytes = await aBytes(jpeg);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('exif_no_jpeg');
  const piexif = cargarPiexif();
  const binario = piexif.insert(piexif.dump(diccionarioExif(piexif, datos)), aCadenaBinaria(bytes));
  const salida = desdeCadenaBinaria(binario);
  return new Blob([salida.buffer as ArrayBuffer], { type: 'image/jpeg' });
}
