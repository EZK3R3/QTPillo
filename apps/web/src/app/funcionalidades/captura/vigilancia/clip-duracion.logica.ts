import { InjectionToken } from '@angular/core';

/**
 * Medición real de la duración de un clip (CA-vigilancia-envio-clips, T1). La duración se mide sobre el Blob
 * final con un `<video preload="metadata">`; contar fragmentos de `MediaRecorder` NO es una duración válida.
 * Sin `document`/`URL.createObjectURL` o sin `loadedmetadata` en `TIMEOUT_MS`, el clip queda no verificable
 * (`duracionS = NaN`, `reproducible = false`): la UI no habilita el envío. Nunca lanza.
 */

/** Máximo que se espera a que el `<video>` lea metadata antes de darlo por no verificable. */
export const TIMEOUT_DURACION_CLIP_MS = 3000;

/** Lo medido sobre el archivo real: duración en segundos, si es reproducible y el ancho nativo en px. */
export interface DuracionClip {
  /** Duración real del archivo (`NaN` si no pudo verificarse). */
  readonly duracionS: number;
  /** true si el `<video>` leyó metadata finita > 0 y `videoWidth > 0`. */
  readonly reproducible: boolean;
  /** Ancho nativo del video en px (`0` si no pudo leerse). */
  readonly ancho: number;
  /** Alto nativo del video en px (`0` si no pudo leerse). */
  readonly alto: number;
}

export type MedirDuracionClip = (blob: Blob) => Promise<DuracionClip>;

const NO_VERIFICABLE: DuracionClip = { duracionS: Number.NaN, reproducible: false, ancho: 0, alto: 0 };

/**
 * Medición real en el navegador: crea un `<video preload="metadata">` con el `blob:`, espera `loadedmetadata`
 * y exige `duration` finita > 0 y `videoWidth > 0`. Sin evento, con `error` o tras `TIMEOUT_DURACION_CLIP_MS`
 * resuelve no verificable; el Object URL SIEMPRE se revoca. `crearVideo` se dobla en las pruebas (jsdom no decodifica video).
 */
export function medirDuracionClip(blob: Blob, crearVideo: () => HTMLVideoElement = () => document.createElement('video')): Promise<DuracionClip> {
  return new Promise<DuracionClip>((resolve) => {
    if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      resolve(NO_VERIFICABLE);
      return;
    }
    let video: HTMLVideoElement;
    try {
      video = crearVideo();
    } catch {
      resolve(NO_VERIFICABLE);
      return;
    }
    let url: string | null = null;
    let cerrado = false;
    const terminar = (medida: DuracionClip): void => {
      if (cerrado) return;
      cerrado = true;
      clearTimeout(temporizador);
      if (url) URL.revokeObjectURL(url);
      resolve(medida);
    };
    const temporizador = setTimeout(() => terminar(NO_VERIFICABLE), TIMEOUT_DURACION_CLIP_MS);
    video.addEventListener('loadedmetadata', () => {
      const duracion = video.duration;
      const finita = Number.isFinite(duracion) && duracion > 0;
      const ancho = video.videoWidth;
      const alto = video.videoHeight;
      terminar({ duracionS: finita ? duracion : Number.NaN, reproducible: finita && ancho > 0, ancho: ancho > 0 ? ancho : 0, alto: alto > 0 ? alto : 0 });
    });
    video.addEventListener('error', () => terminar(NO_VERIFICABLE));
    try {
      url = URL.createObjectURL(blob);
      video.preload = 'metadata';
      video.src = url;
    } catch {
      terminar(NO_VERIFICABLE);
    }
  });
}

/** Se dobla en las pruebas: `jsdom` no decodifica video ni emite `loadedmetadata`. */
export const MEDIR_DURACION_CLIP = new InjectionToken<MedirDuracionClip>('MEDIR_DURACION_CLIP', {
  factory: () => (blob) => medirDuracionClip(blob),
});
