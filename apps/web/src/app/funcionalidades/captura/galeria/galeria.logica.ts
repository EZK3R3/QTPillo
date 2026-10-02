import { formatearNumero } from '../../../compartido/ui/formato-es-co';
import type { DatosExifEscritura } from '../servicios/exif-escritura';
import type { ExifLeido, GpsLeido } from '../servicios/exif-lectura.service';
import type { PosicionGps } from '../servicios/gps.service';
import type { EntradaMetadatosGaleria, MimeOrigen, Procedencia, ProcedenciaGaleria } from '../servicios/metadatos-captura';
import { PRECISION_CIUDAD_M, type CiudadCatalogo, type EscenarioDemo, type MomentoEscenario } from './escenarios-demo';

/**
 * Lógica pura de la galería de la captura (modo demo, DA-61): formato del archivo por sus bytes, fechas en la hora de
 * Colombia, momento de un escenario, precisión del GPS del EXIF, lo que se completa y con qué procedencia, las filas
 * del panel «Lo que trae tu foto» y los datos finales que se escriben en el JPEG y en `metadatos_captura.v1`.
 */

/** Colombia: UTC−05:00 todo el año (sin horario de verano). */
export const DESFASE_BOGOTA_MIN = -300;
const MS_MINUTO = 60_000;
const MS_DIA = 86_400_000;

/** `accept` del selector de archivos: los MIME que admite `metadatos_captura.v1.archivo.mime_origen`. */
export const ACEPTA_GALERIA = 'image/jpeg,image/png,image/webp,image/heic,image/heif';

/**
 * `accept` del selector de la galería secundaria compartida: suma los videos de Testimonio. Incluye `video/quicktime`
 * (`.mov` de iOS) para que el selector no quede ciego en iPhone; la validación dura de Testimonio acepta solo los MIME
 * que la plataforma previsualiza y que coinciden con `limites_clip.v1` (`video/mp4`, `video/webm`).
 */
export const ACEPTA_TESTIMONIO_VIDEO = 'video/mp4,video/webm,video/quicktime';

/** MIME de video que Testimonio acepta tras validar (los previsualizables en la PWA). */
export const MIMES_TESTIMONIO = ['video/mp4', 'video/webm'] as const;
export type MimeTestimonio = (typeof MIMES_TESTIMONIO)[number];

/** MIME de video que el selector puede aportar (incluye `.mov` de iOS, que puede caer a error legible). */
export const MIMES_VIDEO_TESTIMONIO = ['video/mp4', 'video/webm', 'video/quicktime'] as const;
export type MimeVideoTestimonio = (typeof MIMES_VIDEO_TESTIMONIO)[number];

/** Tamaño máximo del archivo que se intenta abrir (memoria del navegador al decodificar). */
export const LIMITE_ARCHIVO_BYTES = 40 * 1024 * 1024;

const dos = (n: number) => String(n).padStart(2, '0');
const redondear = (v: number, decimales: number) => Math.round(v * 10 ** decimales) / 10 ** decimales;

// ---------------------------------------------------------------------------------------------------------------------
// Formato del archivo
// ---------------------------------------------------------------------------------------------------------------------

const MARCAS_HEIC = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'];
const MARCAS_HEIF = ['mif1', 'msf1', 'heif'];

const ascii = (bytes: Uint8Array, desde: number, largo: number) => String.fromCharCode(...bytes.subarray(desde, desde + largo));

/**
 * MIME real del archivo por su cabecera (no por la extensión ni solo por `File.type`, que en Windows suele venir vacío
 * para HEIC): JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF….WEBP`, HEIC/HEIF `….ftyp<marca>`. Una marca
 * genérica (`mif1`) cuenta como HEIC si el navegador lo declaró así. Cualquier otro formato → null.
 */
export function detectarMime(cabecera: Uint8Array, declarado = ''): MimeOrigen | null {
  const b = cabecera;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const marca = ascii(b, 8, 4).toLowerCase();
    if (MARCAS_HEIC.includes(marca)) return 'image/heic';
    if (MARCAS_HEIF.includes(marca)) return declarado.toLowerCase() === 'image/heic' ? 'image/heic' : 'image/heif';
  }
  return null;
}

