import { describe, expect, it } from 'vitest';

import {
  ACEPTA_TESTIMONIO_VIDEO,
  LIMITE_ENVIO_VIDEO_BYTES,
  LIMITE_TESTIMONIO_BYTES,
  MAX_TESTIMONIO_S,
  MIMES_TESTIMONIO,
  esVideoTestimonio,
  formatearDuracion,
  validarTestimonio,
  validarVideoParaEnvio,
} from './testimonio.logica';

/**
 * T4/T7 — lógica pura de Testimonio: tope de 23 s sin recorte silencioso (alineado con `limites_clip.v1`),
 * formato duro (mp4/webm), peso, duración no verificable y reproducibilidad, tanto para la vista previa como
 * para el envío como reporte.
 */

const MP4 = { mime: 'video/mp4', tamanoBytes: 10 * 1024 * 1024, reproducible: true };

describe('testimonio.logica — constantes y clasificación', () => {
  it('el selector acepta mp4/webm/quicktime; la validación dura solo mp4/webm; el tope es 23 s', () => {
    expect(ACEPTA_TESTIMONIO_VIDEO).toBe('video/mp4,video/webm,video/quicktime');
    expect([...MIMES_TESTIMONIO]).toEqual(['video/mp4', 'video/webm']);
    expect(MAX_TESTIMONIO_S).toBe(23);
    expect(LIMITE_TESTIMONIO_BYTES).toBe(64 * 1024 * 1024);
    expect(LIMITE_ENVIO_VIDEO_BYTES).toBe(33_554_432);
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
    expect(formatearDuracion(23)).toBe('23');
    expect(formatearDuracion(23.1)).toBe('23,1');
    expect(formatearDuracion(45)).toBe('45');
    expect(formatearDuracion(22.94)).toBe('22,9');
  });
});

describe('testimonio.logica — validarTestimonio (preview)', () => {
  it('acepta hasta 23,0 s exactos (mp4 y webm reproducibles)', () => {
    expect(validarTestimonio({ ...MP4, duracionS: 22.9 })).toEqual({ ok: true, duracionS: 22.9 });
    expect(validarTestimonio({ mime: 'video/webm', tamanoBytes: 5 * 1024 * 1024, reproducible: true, duracionS: 23 })).toEqual({ ok: true, duracionS: 23 });
  });

  it('rechaza por encima de 23 s con la duración real y sin recorte', () => {
    const resultado = validarTestimonio({ ...MP4, duracionS: 23.01 });
    expect(resultado).toMatchObject({ ok: false, error: 'demasiado_largo', codigo: 'TES-DURACION' });
    expect((resultado as { mensaje: string }).mensaje).toBe('Este video dura 23,0 s y el máximo es 23 s. Elegí otro video.');
    expect((validarTestimonio({ ...MP4, duracionS: 45 }) as { mensaje: string }).mensaje).toContain('dura 45 s y el máximo es 23 s');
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

describe('testimonio.logica — validarVideoParaEnvio (23 s / 32 MiB)', () => {
  it('acepta 23,0 s exactos y rechaza 23,01 s y 45 s con «máximo es 23 s para enviar»', () => {
    expect(validarVideoParaEnvio({ ...MP4, duracionS: 23 })).toEqual({ ok: true, duracionS: 23 });
    const apenas = validarVideoParaEnvio({ ...MP4, duracionS: 23.01 });
    expect(apenas).toMatchObject({ error: 'demasiado_largo', codigo: 'TES-DURACION' });
    expect((apenas as { mensaje: string }).mensaje).toContain('máximo es 23 s para enviar');
    expect(validarVideoParaEnvio({ ...MP4, duracionS: 45 })).toMatchObject({ error: 'demasiado_largo' });
  });

  it('quicktime irreproducible y peso por encima de 32 MiB se rechazan', () => {
    expect(validarVideoParaEnvio({ mime: 'video/quicktime', tamanoBytes: 5 * 1024 * 1024, duracionS: 10, reproducible: true })).toMatchObject({
      error: 'formato_no_soportado',
      codigo: 'TES-FORMATO',
    });
    expect(validarVideoParaEnvio({ ...MP4, tamanoBytes: LIMITE_ENVIO_VIDEO_BYTES + 1, duracionS: 10 })).toMatchObject({
      error: 'demasiado_pesado',
      codigo: 'TES-PESO',
    });
    expect(validarVideoParaEnvio({ ...MP4, duracionS: 10, reproducible: false })).toMatchObject({ error: 'no_reproducible' });
    expect(validarVideoParaEnvio({ ...MP4, duracionS: Number.NaN })).toMatchObject({ error: 'no_verificable' });
  });
});
