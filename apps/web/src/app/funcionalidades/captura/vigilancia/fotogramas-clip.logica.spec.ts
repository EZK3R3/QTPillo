import { describe, expect, it } from 'vitest';

import {
  MAX_ANCHO_FRAME,
  MAX_FRAME_BYTES,
  escalarFrame,
  extraerFotogramas,
  tiemposFotogramas,
  validarFotograma,
  type FrameCrudo,
} from './fotogramas-clip.logica';

/**
 * T3 — extracción de 1–3 fotogramas JPEG: cantidad por duración, orden, validación como evidencia y fallo sin
 * fotogramas válidos. El capturador real se dobla (jsdom no decodifica video).
 */

const jpeg = (bytes = 1024) => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
const frame = (extra: Partial<FrameCrudo> = {}): FrameCrudo => ({ blob: jpeg(), ancho: 1280, alto: 720, tMs: 0, ...extra });

describe('fotogramas-clip.logica — momentos clave', () => {
  it('1 si dura < 2 s, 2 si dura 2–8 s, 3 si dura > 8 s', () => {
    expect(tiemposFotogramas(1.5)).toEqual([750]);
    expect(tiemposFotogramas(5)).toEqual([1250, 3750]);
    expect(tiemposFotogramas(8)).toEqual([2000, 6000]);
    expect(tiemposFotogramas(12)).toEqual([1800, 6000, 10200]);
  });
});

describe('fotogramas-clip.logica — escalar y validar', () => {
  it('escala el lado mayor a 1280 sin ampliar', () => {
    expect(escalarFrame(1920, 1080)).toEqual({ ancho: 1280, alto: 720 });
    expect(escalarFrame(640, 480)).toEqual({ ancho: 640, alto: 480 });
    expect(escalarFrame(0, 0)).toEqual({ ancho: 1, alto: 1 });
    expect(Math.max(escalarFrame(4000, 3000).ancho, escalarFrame(4000, 3000).alto)).toBe(MAX_ANCHO_FRAME);
  });

  it('un fotograma válido es jpeg, pesa 1..1.572.864 B y tiene dimensiones > 0', () => {
    expect(validarFotograma(frame())).toBe(true);
    expect(validarFotograma(frame({ blob: new Blob([new Uint8Array(MAX_FRAME_BYTES)], { type: 'image/jpeg' }) }))).toBe(true);
    expect(validarFotograma(frame({ blob: new Blob([], { type: 'image/jpeg' }) }))).toBe(false);
    expect(validarFotograma(frame({ blob: jpeg(MAX_FRAME_BYTES + 1) }))).toBe(false);
    expect(validarFotograma(frame({ blob: new Blob([new Uint8Array(8)], { type: 'image/png' }) }))).toBe(false);
    expect(validarFotograma(frame({ ancho: 0 }))).toBe(false);
    expect(validarFotograma(frame({ alto: 0 }))).toBe(false);
  });
});

describe('fotogramas-clip.logica — extraerFotogramas', () => {
  it('12 s → 3 JPEG ordenados 1..3 con dimensiones > 0', async () => {
    const capturar = async (_b: Blob, tiempos: readonly number[]) => tiempos.map((tMs) => frame({ tMs }));
    const r = await extraerFotogramas(new Blob(['clip']), 12, capturar);
    expect('fotogramas' in r).toBe(true);
    if (!('fotogramas' in r)) return;
    expect(r.fotogramas).toHaveLength(3);
    expect(r.fotogramas.map((f) => f.orden)).toEqual([1, 2, 3]);
    for (const f of r.fotogramas) {
      expect(f.blob.type).toBe('image/jpeg');
      expect(f.tamanoBytes).toBeLessThanOrEqual(MAX_FRAME_BYTES);
      expect(f.ancho).toBeGreaterThan(0);
      expect(f.alto).toBeGreaterThan(0);
    }
  });

  it('5 s → 2 fotogramas y 1,5 s → 1 fotograma', async () => {
    const capturar = async (_b: Blob, tiempos: readonly number[]) => tiempos.map((tMs) => frame({ tMs }));
    const dos = await extraerFotogramas(new Blob(['clip']), 5, capturar);
    const uno = await extraerFotogramas(new Blob(['clip']), 1.5, capturar);
    expect('fotogramas' in dos && dos.fotogramas).toHaveLength(2);
    expect('fotogramas' in uno && uno.fotogramas).toHaveLength(1);
  });

  it('sin fotogramas válidos → CLI-FRAMES, sin fotogramas', async () => {
    const capturar = async () => [];
    const r = await extraerFotogramas(new Blob(['corrupto']), 12, capturar);
    expect(r).toMatchObject({ error: 'CLI-FRAMES', codigo: 'CLI-FRAMES' });
    expect('fotogramas' in r).toBe(false);
  });

  it('descarta frames inválidos y conserva el orden de los válidos', async () => {
    const capturar = async (_b: Blob, tiempos: readonly number[]) =>
      tiempos.map((tMs, i) => (i === 1 ? frame({ tMs, blob: new Blob([], { type: 'image/jpeg' }) }) : frame({ tMs })));
    const r = await extraerFotogramas(new Blob(['clip']), 12, capturar);
    if (!('fotogramas' in r)) throw new Error('esperaba fotogramas');
    expect(r.fotogramas).toHaveLength(2);
    expect(r.fotogramas.map((f) => f.orden)).toEqual([1, 2]);
  });

  it('completa el hash cuando se aporta hashear', async () => {
    const capturar = async (_b: Blob, tiempos: readonly number[]) => tiempos.map((tMs) => frame({ tMs }));
    const r = await extraerFotogramas(new Blob(['clip']), 5, capturar, async () => 'a'.repeat(64));
    if (!('fotogramas' in r)) throw new Error('esperaba fotogramas');
    expect(r.fotogramas.every((f) => f.sha256 === 'a'.repeat(64))).toBe(true);
  });
});
