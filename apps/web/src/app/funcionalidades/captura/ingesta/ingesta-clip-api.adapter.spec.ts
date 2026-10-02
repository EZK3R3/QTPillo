import { TestBed } from '@angular/core/testing';
import type { ReciboClipOriginalV1 } from '@contratos/generated/ts/recibo_clip_original.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import { describe, expect, it, vi } from 'vitest';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { ErrorApi } from '../../../compartido/clientes/api-custodia.logica';
import { construirPayloadClip } from '../vigilancia/payload-clip.logica';
import { IngestaClipApiAdapter } from './ingesta-clip-api.adapter';
import { ErrorIngesta } from './puerto-ingesta';

/**
 * T5 — adaptador del clip: multipart del clip con `duracion_s`, recibo del fotograma con renombrado único,
 * creación con `Qtpillo-Recibo-Clip` + `Qtpillo-Recibos` y fallo cerrado.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const REPO = '11111111-2222-4333-8444-555555555555';
const NOMBRE_CLIP = '22222222-2222-4222-8222-222222222222.webm';
const reciboClip = (nombre = NOMBRE_CLIP): ReciboClipOriginalV1 => ({
  ruta_storage: `${UID}/${REPO}/${nombre}`,
  sha256_servidor: 'e'.repeat(64),
  tamano_bytes: 5_000_000,
  mime: 'video/webm',
  recibo: `v1.${'a'.repeat(20)}.${'b'.repeat(43)}`,
  expira_en: new Date(Date.now() + 7 * 86_400_000).toISOString(),
});
const reciboFoto = (nombre: string): ReciboOriginalV1 => ({
  ruta_storage: `${UID}/${REPO}/${nombre}`,
  sha256_servidor: 'f'.repeat(64),
  tamano_bytes: 100_000,
  mime: 'image/jpeg',
  recibo: `v1.${'c'.repeat(20)}.${'d'.repeat(43)}`,
  expira_en: new Date(Date.now() + 7 * 86_400_000).toISOString(),
});

function montar() {
  const postFormulario = vi.fn();
  const post = vi.fn();
  TestBed.configureTestingModule({
    providers: [IngestaClipApiAdapter, { provide: ApiCustodiaCliente, useValue: { postFormulario, post } }],
  });
  return { adaptador: TestBed.inject(IngestaClipApiAdapter), postFormulario, post };
}

async function fallo(promesa: Promise<unknown>): Promise<ErrorIngesta> {
  const e = await promesa.then(
    () => null,
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(ErrorIngesta);
  return e as ErrorIngesta;
}

const payload = () => {
  const r = construirPayloadClip({
    reporte_id: REPO,
    uid: UID,
    clip: { evidencia_id: '22222222-2222-4222-8222-222222222222', mime: 'video/webm', tamanoBytes: 5_000_000, duracionS: 10, sha256: 'b'.repeat(64) },
    fotogramas: [
      { evidencia_id: '33333333-3333-4333-8333-333333333333', mime: 'image/jpeg', tamanoBytes: 100_000, ancho: 1280, alto: 720, hash: 'c'.repeat(64), orden: 1 },
      { evidencia_id: '44444444-4444-4444-8444-444444444444', mime: 'image/jpeg', tamanoBytes: 100_000, ancho: 1280, alto: 720, hash: 'd'.repeat(64), orden: 2 },
    ],
    ubicacion: { lat: 6.24, lon: -75.58 },
    aviso_legal_id: '66666666-6666-4666-8666-666666666666',
    consentimiento_hash: 'f'.repeat(64),
    cliente_version: 'qtpillo-pwa/0.0.0',
    origen_captura: 'live',
  }).payload;
  if (!r) throw new Error('payload de prueba inválido');
  return r;
};

describe('IngestaClipApiAdapter.subirClip', () => {
  it('manda archivo + duracion_s + nombre y devuelve el recibo validado', async () => {
    const f = montar();
    f.postFormulario.mockResolvedValueOnce(reciboClip());
    const recibo = await f.adaptador.subirClip(REPO, new Blob(['v'], { type: 'video/webm' }), 10, NOMBRE_CLIP);
    expect(recibo.ruta_storage).toBe(`${UID}/${REPO}/${NOMBRE_CLIP}`);
    const [ruta, formulario] = f.postFormulario.mock.calls[0] as [string, FormData];
    expect(ruta).toBe(`/v1/reportes/${REPO}/clip`);
    expect((formulario.get('archivo') as File).name).toBe(NOMBRE_CLIP);
    expect(formulario.get('duracion_s')).toBe('10');
    expect(formulario.get('nombre')).toBe(NOMBRE_CLIP);
  });

  it('un recibo con otro nombre es ING-VAL-RUTA', async () => {
    const f = montar();
    f.postFormulario.mockResolvedValueOnce(reciboClip('otro.webm'));
    expect(await fallo(f.adaptador.subirClip(REPO, new Blob(['v'], { type: 'video/webm' }), 10, NOMBRE_CLIP))).toMatchObject({
      tipo: 'validacion',
      codigo: 'ING-VAL-RUTA',
    });
  });

  it('un 415 mime_no_permitido es validación definitiva', async () => {
    const f = montar();
    f.postFormulario.mockRejectedValueOnce(new ErrorApi('mime_no_permitido', 415));
    expect(await fallo(f.adaptador.subirClip(REPO, new Blob(['v']), 10, NOMBRE_CLIP))).toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-415', reintentable: false });
  });
});

describe('IngestaClipApiAdapter.subirFotograma', () => {
  it('sube el JPEG con su nombre estable', async () => {
    const f = montar();
    f.postFormulario.mockResolvedValueOnce(reciboFoto('a.jpg'));
    const r = await f.adaptador.subirFotograma(REPO, new Blob(['j'], { type: 'image/jpeg' }), 'a.jpg');
    expect(r.nombre).toBe('a.jpg');
    expect(r.recibo.ruta_storage).toBe(`${UID}/${REPO}/a.jpg`);
    const [ruta] = f.postFormulario.mock.calls[0] as [string, FormData];
    expect(ruta).toBe(`/v1/reportes/${REPO}/originales`);
  });

  it('con 409 original_ya_subido renombra una sola vez y devuelve el nombre nuevo', async () => {
    const f = montar();
    f.postFormulario.mockRejectedValueOnce(new ErrorApi('original_ya_subido', 409)).mockResolvedValueOnce(reciboFoto('nuevo.jpg'));
    const r = await f.adaptador.subirFotograma(REPO, new Blob(['j'], { type: 'image/jpeg' }), 'a.jpg', true);
    expect(r.nombre).not.toBe('a.jpg');
    expect(r.nombre).toMatch(/^[0-9a-f-]{36}\.jpg$/);
    expect(f.postFormulario).toHaveBeenCalledTimes(2);
  });

  it('sin permiso de renombrar, el 409 es definitivo (ING-VAL-ORIGINAL)', async () => {
    const f = montar();
    f.postFormulario.mockRejectedValueOnce(new ErrorApi('original_ya_subido', 409));
    expect(await fallo(f.adaptador.subirFotograma(REPO, new Blob(['j'], { type: 'image/jpeg' }), 'a.jpg', false))).toMatchObject({
      tipo: 'validacion',
      codigo: 'ING-VAL-ORIGINAL',
    });
    expect(f.postFormulario).toHaveBeenCalledTimes(1);
  });
});

describe('IngestaClipApiAdapter.crearReporteClip', () => {
  it('manda el payload con Qtpillo-Recibo-Clip y Qtpillo-Recibos y devuelve el resultado', async () => {
    const f = montar();
    f.post.mockResolvedValueOnce({ reporte_id: REPO, estado: 'recibido', recibido_en: '2026-10-01T12:00:01Z', numero_expediente: 'QTP-2026-000123' });
    const r = await f.adaptador.crearReporteClip(payload(), reciboClip().recibo, ['r1', 'r2']);
    expect(r).toEqual({ reporte_id: REPO, estado: 'recibido', recibido_en: '2026-10-01T12:00:01Z', ya_recibido: false, numero_expediente: 'QTP-2026-000123' });
    const [ruta, cuerpo, , cabeceras] = f.post.mock.calls[0] as [string, unknown, unknown, Record<string, string>];
    expect(ruta).toBe('/v1/reportes');
    expect(cuerpo).toEqual(payload());
    expect(cabeceras['Qtpillo-Recibo-Clip']).toBe(reciboClip().recibo);
    expect(cabeceras['Qtpillo-Recibos']).toBe('r1,r2');
  });

  it('un reporte_id distinto es fallo cerrado (ING-SRV-FORMA)', async () => {
    const f = montar();
    f.post.mockResolvedValueOnce({ reporte_id: '99999999-9999-4999-8999-999999999999', estado: 'recibido', recibido_en: 'x' });
    expect(await fallo(f.adaptador.crearReporteClip(payload(), reciboClip().recibo, []))).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-FORMA' });
  });

  it('un 422 recibo_clip_invalido es validación (ING-VAL-422), sin detalle técnico', async () => {
    const f = montar();
    f.post.mockRejectedValueOnce(new ErrorApi('recibo_clip_invalido', 422));
    const e = await fallo(f.adaptador.crearReporteClip(payload(), reciboClip().recibo, []));
    expect(e).toMatchObject({ tipo: 'validacion', reintentable: false });
  });
});
