import { describe, expect, it } from 'vitest';

import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { ErrorIngesta } from './puerto-ingesta';
import {
  CABECERA_RECIBO_CLIP,
  RUTA_REPORTES_CLIP,
  clasificarProblemaClip,
  desdeErrorApiClip,
  esClipYaSubido,
  esReciboClipOriginalV1,
  extensionClip,
  nombreClip,
  recibosOrdenadosClip,
  rutaClip,
  rutaClipEsperada,
  rutaOriginalesClip,
} from './ingesta-clip-api.logica';

/**
 * T5 — lógica pura del transporte del clip: forma del recibo, rutas, nombre estable y traducción de errores.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const REPO = '11111111-2222-4333-8444-555555555555';
const NOMBRE = '22222222-2222-4222-8222-222222222222.webm';
const recibo = (extra: Record<string, unknown> = {}) => ({
  ruta_storage: `${UID}/${REPO}/${NOMBRE}`,
  sha256_servidor: 'e'.repeat(64),
  tamano_bytes: 5_000_000,
  mime: 'video/webm',
  recibo: `v1.${'a'.repeat(20)}.${'b'.repeat(43)}`,
  expira_en: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  ...extra,
});

describe('ingesta-clip-api.logica — rutas y nombres', () => {
  it('rutas y cabecera del contrato', () => {
    expect(RUTA_REPORTES_CLIP).toBe('/v1/reportes');
    expect(rutaClip(REPO)).toBe(`/v1/reportes/${REPO}/clip`);
    expect(rutaOriginalesClip(REPO)).toBe(`/v1/reportes/${REPO}/originales`);
    expect(CABECERA_RECIBO_CLIP).toBe('Qtpillo-Recibo-Clip');
    expect(rutaClipEsperada(UID, REPO, NOMBRE)).toBe(`${UID}/${REPO}/${NOMBRE}`);
  });

  it('nombreClip genera uuid con la extensión del MIME o del nombre actual', () => {
    expect(nombreClip('video/mp4')).toMatch(/^[0-9a-f-]{36}\.mp4$/);
    expect(nombreClip('video/webm; codecs=vp9')).toMatch(/\.webm$/);
    expect(nombreClip('application/octet-stream', 'x.webm')).toMatch(/\.webm$/);
    expect(extensionClip('video/mp4')).toBe('mp4');
    expect(extensionClip('video/webm')).toBe('webm');
  });
});

describe('ingesta-clip-api.logica — forma del recibo (DA-26)', () => {
  it('acepta un recibo válido y rechaza ruta, sha, tamaño, mime, recibo o vencimiento malos', () => {
    expect(esReciboClipOriginalV1(recibo())).toBe(true);
    expect(esReciboClipOriginalV1(recibo({ mime: 'video/mp4' }))).toBe(true);
    expect(esReciboClipOriginalV1(null)).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ ruta_storage: 'otra/ruta.webm' }))).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ ruta_storage: `${UID}/${REPO}/x.jpg` }))).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ sha256_servidor: 'zz' }))).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ tamano_bytes: 0 }))).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ tamano_bytes: 33_554_433 }))).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ mime: 'image/jpeg' }))).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ recibo: 'corto' }))).toBe(false);
    expect(esReciboClipOriginalV1(recibo({ expira_en: 'mañana' }))).toBe(false);
  });
});

describe('ingesta-clip-api.logica — recibos y errores', () => {
  it('recibosOrdenadosClip devuelve uno por fotograma en su orden o null si falta', () => {
    const nombres = ['a.jpg', 'b.jpg'];
    const recibos = [
      { orden: 1, nombre: 'a.jpg', recibo: 'r1' },
      { orden: 2, nombre: 'b.jpg', recibo: 'r2' },
    ];
    expect(recibosOrdenadosClip(recibos, nombres)).toEqual(['r1', 'r2']);
    expect(recibosOrdenadosClip([recibos[0]!], nombres)).toBeNull();
    expect(recibosOrdenadosClip(recibos, ['a.jpg', 'c.jpg'])).toBeNull();
  });

  it('clasificarProblemaClip: definitivos y reintentables; 429 llega a limite', () => {
    expect(clasificarProblemaClip(403, { code: 'ruta_ajena' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-RUTA-AJENA' });
    expect(clasificarProblemaClip(413, { code: 'clip_demasiado_grande' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-413' });
    expect(clasificarProblemaClip(415, { code: 'mime_no_permitido' })).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-415' });
    expect(clasificarProblemaClip(502, { code: 'storage_no_disponible' })).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-STORAGE', reintentable: true });
    expect(clasificarProblemaClip(429, { code: 'limite_ingesta' }, '60')).toMatchObject({ tipo: 'limite', limite: { espera_ms: 60_000 } });
  });

  it('desdeErrorApiClip mapea códigos sintéticos y el 409 clip_ya_subido', () => {
    expect(desdeErrorApiClip(new ErrorApi('red', 0))).toMatchObject({ tipo: 'red', reintentable: true });
    expect(desdeErrorApiClip(new ErrorApi('respuesta_invalida', 201))).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-FORMA' });
    expect(esClipYaSubido(new ErrorApi('clip_ya_subido', 409))).toBe(true);
    expect(esClipYaSubido(new ErrorApi('original_ya_subido', 409))).toBe(false);
    const propio = new ErrorIngesta('validacion', 'RUTA');
    expect(desdeErrorApiClip(propio)).toBe(propio);
  });
});
