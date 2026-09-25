import { Injectable } from '@angular/core';

/**
 * Lectura de EXIF de un File/Blob con `exifr` (MIT, build `lite`: JPEG y HEIC, TIFF/IFD0, EXIF y GPS). La librería se
 * carga con `import()` la primera vez: no entra en el bundle inicial. La captura en vivo la usa para comprobar lo que
 * escribió (ida y vuelta); la vía galería (T13) la usa para saber qué traía el archivo de origen.
 *
 * `exposicion` es solo para mostrar o para decidir en la UI: NO va al contrato `metadatos_captura.v1`, que no la admite.
 * `gps` sí se lee (para completar la ubicación de una foto de galería con procedencia `exif_archivo`), pero nunca se
 * copia a los metadatos: la ubicación viaja solo en `ingesta_reporte.v1.ubicacion`.
 */

export interface GpsLeido {
  readonly lat: number;
  readonly lon: number;
  readonly alt?: number;
  /** GPSHPositioningError: error horizontal que declara la cámara, en metros. */
  readonly error_m?: number;
  /** GPSDOP: dilución de la precisión (adimensional), cuando la cámara no declara el error en metros. */
  readonly dop?: number;
}

export interface ExposicionLeida {
  /** Segundos (ExposureTime). */
  readonly tiempo_s?: number;
  readonly numero_f?: number;
  readonly iso?: number;
  readonly focal_mm?: number;
  readonly lente?: string;
}

export interface ExifLeido {
  /** true si el archivo trae un bloque EXIF/TIFF legible. */
  readonly presente: boolean;
  readonly make?: string;
  readonly model?: string;
  /** DateTimeOriginal crudo, `YYYY:MM:DD HH:MM:SS` (hora local de la cámara, sin zona). */
  readonly datetime_original?: string;
  /** OffsetTimeOriginal (`-05:00`) si viene. */
  readonly offset?: string;
  readonly gps?: GpsLeido;
  /** Orientation 1..8. */
  readonly orientation?: number;
  readonly software?: string;
  readonly exposicion?: ExposicionLeida;
}

const SIN_EXIF: ExifLeido = { presente: false };

interface ExifrLite {
  parse(entrada: ArrayBuffer | Uint8Array, opciones: Record<string, unknown>): Promise<Record<string, unknown> | undefined>;
}

let exifrCargado: Promise<ExifrLite> | null = null;

function cargarExifr(): Promise<ExifrLite> {
  exifrCargado ??= import('exifr/dist/lite.esm.mjs').then((m) => ((m as { default?: ExifrLite }).default ?? (m as unknown as ExifrLite)));
  return exifrCargado;
}

const OPCIONES = {
  tiff: true,
  ifd0: true,
  exif: true,
  gps: true,
  ifd1: false,
  interop: false,
  xmp: false,
  icc: false,
  iptc: false,
  jfif: false,
  mergeOutput: true,
  reviveValues: false,
  translateValues: false,
  translateKeys: true,
};

const texto = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const limpio = v.replace(/\0+$/, '').trim();
  return limpio || undefined;
};
const numero = (v: unknown): number | undefined => {
  const n = Array.isArray(v) ? Number(v[0]) : Number(v);
  return typeof v !== 'boolean' && v !== null && v !== undefined && Number.isFinite(n) ? n : undefined;
};
const entero = (v: unknown, min: number, max: number): number | undefined => {
  const n = numero(v);
  return n !== undefined && Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

/** Crudo de exifr (`mergeOutput`, sin revivir valores) → `ExifLeido`. Puro; tolera claves ausentes o de otro tipo. */
export function interpretarExif(crudo: Record<string, unknown> | undefined | null): ExifLeido {
  if (!crudo || !Object.keys(crudo).length) return SIN_EXIF;
  const lat = numero(crudo['latitude']);
  const lon = numero(crudo['longitude']);
  const altBruta = numero(crudo['GPSAltitude']);
  const altRef = numero(crudo['GPSAltitudeRef']);
  const errorM = numero(crudo['GPSHPositioningError']);
  const dop = numero(crudo['GPSDOP']);
  const gps: GpsLeido | undefined =
    lat !== undefined && lon !== undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? {
          lat,
          lon,
          ...(altBruta !== undefined && { alt: altRef === 1 ? -altBruta : altBruta }),
          ...(errorM !== undefined && errorM >= 0 && { error_m: errorM }),
          ...(dop !== undefined && dop > 0 && { dop }),
        }
      : undefined;
  const exposicion: ExposicionLeida = {
    ...(numero(crudo['ExposureTime']) !== undefined && { tiempo_s: numero(crudo['ExposureTime']) }),
    ...(numero(crudo['FNumber']) !== undefined && { numero_f: numero(crudo['FNumber']) }),
    ...(numero(crudo['ISO'] ?? crudo['ISOSpeedRatings']) !== undefined && { iso: numero(crudo['ISO'] ?? crudo['ISOSpeedRatings']) }),
    ...(numero(crudo['FocalLength']) !== undefined && { focal_mm: numero(crudo['FocalLength']) }),
    ...(texto(crudo['LensModel']) && { lente: texto(crudo['LensModel']) }),
  };
  const fecha = texto(crudo['DateTimeOriginal']);
  return {
    presente: true,
    ...(texto(crudo['Make']) && { make: texto(crudo['Make']) }),
    ...(texto(crudo['Model']) && { model: texto(crudo['Model']) }),
    ...(fecha && /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/.test(fecha) && { datetime_original: fecha }),
    ...(texto(crudo['OffsetTimeOriginal']) && { offset: texto(crudo['OffsetTimeOriginal']) }),
    ...(gps && { gps }),
    ...(entero(crudo['Orientation'], 1, 8) !== undefined && { orientation: entero(crudo['Orientation'], 1, 8) }),
    ...(texto(crudo['Software']) && { software: texto(crudo['Software']) }),
    ...(Object.keys(exposicion).length && { exposicion }),
  };
}

/** Lee el EXIF de un File/Blob o de sus bytes. Un archivo sin EXIF o ilegible → `{ presente: false }`; nunca lanza. */
export async function leerExif(archivo: Blob | ArrayBuffer | Uint8Array): Promise<ExifLeido> {
  try {
    const bytes =
      archivo instanceof Uint8Array || archivo instanceof ArrayBuffer
        ? archivo
        : typeof archivo.arrayBuffer === 'function'
          ? await archivo.arrayBuffer()
          : await new Response(archivo).arrayBuffer();
    const exifr = await cargarExifr();
    return interpretarExif(await exifr.parse(bytes, OPCIONES));
  } catch {
    return SIN_EXIF;
  }
}

/** Envoltura inyectable de `leerExif` (la galería de T13 la sustituye en sus pruebas). */
@Injectable({ providedIn: 'root' })
export class ExifLecturaService {
  leer(archivo: Blob | ArrayBuffer | Uint8Array): Promise<ExifLeido> {
    return leerExif(archivo);
  }
}
