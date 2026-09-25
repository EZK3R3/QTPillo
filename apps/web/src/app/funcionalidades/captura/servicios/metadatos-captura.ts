import type { MetadatosCapturaV1 } from '@contratos/generated/ts/metadatos_captura.v1';

/**
 * Metadatos de la captura (`metadatos_captura.v1`, T10). Puro: recibe los ajustes de la pista, el dispositivo y el
 * espejo del EXIF escrito, y devuelve el objeto del contrato sin `null` (las claves opcionales se omiten). Nunca lleva
 * coordenadas, nombre de archivo ni el User-Agent completo.
 *
 * Procedencia (`campos`) en la vía `camara`:
 * - `capturado_en: camara` (reloj del dispositivo en el instante del disparo) y `ubicacion: gps_dispositivo`.
 * - `orientacion: camara`: el fotograma sale del sensor ya orientado; la PWA escribe Orientation = 1.
 * - `make`/`model: generado`. Un fotograma de `getUserMedia` no trae EXIF: la PWA los completa desde UA Client Hints
 *   (`model`) y, para `make`, desde una tabla corta de prefijos de modelo o la plataforma. Son datos del dispositivo,
 *   no de la cámara, por eso nunca `camara`; y como la PWA los completó, entran en `campos_completados`.
 *
 * Procedencia en la vía `galeria` (modo demo, `construirMetadatosGaleria`): `exif_archivo` para lo que trae el EXIF del
 * archivo elegido; `gps_dispositivo` para la ubicación actual del teléfono; `generado` para lo que completa la PWA
 * (fecha de modificación del archivo, escenario de demo, orientación asumida) y `manual` para lo que escribe o elige la
 * persona (fecha editada, ciudad del catálogo). Nunca `camara`. Marca y modelo solo si venían en el archivo.
 */

export type Dispositivo = MetadatosCapturaV1['dispositivo'];
export type CamaraMetadatos = NonNullable<MetadatosCapturaV1['camara']>;
export type ExifEscrito = MetadatosCapturaV1['exif_escrito'];
export type ObjetivoMetadatos = NonNullable<MetadatosCapturaV1['objetivo']>;

/** Lo que se usa de `MediaStreamTrack.getSettings()` (zoom y torch son de Image Capture, no están en todos los tipos). */
export interface AjustesPista {
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  readonly facingMode?: string;
  readonly zoom?: number;
  readonly torch?: boolean;
}

const FACING: readonly CamaraMetadatos['facing_mode'][] = ['user', 'environment', 'left', 'right'];
const MAX_PLATAFORMA = 40;
const MAX_MODELO = 60;

const enRango = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const lado = (n: unknown): number | undefined => (enRango(n, 1, 8192) ? Math.round(n) : undefined);

/**
 * `getSettings()` → `metadatos_captura.v1.camara`. Ancho y alto son obligatorios: si la pista no los informa se usan
 * los del fotograma (`respaldo`, `video.videoWidth/videoHeight`). Valores fuera de rango se omiten.
 */
export function camaraDesdeAjustes(ajustes: AjustesPista | null | undefined, respaldo: { ancho: number; alto: number }): CamaraMetadatos {
  const a = ajustes ?? {};
  const ancho = lado(a.width) ?? lado(respaldo.ancho) ?? 1;
  const alto = lado(a.height) ?? lado(respaldo.alto) ?? 1;
  const facing = FACING.find((f) => f === a.facingMode);
  return {
    ancho_px: ancho,
    alto_px: alto,
    ...(enRango(a.frameRate, 0, 240) && { fps: Math.round(a.frameRate * 100) / 100 }),
    ...(facing && { facing_mode: facing }),
    ...(enRango(a.zoom, 0, 100) && { zoom: a.zoom }),
    ...(typeof a.torch === 'boolean' && { torch: a.torch }),
  };
}

/** Lo que se lee de `navigator` (inyectable para las pruebas). */
export interface NavegadorDispositivo {
  readonly platform?: string;
  readonly userAgentData?: {
    readonly platform?: string;
    readonly mobile?: boolean;
    getHighEntropyValues?(claves: string[]): Promise<{ model?: string; platform?: string; mobile?: boolean }>;
  };
}

