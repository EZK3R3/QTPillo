import { describe, expect, it } from 'vitest';

import {
  ACEPTA_TESTIMONIO_VIDEO,
  LIMITE_TESTIMONIO_BYTES,
  MAX_TESTIMONIO_S,
  MIMES_TESTIMONIO,
  esVideoTestimonio,
  formatearDuracion,
  validarTestimonio,
} from './testimonio.logica';

/**
 * T4 — lógica pura de Testimonio: tope de 30 s sin recorte silencioso, formato duro (mp4/webm), peso local,
 * duración no verificable y reproducibilidad. Cada rechazo trae código `TES-*` y mensaje humano.
 */

const MP4 = { mime: 'video/mp4', tamanoBytes: 10 * 1024 * 1024, reproducible: true };

describe('testimonio.logica — constantes y clasificación', () => {
  it('el selector acepta mp4/webm/quicktime; la validación dura solo mp4/webm; el tope es 30 s y 64 MiB', () => {
    expect(ACEPTA_TESTIMONIO_VIDEO).toBe('video/mp4,video/webm,video/quicktime');
    expect([...MIMES_TESTIMONIO]).toEqual(['video/mp4', 'video/webm']);
    expect(MAX_TESTIMONIO_S).toBe(30);
    expect(LIMITE_TESTIMONIO_BYTES).toBe(64 * 1024 * 1024);
  });

  it('esVideoTestimonio reconoce los tres videos, con parámetros y en mayúsculas; ignora imágenes', () => {
    expect(esVideoTestimonio('video/mp4')).toBe(true);
    expect(esVideoTestimonio('video/mp4; codecs=avc1')).toBe(true);
    expect(esVideoTestimonio('VIDEO/WEBM')).toBe(true);
    expect(esVideoTestimonio('video/quicktime')).toBe(true);
    expect(esVideoTestimonio('image/png')).toBe(false);
    expect(esVideoTestimonio('application/octet-stream')).toBe(false);
  });

  it('formatearDuracion usa coma decimal y no arrastra ceros', () => {
    expect(formatearDuracion(30)).toBe('30');
    expect(formatearDuracion(30.1)).toBe('30,1');
    expect(formatearDuracion(45)).toBe('45');
    expect(formatearDuracion(29.94)).toBe('29,9');
  });
});

describe('testimonio.logica — validarTestimonio', () => {
  it('acepta hasta 30,0 s exactos (mp4 y webm reproducibles)', () => {
    expect(validarTestimonio({ ...MP4, duracionS: 29.9 })).toEqual({ ok: true, duracionS: 29.9 });
    expect(validarTestimonio({ mime: 'video/webm', tamanoBytes: 5 * 1024 * 1024, reproducible: true, duracionS: 30 })).toEqual({ ok: true, duracionS: 30 });
  });

  it('rechaza por encima de 30 s con la duración real y sin recorte', () => {
    const resultado = validarTestimonio({ ...MP4, duracionS: 30.01 });
    expect(resultado).toMatchObject({ ok: false, error: 'demasiado_largo', codigo: 'TES-DURACION' });
    expect((resultado as { mensaje: string }).mensaje).toBe('Este video dura 30,0 s y el máximo es 30 s. Elegí otro video.');
    expect((validarTestimonio({ ...MP4, duracionS: 30.1 }) as { mensaje: string }).mensaje).toContain('dura 30,1 s');
    const largo = validarTestimonio({ ...MP4, duracionS: 45 });
    expect((largo as { mensaje: string }).mensaje).toContain('dura 45 s y el máximo es 30 s');
  });

  it('duración no verificable (NaN/Infinity/negativa) → no_verificable', () => {
    expect(validarTestimonio({ ...MP4, duracionS: Number.NaN })).toMatchObject({ error: 'no_verificable', codigo: 'TES-VERIFICAR' });
    expect(validarTestimonio({ ...MP4, duracionS: Number.POSITIVE_INFINITY })).toMatchObject({ error: 'no_verificable', codigo: 'TES-VERIFICAR' });
    expect(validarTestimonio({ ...MP4, duracionS: -1 })).toMatchObject({ error: 'no_verificable', codigo: 'TES-VERIFICAR' });
  });

  it('formato duro: quicktime (aunque se reproduzca) y mime desconocido → formato_no_soportado', () => {
    expect(validarTestimonio({ mime: 'video/quicktime', tamanoBytes: 10 * 1024 * 1024, duracionS: 10, reproducible: true })).toMatchObject({
      error: 'formato_no_soportado',
      codigo: 'TES-FORMATO',
    });
    expect(validarTestimonio({ mime: 'video/avi', tamanoBytes: 10, duracionS: 5, reproducible: true })).toMatchObject({ error: 'formato_no_soportado' });
  });

  it('archivo vacío → formato; por encima de 64 MiB → demasiado_pesado', () => {
    expect(validarTestimonio({ ...MP4, tamanoBytes: 0, duracionS: 5 })).toMatchObject({ error: 'formato_no_soportado', codigo: 'TES-FORMATO' });
    expect(validarTestimonio({ ...MP4, tamanoBytes: LIMITE_TESTIMONIO_BYTES + 1, duracionS: 5 })).toMatchObject({
      error: 'demasiado_pesado',
      codigo: 'TES-PESO',
    });
  });

  it('no reproducible con formato válido → no_reproducible', () => {
    expect(validarTestimonio({ ...MP4, duracionS: 12, reproducible: false })).toMatchObject({ error: 'no_reproducible', codigo: 'TES-REPRODUCIBLE' });
  });
});
