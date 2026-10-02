import { InjectionToken } from '@angular/core';

/**
 * Extracción de 1–3 fotogramas JPEG del propio clip (CA-vigilancia-envio-clips, T3). Nunca se le piden fotos
 * al ciudadano: los fotogramas son los «momentos clave» del video (15 %, 50 % y 85 % de su duración, según
 * cuánto dure) y viajan como evidencias del mismo reporte. Cada fotograma se exporta a JPEG (calidad 0.85,
 * ancho menor o igual a `MAX_ANCHO_FRAME`) y se valida como evidencia (jpeg, 1..1.572.864 B, dimensiones > 0).
 * Si no queda al menos un fotograma válido, el clip NO se envía (`CLI-FRAMES`). La extracción real usa
 * `<video>` + `<canvas>`; se dobla por token porque jsdom no decodifica video.
 */

export const MAX_FOTOGRAMAS = 3;
export const JPEG_CALIDAD = 0.85;
export const MAX_ANCHO_FRAME = 1280;
/** Tope de bytes de una evidencia (`limites_captura.v1`). */
export const MAX_FRAME_BYTES = 1_572_864;

/** Un fotograma listo para enviar como evidencia del reporte del clip. */
export interface FotogramaClip {
  readonly blob: Blob;
  readonly ancho: number;
  readonly alto: number;
  readonly tamanoBytes: number;
  /** SHA-256 hex de los bytes del JPEG; se completa cuando el flujo aporta `hashear`. */
  readonly sha256?: string;
  /** Posición 1..n; se preserva el orden de captura. */
  readonly orden: number;
  /** Milisegundo del clip del que salió. */
  readonly tMs: number;
}

/** Fotograma crudo antes de validar y numerar. */
export interface FrameCrudo {
  readonly blob: Blob;
  readonly ancho: number;
  readonly alto: number;
  readonly tMs: number;
}

export interface ResultadoFotogramas {
  readonly fotogramas: readonly FotogramaClip[];
}
export interface ErrorFotogramas {
  readonly error: 'CLI-FRAMES';
  readonly codigo: 'CLI-FRAMES';
  readonly mensaje: string;
}

/** Mensaje claro para cuando la extracción no deja ningún fotograma utilizable. */
export const MENSAJE_SIN_FOTOGRAMAS = 'No pudimos preparar los momentos clave del clip. Reintentá la preparación o descartalo.';

export type ExtraerFotogramas = (blob: Blob, duracionS: number) => Promise<ResultadoFotogramas | ErrorFotogramas>;
export type CapturarFrames = (blob: Blob, tiemposMs: readonly number[]) => Promise<readonly FrameCrudo[]>;
export type DibujarFrame = (video: HTMLVideoElement, ancho: number, alto: number) => Promise<Blob | null>;
export type Hashear = (blob: Blob) => Promise<string>;

/**
 * Momentos clave según la duración: 1 fotograma (< 2 s, al 50 %), 2 (2–8 s, 25 %/75 %) o 3 (> 8 s,
 * 15 %/50 %/85 %). Los milisegundos nunca superan el final del clip.
 */
export function tiemposFotogramas(duracionS: number): number[] {
  const proporcion = duracionS < 2 ? [0.5] : duracionS <= 8 ? [0.25, 0.75] : [0.15, 0.5, 0.85];
  return proporcion.map((p) => Math.max(0, Math.round(duracionS * p * 1000)));
}

/** Ancho/alto del fotograma escalado para que el lado mayor no pase de `MAX_ANCHO_FRAME`. */
export function escalarFrame(ancho: number, alto: number): { readonly ancho: number; readonly alto: number } {
  const mayor = Math.max(ancho, alto);
  if (mayor <= MAX_ANCHO_FRAME || mayor <= 0) return { ancho: Math.max(1, Math.round(ancho)), alto: Math.max(1, Math.round(alto)) };
  const factor = MAX_ANCHO_FRAME / mayor;
  return { ancho: Math.max(1, Math.round(ancho * factor)), alto: Math.max(1, Math.round(alto * factor)) };
}

/** true si el fotograma es un JPEG apto como evidencia (formato, tamaño acotado y dimensiones > 0). */
export function validarFotograma(frame: FrameCrudo): boolean {
  const tipo = (frame.blob.type || '').split(';')[0]?.trim().toLowerCase();
  return tipo === 'image/jpeg' && frame.blob.size >= 1 && frame.blob.size <= MAX_FRAME_BYTES && frame.ancho > 0 && frame.alto > 0;
}