const limpiar = (texto: unknown, max: number): string | undefined => {
  if (typeof texto !== 'string') return undefined;
  // Sin caracteres de control (códigos < 32 y 127).
  const imprimible = [...texto].filter((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127).join('');
  const limpio = imprimible.trim().slice(0, max).trim();
  return limpio || undefined;
};

/**
 * Plataforma, modelo y si es móvil por UA Client Hints (`getHighEntropyValues(['model','platform','mobile'])`); sin
 * UA-CH (Safari, Firefox) solo la plataforma de `navigator.platform`. NUNCA el User-Agent completo. Modelo ≤ 60.
 */
export async function leerDispositivo(nav: NavegadorDispositivo | null | undefined): Promise<Dispositivo> {
  const uach = nav?.userAgentData;
  let alta: { model?: string; platform?: string; mobile?: boolean } = {};
  try {
    alta = (await uach?.getHighEntropyValues?.(['model', 'platform', 'mobile'])) ?? {};
  } catch {
    alta = {};
  }
  const plataforma = limpiar(alta.platform ?? uach?.platform ?? nav?.platform, MAX_PLATAFORMA);
  const modelo = limpiar(alta.model, MAX_MODELO);
  const movil = typeof alta.mobile === 'boolean' ? alta.mobile : typeof uach?.mobile === 'boolean' ? uach.mobile : undefined;
  return {
    ...(plataforma && { plataforma }),
    ...(modelo && { modelo }),
    ...(movil !== undefined && { movil }),
  };
}

const FABRICANTES: readonly (readonly [RegExp, string])[] = [
  [/^pixel\b/i, 'Google'],
  [/^(sm-|galaxy\b)/i, 'samsung'],
  [/^(redmi|poco|mi\s|xiaomi)/i, 'Xiaomi'],
  [/^(moto|motorola|xt\d{4})/i, 'motorola'],
  [/^(cph\d{4}|oppo)/i, 'OPPO'],
  [/^(rmx\d{4}|realme)/i, 'realme'],
  [/^vivo\b/i, 'vivo'],
  [/^huawei\b/i, 'HUAWEI'],
  [/^oneplus\b/i, 'OnePlus'],
  [/^(iphone|ipad)/i, 'Apple'],
];

/** Fabricante probable del modelo o de la plataforma (`iOS`/`macOS` → Apple); `undefined` si no se sabe. */
export function fabricanteProbable(dispositivo: Dispositivo): string | undefined {
  const modelo = dispositivo.modelo ?? '';
  for (const [patron, fabricante] of FABRICANTES) if (modelo && patron.test(modelo)) return fabricante;
  if (/^(ios|ipados|iphone|ipad|macos|macintel)$/i.test(dispositivo.plataforma ?? '')) return 'Apple';
  return undefined;
}

/** Make/Model que la PWA escribe en el EXIF de una foto de cámara (derivados del dispositivo; ver cabecera). */
export function marcaYModelo(dispositivo: Dispositivo): { make?: string; model?: string } {
  const make = fabricanteProbable(dispositivo);
  const model = dispositivo.modelo ?? (make === 'Apple' ? limpiar(dispositivo.plataforma, MAX_MODELO) : undefined);
  return { ...(make && { make }), ...(model && { model }) };
}

export interface EntradaMetadatosCamara {
  readonly dispositivo: Dispositivo;
  readonly camara: CamaraMetadatos;
  readonly exif: ExifEscrito;
  readonly objetivo?: ObjetivoMetadatos;
  readonly escenario_demo?: string;
}

/** `metadatos_captura.v1` de la vía `camara` (con `camara`, sin `archivo`, sin coordenadas). */
export function construirMetadatosCamara(e: EntradaMetadatosCamara): MetadatosCapturaV1 {
  const completados: MetadatosCapturaV1['campos_completados'] = [];
  if (e.exif.make) completados.push('make');
  if (e.exif.model) completados.push('model');
  return {
    version: 1,
    via: 'camara',
    dispositivo: { ...e.dispositivo },
    camara: { ...e.camara },
    exif_escrito: { ...e.exif },
    campos: {
      capturado_en: 'camara',
      ubicacion: 'gps_dispositivo',
      ...(e.exif.make && { make: 'generado' as const }),
      ...(e.exif.model && { model: 'generado' as const }),
      ...(e.exif.orientation !== undefined && { orientacion: 'camara' as const }),
    },
    campos_completados: completados,
    ...(e.objetivo && { objetivo: { ...e.objetivo, bbox: [...e.objetivo.bbox] } }),
    ...(e.escenario_demo && /^[a-z0-9_]{3,40}$/.test(e.escenario_demo) && { escenario_demo: e.escenario_demo }),
  };
}

/** Procedencia de un dato en `metadatos_captura.v1.campos`. */
export type Procedencia = MetadatosCapturaV1['campos']['capturado_en'];
/** Procedencias posibles en la vía `galeria`: nada sale del sensor en vivo. */
export type ProcedenciaGaleria = Exclude<Procedencia, 'camara'>;
export type ArchivoMetadatos = NonNullable<MetadatosCapturaV1['archivo']>;
export type MimeOrigen = ArchivoMetadatos['mime_origen'];

export interface EntradaMetadatosGaleria {
  readonly dispositivo: Dispositivo;
  /** Formato del archivo de origen (nunca su nombre), si traía EXIF legible y si la PWA lo convirtió a JPEG. */
  readonly archivo: ArchivoMetadatos;
  /** Espejo de lo escrito en el JPEG final (`espejoExif`). */
  readonly exif: ExifEscrito;
  /**
   * Procedencia de fecha y ubicación (obligatorias) y de marca, modelo y orientación. Marca y modelo solo cuentan si el
   * JPEG final los lleva (`exif.make`/`exif.model`): en la galería vienen del archivo (`exif_archivo`) o no se escriben.
   * La orientación del JPEG final siempre es 1: `exif_archivo` si el archivo la declaraba (se usó para girar los
   * píxeles), `generado` si la PWA la asumió.
   */
  readonly procedencia: {
    readonly capturado_en: ProcedenciaGaleria;
    readonly ubicacion: ProcedenciaGaleria;
    readonly make?: ProcedenciaGaleria;
    readonly model?: ProcedenciaGaleria;
    readonly orientacion?: ProcedenciaGaleria;
  };
  readonly objetivo?: ObjetivoMetadatos;
  readonly escenario_demo?: string;
}

const CLAVES_CAMPOS = ['capturado_en', 'ubicacion', 'make', 'model', 'orientacion'] as const;

/**
 * `metadatos_captura.v1` de la vía `galeria` (con `archivo`, sin `camara`, sin coordenadas ni nombre de archivo).
 * `campos` dice de dónde salió cada dato; `campos_completados` son los que el archivo NO traía y completó la PWA
 * (`generado`, `gps_dispositivo`) o la persona (`manual`): todo lo que no es `exif_archivo`.
 */
export function construirMetadatosGaleria(e: EntradaMetadatosGaleria): MetadatosCapturaV1 {
  const p = e.procedencia;
  const campos: MetadatosCapturaV1['campos'] = {
    capturado_en: p.capturado_en,
    ubicacion: p.ubicacion,
    ...(e.exif.make && { make: p.make ?? 'exif_archivo' }),
    ...(e.exif.model && { model: p.model ?? 'exif_archivo' }),
    ...(e.exif.orientation !== undefined && { orientacion: p.orientacion ?? 'generado' }),
  };
  const completados = CLAVES_CAMPOS.filter((clave) => {
    const origen = campos[clave];
    return origen !== undefined && origen !== 'exif_archivo';
  });
  return {
    version: 1,
    via: 'galeria',
    dispositivo: { ...e.dispositivo },
    archivo: { mime_origen: e.archivo.mime_origen, exif_presente: e.archivo.exif_presente, convertido: e.archivo.convertido },
    exif_escrito: { ...e.exif },
    campos,
    campos_completados: completados,
    ...(e.objetivo && { objetivo: { ...e.objetivo, bbox: [...e.objetivo.bbox] } }),
    ...(e.escenario_demo && /^[a-z0-9_]{3,40}$/.test(e.escenario_demo) && { escenario_demo: e.escenario_demo }),
  };
}

/** `metadatos` con el objetivo de la foto principal (el objetivo viaja en la foto; los metadatos, sin él, desde el visor). */
export function conObjetivo(metadatos: MetadatosCapturaV1, objetivo: ObjetivoMetadatos | undefined): MetadatosCapturaV1 {
  return objetivo ? { ...metadatos, objetivo: { ...objetivo, bbox: [...objetivo.bbox] } } : metadatos;
}
