import { describe, expect, it } from 'vitest';

import { MAX_CLIP_BYTES, MAX_CLIP_S, MIN_CLIP_S, MIMES_CLIP_ENVIO, normalizarMimeClip, validarClip } from './clip-validacion.logica';

/**
 * T2 — validación de límites: 1–23 s, ≤32 MiB, mp4/webm para enviar. Bordes exactos y mensaje humano.
 */

const BASE = { mime: 'video/mp4', tamanoBytes: 10 * 1024 * 1024, duracionS: 10, reproducible: true };

describe('clip-validacion.logica — constantes', () => {
  it('los límites son los del contrato y son fijos', () => {
    expect(MIN_CLIP_S).toBe(1);
    expect(MAX_CLIP_S).toBe(23);
    expect(MAX_CLIP_BYTES).toBe(33_554_432);
    expect([...MIMES_CLIP_ENVIO]).toEqual(['video/mp4', 'video/webm']);
  });

  it('normalizarMimeClip quita parámetros y baja a minúsculas', () => {
    expect(normalizarMimeClip('VIDEO/WEBM; codecs=vp9')).toBe('video/webm');
    expect(normalizarMimeClip(' video/mp4 ')).toBe('video/mp4');
  });
});

describe('clip-validacion.logica — validarClip', () => {
  it('acepta los bordes válidos: 1,0 s / 23,0 s / 32 MiB exactos', () => {
    expect(validarClip({ ...BASE, duracionS: 1 })).toEqual({ ok: true, duracionS: 1, mime: 'video/mp4' });
    expect(validarClip({ ...BASE, duracionS: 23 })).toEqual({ ok: true, duracionS: 23, mime: 'video/mp4' });
    expect(validarClip({ mime: 'video/webm', tamanoBytes: MAX_CLIP_BYTES, duracionS: 10, reproducible: true })).toMatchObject({ ok: true, mime: 'video/webm' });
  });

  it('rechaza duración menor a 1 s y mayor a 23 s con CLI-DURACION', () => {
    const corto = validarClip({ ...BASE, duracionS: 0.99 });
    expect(corto).toMatchObject({ ok: false, error: 'duracion_corta', codigo: 'CLI-DURACION' });
    expect((corto as { mensaje: string }).mensaje).toContain('mínimo es 1 s');
    const largo = validarClip({ ...BASE, duracionS: 23.01 });
    expect(largo).toMatchObject({ ok: false, error: 'duracion_larga', codigo: 'CLI-DURACION' });
    expect((largo as { mensaje: string }).mensaje).toContain('máximo es 23 s');
  });

  it('NaN/Infinity/negativa → CLI-VERIFICAR', () => {
    expect(validarClip({ ...BASE, duracionS: Number.NaN })).toMatchObject({ error: 'no_verificable', codigo: 'CLI-VERIFICAR' });
    expect(validarClip({ ...BASE, duracionS: Number.POSITIVE_INFINITY })).toMatchObject({ error: 'no_verificable', codigo: 'CLI-VERIFICAR' });
    expect(validarClip({ ...BASE, duracionS: -2 })).toMatchObject({ error: 'no_verificable', codigo: 'CLI-VERIFICAR' });
  });

  it('quicktime y formatos desconocidos → CLI-FORMATO; el mensaje recuerda MP4/WebM', () => {
    const qt = validarClip({ ...BASE, mime: 'video/quicktime' });
    expect(qt).toMatchObject({ error: 'formato_no_soportado', codigo: 'CLI-FORMATO' });
    expect((qt as { mensaje: string }).mensaje).toContain('MP4 o WebM');
    expect(validarClip({ ...BASE, mime: 'video/avi' })).toMatchObject({ error: 'formato_no_soportado' });
    expect(validarClip({ ...BASE, tamanoBytes: 0 })).toMatchObject({ error: 'formato_no_soportado' });
  });

  it('por encima de 32 MiB → CLI-PESO', () => {
    const pesado = validarClip({ ...BASE, tamanoBytes: MAX_CLIP_BYTES + 1 });
    expect(pesado).toMatchObject({ error: 'demasiado_pesado', codigo: 'CLI-PESO' });
    expect((pesado as { mensaje: string }).mensaje).toContain('32 MB');
  });

  it('no reproducible con formato válido → CLI-REPRODUCIBLE', () => {
    expect(validarClip({ ...BASE, reproducible: false })).toMatchObject({ error: 'no_reproducible', codigo: 'CLI-REPRODUCIBLE' });
  });
});