const MARCAS_MP4 = ['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'mmp4', 'm4v ', 'msnv', 'ndas', 'ndsc'];

/** Un MIME sin parámetros (`video/mp4; codecs=…` → `video/mp4`), en minúsculas. */
const normalizarMime = (mime: string): string => (mime.split(';')[0] ?? '').trim().toLowerCase();

/**
 * MIME real de un video por su cabecera (no por la extensión ni solo por `File.type`): WebM/Matroska `1A 45 DF A3`;
 * MP4/QuickTime con la caja `ftyp` y una marca reconocida (`qt  ` → QuickTime; `isom`/`mp42`/… → MP4). Las marcas de
 * imagen (`heic`, `mif1`, …) devuelven null: no se confunden con video.
 */
export function detectarMimeVideo(cabecera: Uint8Array): MimeVideoTestimonio | null {
  const b = cabecera;
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const marca = ascii(b, 8, 4).toLowerCase();
    if (marca === 'qt  ') return 'video/quicktime';
    if (MARCAS_MP4.includes(marca)) return 'video/mp4';
  }
  return null;
}

/** true si el MIME declarado es un video que Testimonio puede intentar (level de selector/picker). */
export function esVideoTestimonio(mime: string): mime is MimeVideoTestimonio {
  return (MIMES_VIDEO_TESTIMONIO as readonly string[]).includes(normalizarMime(mime));
}

/** La PWA convierte a JPEG todo lo que no llega como JPEG (PNG, WebP, HEIC, HEIF). */
export const esConvertido = (mime: MimeOrigen): boolean => mime !== 'image/jpeg';

// ---------------------------------------------------------------------------------------------------------------------
// Fechas en la hora de Colombia
// ---------------------------------------------------------------------------------------------------------------------

/** Instante → `YYYY-MM-DDTHH:MM:SS` en la hora de Colombia (el formato de `<input type="datetime-local" step="1">`). */
export function aLocalBogota(fecha: Date): string {
  const p = new Date(fecha.getTime() + DESFASE_BOGOTA_MIN * MS_MINUTO);
  return (
    `${p.getUTCFullYear()}-${dos(p.getUTCMonth() + 1)}-${dos(p.getUTCDate())}` +
    `T${dos(p.getUTCHours())}:${dos(p.getUTCMinutes())}:${dos(p.getUTCSeconds())}`
  );
}

/**
 * `YYYY-MM-DDTHH:MM[:SS[.mmm]]` en la hora de Colombia → instante (los milisegundos que añaden algunos navegadores al
 * normalizar el `datetime-local` se ignoran); null si no es una fecha real (31 de febrero, año < 2000).
 */
export function desdeLocalBogota(valor: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/.exec(valor.trim());
  if (!m) return null;
  const [anio, mes, dia, hora, minuto, segundo] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number) as [number, number, number, number, number, number];
  if (anio < 2000 || anio > 2100 || hora > 23 || minuto > 59 || segundo > 59) return null;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, segundo) - DESFASE_BOGOTA_MIN * MS_MINUTO);
  return aLocalBogota(fecha) === `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${dos(segundo)}` ? fecha : null;
}

/**
 * DateTimeOriginal del EXIF (`YYYY:MM:DD HH:MM:SS`, hora de pared de la cámara) → instante. Con OffsetTimeOriginal
 * (`±HH:MM`) se usa ese desfase; sin él se asume la hora de Colombia (el caso de un teléfono configurado aquí).
 */