/**
 * Dibujo real de un fotograma del `<video>` a JPEG: escala a `MAX_ANCHO_FRAME` y exporta con `toBlob`.
 * Se dobla por `DIBUJAR_FRAME`.
 */
export async function dibujarFrameEnCanvas(video: HTMLVideoElement, ancho: number, alto: number): Promise<Blob | null> {
  const dimensiones = escalarFrame(ancho, alto);
  const lienzo = document.createElement('canvas');
  lienzo.width = dimensiones.ancho;
  lienzo.height = dimensiones.alto;
  const ctx = lienzo.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, dimensiones.ancho, dimensiones.alto);
  return new Promise<Blob | null>((ok) => lienzo.toBlob(ok, 'image/jpeg', JPEG_CALIDAD));
}

/** Extracción real con `<video>`: espera metadata y hace seek a cada tiempo antes de dibujar. */
export async function capturarFramesDelVideo(blob: Blob, tiemposMs: readonly number[], dibujar: DibujarFrame = dibujarFrameEnCanvas): Promise<readonly FrameCrudo[]> {
  if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') return [];
  const video = document.createElement('video');
  let url: string | null = null;
  const frames: FrameCrudo[] = [];
  try {
    url = URL.createObjectURL(blob);
    video.preload = 'metadata';
    video.muted = true;
    video.src = url;
    await new Promise<void>((ok) => {
      video.addEventListener('loadedmetadata', () => ok(), { once: true });
      video.addEventListener('error', () => ok(), { once: true });
      setTimeout(ok, 3000);
    });
    if (!video.videoWidth) return [];
    for (const tMs of tiemposMs) {
      await new Promise<void>((ok) => {
        video.addEventListener('seeked', () => ok(), { once: true });
        try {
          video.currentTime = tMs / 1000;
        } catch {
          ok();
        }
      });
      const jpeg = await dibujar(video, video.videoWidth, video.videoHeight);
      if (jpeg) frames.push({ blob: jpeg, ancho: video.videoWidth, alto: video.videoHeight, tMs });
    }
  } catch {
    return [];
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
  return frames;
}

/**
 * Núcleo puro de extracción: pide los fotogramas al capturador, descarta los inválidos, conserva el orden
 * 1..n y, si queda al menos uno, los devuelve con su hash (cuando se aporta `hashear`). Sin fotogramas válidos
 * devuelve `CLI-FRAMES`.
 */
export async function extraerFotogramas(
  blob: Blob,
  duracionS: number,
  capturar: CapturarFrames = (b, tiempos) => capturarFramesDelVideo(b, tiempos),
  hashear?: Hashear,
): Promise<ResultadoFotogramas | ErrorFotogramas> {
  const tiemposMs = tiemposFotogramas(duracionS);
  const crudos = await capturar(blob, tiemposMs);
  const validos = crudos.filter(validarFotograma).slice(0, MAX_FOTOGRAMAS);
  if (!validos.length) return { error: 'CLI-FRAMES', codigo: 'CLI-FRAMES', mensaje: MENSAJE_SIN_FOTOGRAMAS };
  const fotogramas: FotogramaClip[] = [];
  for (let i = 0; i < validos.length; i++) {
    const frame = validos[i]!;
    fotogramas.push({
      blob: frame.blob,
      ancho: frame.ancho,
      alto: frame.alto,
      tamanoBytes: frame.blob.size,
      orden: i + 1,
      tMs: frame.tMs,
      ...(hashear && { sha256: await hashear(frame.blob) }),
    });
  }
  return { fotogramas };
}

/** Se dobla en las pruebas: `jsdom` no decodifica video ni `canvas.toBlob`. */
export const EXTRAER_FOTOGRAMAS = new InjectionToken<ExtraerFotogramas>('EXTRAER_FOTOGRAMAS', {
  factory: () => (blob, duracionS) => extraerFotogramas(blob, duracionS),
});
export const DIBUJAR_FRAME = new InjectionToken<DibujarFrame>('DIBUJAR_FRAME', {
  factory: () => dibujarFrameEnCanvas,
});
