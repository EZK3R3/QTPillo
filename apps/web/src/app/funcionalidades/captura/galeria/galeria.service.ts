import { Injectable, InjectionToken, inject } from '@angular/core';

import type { DatosExifEscritura } from '../servicios/exif-escritura';
import { ExifLecturaService, type ExifLeido } from '../servicios/exif-lectura.service';
import {
  ImagenService,
  RESERVA_EXIF_BYTES,
  codificarConExif,
  recodificarJpeg,
  type EscribirExif,
  type FabricaLienzo,
  type ImagenCodificada,
  type LienzoCaptura,
} from '../servicios/imagen.service';
import type { MimeOrigen } from '../servicios/metadatos-captura';
import { LIMITE_ARCHIVO_BYTES, detectarMime } from './galeria.logica';

/** Imagen decodificada y ya orientada (los píxeles, sin EXIF). */
export interface ImagenDecodificada {
  readonly fuente: CanvasImageSource;
  readonly ancho: number;
  readonly alto: number;
  close(): void;
}

export type Decodificar = (archivo: Blob) => Promise<ImagenDecodificada>;

/**
 * `createImageBitmap(archivo, { imageOrientation: 'from-image' })`: el navegador decodifica y aplica la Orientation del
 * EXIF a los píxeles (el JPEG final lleva Orientation = 1). Chrome y Firefox no decodifican HEIC: lanza.
 */
export const decodificarConBitmap: Decodificar = async (archivo) => {
  if (typeof createImageBitmap !== 'function') throw new Error('sin_create_image_bitmap');
  const bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  return { fuente: bitmap, ancho: bitmap.width, alto: bitmap.height, close: () => bitmap.close() };
};

export const DECODIFICAR_IMAGEN = new InjectionToken<Decodificar>('DECODIFICAR_IMAGEN', { providedIn: 'root', factory: () => decodificarConBitmap });
export const FABRICA_LIENZO = new InjectionToken<FabricaLienzo>('FABRICA_LIENZO', {
  providedIn: 'root',
  factory: () => () => document.createElement('canvas') as unknown as LienzoCaptura,
});
/** Escritura del EXIF (la real por defecto; un doble en las pruebas sin piexifjs sobre bytes sintéticos). */
export const ESCRIBIR_EXIF_GALERIA = new InjectionToken<EscribirExif | undefined>('ESCRIBIR_EXIF_GALERIA', { providedIn: 'root', factory: () => undefined });

export type CodigoErrorGaleria = 'GAL-TAMANO' | 'GAL-FORMATO' | 'GAL-HEIC' | 'GAL-DECODIFICAR' | 'GAL-CODIFICAR';

const MENSAJES: Readonly<Record<CodigoErrorGaleria, string>> = {
  'GAL-TAMANO': 'La foto pesa más de 40 MB. Elige una más liviana.',
  'GAL-FORMATO': 'Ese archivo no es una foto JPEG, PNG, WebP o HEIC.',
  'GAL-HEIC': 'Este formato no se puede abrir en este navegador; exporta la foto como JPEG.',
  'GAL-DECODIFICAR': 'No pudimos abrir esta foto. Prueba con otra en JPEG.',
  'GAL-CODIFICAR': 'No pudimos preparar la foto. Inténtalo de nuevo.',
};

export class ErrorGaleria extends Error {
  readonly mensajeHumano: string;
  constructor(readonly codigo: CodigoErrorGaleria) {
    super(codigo);
    this.name = 'ErrorGaleria';
    this.mensajeHumano = MENSAJES[codigo];
  }
}

/** Una foto de galería abierta: formato real, EXIF leído, píxeles orientados y su JPEG base (sin EXIF). */
export interface FotoGaleria {
  readonly mime: MimeOrigen;
  readonly exif: ExifLeido;
  /** `File.lastModified` (ms) o null. */
  readonly ultimaModificacion: number | null;
  /** JPEG recodificado a `limites_captura()` con la reserva del EXIF: vista previa, detector y primer intento. */
  readonly base: ImagenCodificada;
  readonly decodificada: ImagenDecodificada;
  /** Tope y lado con los que se codificó `base` (si los límites cambian, se recodifica). */
  readonly tope: number;
  readonly lado: number;
}

/**
 * Abre y codifica una foto de galería (modo demo). Nunca pide el nombre del archivo ni lo guarda. El JPEG final se
 * hace con `codificarConExif` desde los MISMOS píxeles orientados que se muestran y sobre los que corre el detector,
 * así la caja y el tap normalizados valen para lo que se sube. Se provee por componente.
 */
@Injectable()
export class GaleriaService {
  private readonly imagen = inject(ImagenService);
  private readonly lector = inject(ExifLecturaService);
  private readonly decodificar = inject(DECODIFICAR_IMAGEN);
  private readonly fabrica = inject(FABRICA_LIENZO);
  private readonly escribir = inject(ESCRIBIR_EXIF_GALERIA);

  async abrir(archivo: File): Promise<FotoGaleria> {
    if (archivo.size > LIMITE_ARCHIVO_BYTES) throw new ErrorGaleria('GAL-TAMANO');
    const cabecera = new Uint8Array(await leerBytes(archivo.slice(0, 32)));
    const mime = detectarMime(cabecera, archivo.type);
    if (!mime) throw new ErrorGaleria('GAL-FORMATO');
    const exif = await this.lector.leer(archivo);
    let decodificada: ImagenDecodificada;
    try {
      decodificada = await this.decodificar(archivo);
    } catch {
      throw new ErrorGaleria(mime === 'image/heic' || mime === 'image/heif' ? 'GAL-HEIC' : 'GAL-DECODIFICAR');
    }
    const limites = this.imagen.limites();
    const tope = Math.max(1, limites.max_bytes - RESERVA_EXIF_BYTES);
    try {
      const base = await recodificarJpeg(decodificada.fuente, decodificada.ancho, decodificada.alto, { ...limites, max_bytes: tope }, this.fabrica);
      const modificado = Number.isFinite(archivo.lastModified) && archivo.lastModified > 0 ? archivo.lastModified : null;
      return { mime, exif, ultimaModificacion: modificado, base, decodificada, tope, lado: limites.max_px_lado };
    } catch {
      decodificada.close();
      throw new ErrorGaleria('GAL-CODIFICAR');
    }
  }

  /** JPEG FINAL con la lista blanca de `datos` (≤ `max_bytes`); el Blob devuelto es el que se hashea y se sube. */
  async codificar(foto: FotoGaleria, datos: DatosExifEscritura): Promise<ImagenCodificada> {
    const limites = this.imagen.limites();
    const d = foto.decodificada;
    try {
      return await codificarConExif(
        (l) =>
          l.max_bytes === foto.tope && l.max_px_lado === foto.lado
            ? Promise.resolve(foto.base)
            : recodificarJpeg(d.fuente, d.ancho, d.alto, l, this.fabrica),
        limites,
        datos,
        this.escribir,
      );
    } catch {
      throw new ErrorGaleria('GAL-CODIFICAR');
    }
  }

  liberar(foto: FotoGaleria | null): void {
    try {
      foto?.decodificada.close();
    } catch {
      /* ya liberada */
    }
  }
}

async function leerBytes(blob: Blob): Promise<ArrayBuffer> {
  return typeof blob.arrayBuffer === 'function' ? blob.arrayBuffer() : new Response(blob).arrayBuffer();
}