export function fechaDesdeExif(datetime: string, offset?: string): Date | null {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(datetime.trim());
  if (!m) return null;
  const local = desdeLocalBogota(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`);
  if (!local) return null;
  const o = /^([+-])(\d{2}):?(\d{2})$/.exec((offset ?? '').trim());
  if (!o) return local;
  const desfase = (o[1] === '-' ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3]));
  if (Math.abs(desfase) > 14 * 60) return local;
  return new Date(local.getTime() + (DESFASE_BOGOTA_MIN - desfase) * MS_MINUTO);
}

/** Día ISO (1 = lunes … 7 = domingo) de un instante en la hora de Colombia. */
export function diaSemanaBogota(fecha: Date): number {
  const dia = new Date(fecha.getTime() + DESFASE_BOGOTA_MIN * MS_MINUTO).getUTCDay();
  return dia === 0 ? 7 : dia;
}

/** Instante del momento de un escenario, nunca posterior a `ahora`. */
export function resolverMomento(momento: MomentoEscenario, ahora: Date): Date {
  const hoy = aLocalBogota(ahora).slice(0, 10);
  let resultado: Date;
  switch (momento.tipo) {
    case 'fecha_fija':
      resultado = desdeLocalBogota(momento.local) ?? ahora;
      break;
    case 'hace_dias': {
      const base = desdeLocalBogota(`${hoy}T${momento.hora}:00`) ?? ahora;
      resultado = new Date(base.getTime() - Math.max(0, momento.dias) * MS_DIA);
      break;
    }
    case 'ultimo_dia_semana': {
      const base = desdeLocalBogota(`${hoy}T${momento.hora}:00`) ?? ahora;
      const atras = (diaSemanaBogota(base) - momento.dia + 7) % 7;
      resultado = new Date(base.getTime() - atras * MS_DIA);
      if (resultado.getTime() > ahora.getTime()) resultado = new Date(resultado.getTime() - 7 * MS_DIA);
      break;
    }
  }
  return resultado.getTime() > ahora.getTime() ? ahora : resultado;
}

export type ErrorFecha = 'vacia' | 'invalida' | 'futura';

export const MENSAJES_FECHA: Readonly<Record<ErrorFecha, string>> = {
  vacia: 'Escribe la fecha y la hora de la foto.',
  invalida: 'Esa fecha no es válida. Revisa el día, el mes y la hora.',
  futura: 'La fecha no puede ser posterior a este momento.',
};

/** Fecha escrita en el formulario → instante; nunca posterior a `ahora` (DA-61: la UI lo limita, la base no). */
export function validarFecha(valor: string, ahora: Date): { readonly instante: Date } | { readonly error: ErrorFecha } {
  if (!valor.trim()) return { error: 'vacia' };
  const instante = desdeLocalBogota(valor);
  if (!instante) return { error: 'invalida' };
  if (instante.getTime() > ahora.getTime()) return { error: 'futura' };
  return { instante };
}

// ---------------------------------------------------------------------------------------------------------------------
// Lo que se completa
// ---------------------------------------------------------------------------------------------------------------------

/** De dónde salió la fecha del formulario. */
export type OrigenFecha = 'exif' | 'archivo' | 'ahora' | 'escenario' | 'persona';

export interface FechaElegida {
  /** Valor del `datetime-local` (hora de Colombia). */
  readonly valor: string;
  readonly origen: OrigenFecha;
  readonly procedencia: ProcedenciaGaleria;
  /** Clave del escenario si la fecha salió de uno. */
  readonly escenario?: string;
}

const PROCEDENCIA_FECHA: Readonly<Record<OrigenFecha, ProcedenciaGaleria>> = {
  exif: 'exif_archivo',
  archivo: 'generado',
  ahora: 'generado',
  escenario: 'generado',
  persona: 'manual',
};

export const fechaElegida = (valor: string, origen: OrigenFecha, escenario?: string): FechaElegida => ({
  valor,
  origen,
  procedencia: PROCEDENCIA_FECHA[origen],
  ...(escenario && { escenario }),
});

/**
 * Fecha con la que arranca el formulario: DateTimeOriginal del EXIF (`exif_archivo`) si es válida y no posterior a
 * `ahora`; si no, la fecha de modificación del archivo (`generado`); si tampoco, este momento (`generado`).
 * `exif_futura` avisa que el EXIF traía una fecha posterior a ahora y se descartó.
 */
export function fechaInicial(exif: ExifLeido, ultimaModificacion: number | null, ahora: Date): { readonly fecha: FechaElegida; readonly exif_futura: boolean } {
  const deExif = exif.datetime_original ? fechaDesdeExif(exif.datetime_original, exif.offset) : null;
  if (deExif && deExif.getTime() <= ahora.getTime()) return { fecha: fechaElegida(aLocalBogota(deExif), 'exif'), exif_futura: false };
  const exif_futura = deExif !== null;
  if (typeof ultimaModificacion === 'number' && Number.isFinite(ultimaModificacion) && ultimaModificacion > 0 && ultimaModificacion <= ahora.getTime()) {
    return { fecha: fechaElegida(aLocalBogota(new Date(ultimaModificacion)), 'archivo'), exif_futura };
  }
  return { fecha: fechaElegida(aLocalBogota(ahora), 'ahora'), exif_futura };
}

/** Error equivalente de rango (m) del GPS civil con el que se estima la precisión a partir del DOP del EXIF. */
export const UERE_M = 5;
/** Precisión declarada cuando el EXIF trae coordenadas sin error ni DOP. */
export const PRECISION_EXIF_SIN_DATO_M = 30;

/**
 * Precisión de un GPS del EXIF: GPSHPositioningError si la cámara lo declaró (`exif_archivo`); si no, DOP × 5 m
 * (`generado`); si tampoco, 30 m (`generado`).
 */
export function precisionDesdeExif(gps: GpsLeido): { readonly precision_m: number; readonly procedencia: ProcedenciaGaleria } {
  if (gps.error_m !== undefined && Number.isFinite(gps.error_m) && gps.error_m >= 0) {
    return { precision_m: redondear(Math.min(gps.error_m, 999_999.9), 1), procedencia: 'exif_archivo' };
  }
  if (gps.dop !== undefined && Number.isFinite(gps.dop) && gps.dop > 0) {
    return { precision_m: redondear(Math.max(1, gps.dop * UERE_M), 1), procedencia: 'generado' };
  }
  return { precision_m: PRECISION_EXIF_SIN_DATO_M, procedencia: 'generado' };
}

export type FuenteUbicacion = 'exif' | 'dispositivo' | 'escenario' | 'ciudad';

export interface UbicacionElegida {
  readonly fuente: FuenteUbicacion;
  readonly lat: number;
  readonly lon: number;
  readonly altitud_m?: number;
  readonly precision_m: number;
  readonly procedencia: ProcedenciaGaleria;
  readonly procedencia_precision: ProcedenciaGaleria;
  /** Nombre del escenario o de la ciudad elegida. */
  readonly etiqueta?: string;
  readonly escenario?: string;
}

export function ubicacionDeExif(gps: GpsLeido): UbicacionElegida {
  const precision = precisionDesdeExif(gps);
  return {
    fuente: 'exif',
    lat: gps.lat,
    lon: gps.lon,
    ...(gps.alt !== undefined && Number.isFinite(gps.alt) && { altitud_m: gps.alt }),
    precision_m: precision.precision_m,
    procedencia: 'exif_archivo',
    procedencia_precision: precision.procedencia,
  };
}

export function ubicacionDeDispositivo(p: PosicionGps): UbicacionElegida {
  return {
    fuente: 'dispositivo',
    lat: p.lat,
    lon: p.lon,
    ...(p.altitud_m !== undefined && { altitud_m: p.altitud_m }),
    precision_m: redondear(Math.max(0, p.precision_m), 1),
    procedencia: 'gps_dispositivo',
    procedencia_precision: 'gps_dispositivo',
  };
}

export function ubicacionDeEscenario(e: EscenarioDemo): UbicacionElegida {
  return {
    fuente: 'escenario',
    lat: e.ubicacion.lat,
    lon: e.ubicacion.lon,
    precision_m: e.precision_m,
    procedencia: 'generado',
    procedencia_precision: 'generado',
    etiqueta: e.titulo,
    escenario: e.clave,
  };
}

/** Centro de una ciudad del catálogo: la persona declara la ciudad (`manual`); la precisión la fija la PWA. */
export function ubicacionDeCiudad(c: CiudadCatalogo): UbicacionElegida {
  return {
    fuente: 'ciudad',
    lat: c.centro.lat,
    lon: c.centro.lon,
    precision_m: PRECISION_CIUDAD_M,
    procedencia: 'manual',
    procedencia_precision: 'generado',
    etiqueta: c.nombre,
  };
}

/** Lo que el formulario «Completa lo que falta» entrega al resto de la galería. */
export interface Completado {
  readonly fecha: FechaElegida;
  /** Instante válido (no posterior a ahora) o null con `error_fecha`. */
  readonly instante: Date | null;
  readonly error_fecha: ErrorFecha | null;
  readonly ubicacion: UbicacionElegida | null;
}

/** El escenario que viaja en `escenario_demo`: el de la ubicación o, si no, el que puso la fecha. */
export function escenarioDe(c: Completado): string | undefined {
  return c.ubicacion?.escenario ?? c.fecha.escenario;
}

export const completo = (c: Completado | null): c is Completado & { readonly instante: Date; readonly ubicacion: UbicacionElegida } =>
  !!c && c.instante !== null && c.ubicacion !== null;

// ---------------------------------------------------------------------------------------------------------------------
// Datos finales (EXIF del JPEG y metadatos_captura.v1)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Lista blanca que se escribe en el JPEG final: Make/Model del EXIF del archivo si existían (nunca inventados), la fecha
 * elegida en la hora de Colombia (OffsetTimeOriginal −05:00), el GPS elegido con su precisión y Orientation = 1 y
 * Software = QTPillo PWA (los pone `escribirExif`).
 */
export function datosExifFinales(exif: ExifLeido, instante: Date, ubicacion: UbicacionElegida): DatosExifEscritura {
  return {
    ...(exif.make && { make: exif.make }),
    ...(exif.model && { model: exif.model }),
    fecha: instante,
    desfase_min: DESFASE_BOGOTA_MIN,
    gps: {
      lat: ubicacion.lat,
      lon: ubicacion.lon,
      precision_m: ubicacion.precision_m,
      ...(ubicacion.altitud_m !== undefined && { altitud_m: ubicacion.altitud_m }),
    },
  };
}

/** Procedencias para `construirMetadatosGaleria`: marca y modelo solo salen del archivo; la orientación, del archivo o asumida. */
export function procedenciasFinales(exif: ExifLeido, completado: Completado, ubicacion: UbicacionElegida): EntradaMetadatosGaleria['procedencia'] {
  return {
    capturado_en: completado.fecha.procedencia,
    ubicacion: ubicacion.procedencia,
    ...(exif.make && { make: 'exif_archivo' as const }),
    ...(exif.model && { model: 'exif_archivo' as const }),
    orientacion: exif.orientation !== undefined ? 'exif_archivo' : 'generado',
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Panel «Lo que trae tu foto»
// ---------------------------------------------------------------------------------------------------------------------

export type ProcedenciaVista = Procedencia | 'ausente';

export const ETIQUETAS_PROCEDENCIA: Readonly<Record<ProcedenciaVista, string>> = {
  camara: 'Cámara en vivo',
  exif_archivo: 'Del archivo',
  gps_dispositivo: 'Del dispositivo',
  generado: 'Generado',
  manual: 'Escrito por ti',
  ausente: 'No disponible',
};

export type ClaveFila = 'capturado_en' | 'ubicacion' | 'precision' | 'make' | 'model' | 'orientacion';

export interface FilaParidad {
  readonly clave: ClaveFila;
  readonly etiqueta: string;
  /** Lo que se enviará, listo para mostrar; null si todavía no hay dato. */
  readonly valor: string | null;
  readonly procedencia: ProcedenciaVista;
  /** Cómo obtiene ese dato una captura en vivo (paridad). */
  readonly en_vivo: Procedencia;
}

export interface FilaInformativa {
  readonly etiqueta: string;
  readonly valor: string;
}

const FECHA_HORA_BOGOTA = new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: 'medium' });

export const formatearInstante = (instante: Date): string => FECHA_HORA_BOGOTA.format(instante);

/** `6,2502° N · 75,5685° O` (4 decimales, coma decimal). */
export function formatearCoordenadas(lat: number, lon: number): string {
  return `${formatearNumero(Math.abs(lat), 4)}° ${lat < 0 ? 'S' : 'N'} · ${formatearNumero(Math.abs(lon), 4)}° ${lon < 0 ? 'O' : 'E'}`;
}

const ORIENTACIONES: Readonly<Record<number, string>> = {
  1: 'Normal',
  2: 'Espejada',
  3: 'Girada 180°',
  4: 'Espejada y girada 180°',
  5: 'Espejada y girada 90°',
  6: 'Girada 90° a la derecha',
  7: 'Espejada y girada 90°',
  8: 'Girada 90° a la izquierda',
};

/** La orientación del archivo (ya aplicada a los píxeles: el JPEG final siempre es 1) o «Normal (asumida)». */
export function describirOrientacion(orientacion: number | undefined): string {
  if (orientacion === undefined) return 'Normal (asumida)';
  const texto = ORIENTACIONES[orientacion] ?? 'Normal';
  return orientacion === 1 ? texto : `${texto} (corregida)`;
}

const recortar = (texto: string, max = 60) => (texto.length > max ? `${texto.slice(0, max - 1)}…` : texto);

/** Filas del panel: lo que se enviará, de dónde sale y cómo lo obtendría una captura en vivo. */
export function filasParidad(exif: ExifLeido, completado: Completado | null): FilaParidad[] {
  const ubicacion = completado?.ubicacion ?? null;
  const instante = completado?.instante ?? null;
  return [
    {
      clave: 'capturado_en',
      etiqueta: 'Fecha y hora',
      valor: instante ? formatearInstante(instante) : null,
      procedencia: instante && completado ? completado.fecha.procedencia : 'ausente',
      en_vivo: 'camara',
    },
    {
      clave: 'ubicacion',
      etiqueta: 'Ubicación',
      valor: ubicacion ? `${formatearCoordenadas(ubicacion.lat, ubicacion.lon)}${ubicacion.etiqueta ? ` · ${ubicacion.etiqueta}` : ''}` : null,
      procedencia: ubicacion?.procedencia ?? 'ausente',
      en_vivo: 'gps_dispositivo',
    },
    {
      clave: 'precision',
      etiqueta: 'Precisión del GPS',
      valor: ubicacion ? `± ${formatearNumero(ubicacion.precision_m, ubicacion.precision_m < 10 ? 1 : 0)} m` : null,
      procedencia: ubicacion?.procedencia_precision ?? 'ausente',
      en_vivo: 'gps_dispositivo',
    },
    {
      clave: 'make',
      etiqueta: 'Marca',
      valor: exif.make ? recortar(exif.make) : null,
      procedencia: exif.make ? 'exif_archivo' : 'ausente',
      en_vivo: 'generado',
    },
    {
      clave: 'model',
      etiqueta: 'Modelo',
      valor: exif.model ? recortar(exif.model) : null,
      procedencia: exif.model ? 'exif_archivo' : 'ausente',
      en_vivo: 'generado',
    },
    {
      clave: 'orientacion',
      etiqueta: 'Orientación',
      valor: describirOrientacion(exif.orientation),
      procedencia: exif.orientation !== undefined ? 'exif_archivo' : 'generado',
      en_vivo: 'camara',
    },
  ];
}

/** Cuántos de los datos del panel venían en el archivo (independiente de lo que se elija después). */
export function datosDelArchivo(exif: ExifLeido): { readonly presentes: number; readonly total: number } {
  const fecha = exif.datetime_original ? fechaDesdeExif(exif.datetime_original, exif.offset) !== null : false;
  const presentes = [fecha, !!exif.gps, exif.gps?.error_m !== undefined, !!exif.make, !!exif.model, exif.orientation !== undefined].filter(Boolean).length;
  return { presentes, total: 6 };
}

/** Datos de la exposición y el software del archivo: solo para mostrar; no se envían. */
export function filasInformativas(exif: ExifLeido): FilaInformativa[] {
  const e = exif.exposicion ?? {};
  const filas: FilaInformativa[] = [];
  if (e.tiempo_s !== undefined && e.tiempo_s > 0) {
    filas.push({ etiqueta: 'Tiempo de exposición', valor: e.tiempo_s < 1 ? `1/${Math.round(1 / e.tiempo_s)} s` : `${formatearNumero(e.tiempo_s, 1)} s` });
  }
  if (e.numero_f !== undefined && e.numero_f > 0) filas.push({ etiqueta: 'Apertura', valor: `f/${formatearNumero(e.numero_f, 1)}` });
  if (e.iso !== undefined && e.iso > 0) filas.push({ etiqueta: 'ISO', valor: String(Math.round(e.iso)) });
  if (e.focal_mm !== undefined && e.focal_mm > 0) filas.push({ etiqueta: 'Distancia focal', valor: `${formatearNumero(e.focal_mm, 1)} mm` });
  if (e.lente) filas.push({ etiqueta: 'Lente', valor: recortar(e.lente) });
  if (exif.software) filas.push({ etiqueta: 'Software del archivo', valor: recortar(exif.software) });
  return filas;
}
