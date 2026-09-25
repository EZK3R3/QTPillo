import { Injectable, inject, signal } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { escribirExif, type DatosExifEscritura } from './exif-escritura';

/** Contrato `limites_captura()`: lo único de configuraciones que la PWA lee. */
export interface LimitesCaptura {
  readonly max_bytes: number;
  readonly max_px_lado: number;
  readonly max_fotos: number;
  readonly mime: readonly string[];
}

/** Valores del contrato (bucket evidencias-originales) para cuando la RPC no responde. */
export const LIMITES_RESPALDO: LimitesCaptura = {
  max_bytes: 1_572_864,
  max_px_lado: 2048,
  max_fotos: 3,
  mime: ['image/jpeg', 'image/webp', 'image/png', 'image/heic'],
};

const entero = (v: unknown, respaldo: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : respaldo;

/** Valida el JSON de la RPC campo a campo; lo que no cumpla toma el valor del contrato. */
export function normalizarLimites(valor: unknown): LimitesCaptura {
  const v = (valor && typeof valor === 'object' ? valor : {}) as Record<string, unknown>;
  const mime = Array.isArray(v['mime']) && v['mime'].every((m) => typeof m === 'string') ? (v['mime'] as string[]) : null;
  return {
    max_bytes: entero(v['max_bytes'], LIMITES_RESPALDO.max_bytes),
    max_px_lado: entero(v['max_px_lado'], LIMITES_RESPALDO.max_px_lado),
    max_fotos: Math.min(entero(v['max_fotos'], LIMITES_RESPALDO.max_fotos), 3),
    mime: mime?.length ? mime : LIMITES_RESPALDO.mime,
  };
}

/** Escala para que el lado mayor no pase de `maxLado`, conservando proporción. Nunca amplía. */
export function calcularDimensiones(ancho: number, alto: number, maxLado: number): { ancho: number; alto: number } {
  if (ancho <= 0 || alto <= 0) throw new Error('dimensiones_invalidas');
  const factor = Math.min(1, maxLado / Math.max(ancho, alto));
  return { ancho: Math.max(1, Math.round(ancho * factor)), alto: Math.max(1, Math.round(alto * factor)) };
}

/** Lo mínimo de un <canvas> que usa la recodificación (inyectable para las pruebas). */
export interface LienzoCaptura {
  width: number;
  height: number;
  getContext(tipo: '2d'): { drawImage(fuente: CanvasImageSource, x: number, y: number, w: number, h: number): void } | null;
  toBlob(callback: (blob: Blob | null) => void, tipo: string, calidad: number): void;
}

export type FabricaLienzo = () => LienzoCaptura;

export const CALIDADES_JPEG: readonly number[] = [0.92, 0.85, 0.78, 0.7, 0.62, 0.55, 0.5];
const REDUCCION = 0.85;
const MAX_REDUCCIONES = 6;

export interface ImagenCodificada {
  readonly blob: Blob;
  readonly ancho: number;
  readonly alto: number;
  readonly calidad: number;
}

/**
 * Pinta el fotograma completo (sin recorte ni filtros) a `max_px_lado` y lo codifica en JPEG con
 * calidad descendente hasta caber en `max_bytes`; si ni la calidad mínima cabe, reduce el lado un
 * 15 % y repite. El Blob resultante ES el original que se sube y se hashea.
 */
export async function recodificarJpeg(
  fuente: CanvasImageSource,
  anchoFuente: number,
  altoFuente: number,
  limites: LimitesCaptura,
  fabrica: FabricaLienzo,
): Promise<ImagenCodificada> {
  let { ancho, alto } = calcularDimensiones(anchoFuente, altoFuente, limites.max_px_lado);
  for (let intento = 0; intento <= MAX_REDUCCIONES; intento++) {
    const lienzo = fabrica();
    lienzo.width = ancho;
    lienzo.height = alto;
    const ctx = lienzo.getContext('2d');
    if (!ctx) throw new Error('lienzo_no_disponible');
    ctx.drawImage(fuente, 0, 0, ancho, alto);
    for (const calidad of CALIDADES_JPEG) {
      const blob = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/jpeg', calidad));
      if (!blob) throw new Error('codificacion_fallida');
      if (blob.size <= limites.max_bytes) return { blob, ancho, alto, calidad };
    }
    ({ ancho, alto } = calcularDimensiones(ancho * REDUCCION, alto * REDUCCION, limites.max_px_lado));
  }
  throw new Error('imagen_demasiado_grande');
}

/** Bytes que se reservan para el bloque EXIF (lista blanca con GPS: ~0,5 KB) al recodificar antes de escribirlo. */
export const RESERVA_EXIF_BYTES = 4096;
const MAX_REINTENTOS_EXIF = 3;

export type Recodificar = (limites: LimitesCaptura) => Promise<ImagenCodificada>;
export type EscribirExif = (jpeg: Blob, datos: DatosExifEscritura) => Promise<Blob>;

/**
 * JPEG FINAL con EXIF (T10): recodifica con `max_bytes` menos la reserva, inserta la lista blanca y comprueba que el
 * resultado siga cabiendo en `max_bytes` (1 572 864 B); si no, vuelve a recodificar con un tope más bajo (hasta 3
 * veces). `recodificar` debe partir SIEMPRE del mismo fotograma (un ImageBitmap fijo, no el video en vivo). El Blob
 * devuelto es el que se hashea y se sube.
 */
export async function codificarConExif(
  recodificar: Recodificar,
  limites: LimitesCaptura,
  datos: DatosExifEscritura,
  escribir: EscribirExif = escribirExif,
): Promise<ImagenCodificada> {
  let reserva = RESERVA_EXIF_BYTES;
  for (let intento = 0; intento < MAX_REINTENTOS_EXIF; intento++) {
    const tope = Math.max(1, limites.max_bytes - reserva);
    const imagen = await recodificar({ ...limites, max_bytes: tope });
    const final = await escribir(imagen.blob, datos);
    if (final.size <= limites.max_bytes) return { ...imagen, blob: final };
    reserva += (final.size - limites.max_bytes) * 2 + RESERVA_EXIF_BYTES;
  }
  throw new Error('imagen_demasiado_grande');
}

/** Límites de captura (RPC con respaldo) y captura de un fotograma del visor. */
@Injectable({ providedIn: 'root' })
export class ImagenService {
  private readonly supabase = inject(SupabaseService);
  private readonly _limites = signal<LimitesCaptura>(LIMITES_RESPALDO);
  readonly limites = this._limites.asReadonly();
  private carga: Promise<LimitesCaptura> | null = null;

  cargarLimites(): Promise<LimitesCaptura> {
    this.carga ??= (async () => {
      try {
        if (!this.supabase.configurado) return LIMITES_RESPALDO;
        const { data, error } = await this.supabase.cliente.rpc('limites_captura');
        const limites = error ? LIMITES_RESPALDO : normalizarLimites(data);
        this._limites.set(limites);
        return limites;
      } catch {
        return LIMITES_RESPALDO;
      }
    })();
    return this.carga;
  }

  /**
   * Fotograma del visor como JPEG final. Con `exif`, primero se fija el fotograma en un ImageBitmap (así un reintento
   * por tamaño recodifica la MISMA imagen) y se escribe la lista blanca de `exif-escritura.ts`.
   */
  async capturarFotograma(video: HTMLVideoElement, exif?: DatosExifEscritura): Promise<ImagenCodificada> {
    const fabrica = () => document.createElement('canvas') as unknown as LienzoCaptura;
    const ancho = video.videoWidth;
    const alto = video.videoHeight;
    if (!exif) return recodificarJpeg(video, ancho, alto, this._limites(), fabrica);
    const fijo = typeof createImageBitmap === 'function' ? await createImageBitmap(video) : null;
    try {
      return await codificarConExif((limites) => recodificarJpeg(fijo ?? video, ancho, alto, limites, fabrica), this._limites(), exif);
    } finally {
      fijo?.close();
    }
  }
}
