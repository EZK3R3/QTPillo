import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TIMEOUT_DURACION_CLIP_MS, medirDuracionClip } from './clip-duracion.logica';

/**
 * T1 — medición real de la duración: la duración sale del archivo (`loadedmetadata`), nunca del conteo de
 * fragmentos. `NaN`/`Infinity`, error y timeout quedan no verificables. Se dobla `crearVideo` porque jsdom no
 * decodifica video.
 */

type Comportamiento = 'ok' | 'error' | 'silencio';

interface FakeVideo {
  preload: string;
  src: string;
  duration: number;
  videoWidth: number;
  videoHeight: number;
  addEventListener(tipo: string, cb: () => void): void;
  disparar(tipo: string): void;
}

function videoFalso(comportamiento: Comportamiento, duracion = 5.2, ancho = 1280, alto = 720): FakeVideo {
  const manejadores = new Map<string, (() => void)[]>();
  const video: FakeVideo = {
    preload: '',
    src: '',
    duration: comportamiento === 'ok' ? duracion : Number.NaN,
    videoWidth: ancho,
    videoHeight: alto,
    addEventListener(tipo, cb) {
      manejadores.set(tipo, [...(manejadores.get(tipo) ?? []), cb]);
    },
    disparar(tipo) {
      for (const cb of manejadores.get(tipo) ?? []) cb();
    },
  };
  return video;
}

describe('clip-duracion.logica — medirDuracionClip', () => {
  let crearOriginal: typeof URL.createObjectURL;
  let revocarOriginal: typeof URL.revokeObjectURL;

  beforeEach(() => {
    crearOriginal = URL.createObjectURL;
    revocarOriginal = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:clip') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: crearOriginal });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocarOriginal });
  });

  it('mide la duración real de un mp4 de 5,2 s y la marca reproducible', async () => {
    const video = videoFalso('ok', 5.2);
    const promesa = medirDuracionClip(new Blob([new Uint8Array(8)], { type: 'video/mp4' }), () => video as unknown as HTMLVideoElement);
    // El `<video>` no dispara `loadedmetadata` hasta que el src está fijado.
    video.disparar('loadedmetadata');
    await expect(promesa).resolves.toEqual({ duracionS: 5.2, reproducible: true, ancho: 1280, alto: 720 });
    expect(video.preload).toBe('metadata');
    expect(video.src).toBe('blob:clip');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip');
  });

  it('duración NaN o Infinity → no verificable', async () => {
    const nan = videoFalso('silencio');
    const p1 = medirDuracionClip(new Blob(['x']), () => nan as unknown as HTMLVideoElement);
    nan.disparar('loadedmetadata');
    await expect(p1).resolves.toMatchObject({ duracionS: Number.NaN, reproducible: false });

    const infinito = videoFalso('ok', Number.POSITIVE_INFINITY);
    const p2 = medirDuracionClip(new Blob(['x']), () => infinito as unknown as HTMLVideoElement);
    infinito.disparar('loadedmetadata');
    await expect(p2).resolves.toMatchObject({ duracionS: Number.NaN, reproducible: false });
  });

  it('error del video → no verificable sin lanzar', async () => {
    const video = videoFalso('error');
    const promesa = medirDuracionClip(new Blob(['x']), () => video as unknown as HTMLVideoElement);
    video.disparar('error');
    await expect(promesa).resolves.toMatchObject({ duracionS: Number.NaN, reproducible: false });
  });

  it('sin metadata en 3 s → no verificable', async () => {
    vi.useFakeTimers();
    const video = videoFalso('silencio');
    const promesa = medirDuracionClip(new Blob(['x']), () => video as unknown as HTMLVideoElement);
    await vi.advanceTimersByTimeAsync(TIMEOUT_DURACION_CLIP_MS);
    await expect(promesa).resolves.toMatchObject({ duracionS: Number.NaN, reproducible: false });
  });

  it('videoWidth 0 con duración válida no es reproducible pero conserva la duración medida', async () => {
    const video = videoFalso('ok', 12.4, 0);
    const promesa = medirDuracionClip(new Blob(['x']), () => video as unknown as HTMLVideoElement);
    video.disparar('loadedmetadata');
    await expect(promesa).resolves.toEqual({ duracionS: 12.4, reproducible: false, ancho: 0, alto: 720 });
  });
});
