import { TestBed } from '@angular/core/testing';
import type { ReciboClipOriginalV1 } from '@contratos/generated/ts/recibo_clip_original.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import { describe, expect, it, vi } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { IngestaClipApiAdapter } from '../ingesta/ingesta-clip-api.adapter';
import { ErrorIngesta } from '../ingesta/puerto-ingesta';
import { AlmacenClipsMemoria, ALMACEN_CLIPS } from './almacen-clips';
import { ColaClipsService, RELOJ_CLIPS, type EntradaClipNueva } from './cola-clips.service';
import { construirPayloadClip } from './payload-clip.logica';

/**
 * T6 — cola de clips: orden clip→fotogramas→crear, un `reporte_id` por clip, reintento idempotente y nunca
 * «recibido» sin `reporte_creado`.
 */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const AHORA = Date.parse('2026-10-01T12:00:00Z');

const reciboClip = (uid: string, repo: string, nombre: string): ReciboClipOriginalV1 => ({
  ruta_storage: `${uid}/${repo}/${nombre}`,
  sha256_servidor: 'e'.repeat(64),
  tamano_bytes: 4,
  mime: 'video/webm',
  recibo: `v1.${'a'.repeat(20)}.${'b'.repeat(43)}`,
  expira_en: new Date(AHORA + 7 * 86_400_000).toISOString(),
});
const reciboFoto = (uid: string, repo: string, nombre: string): ReciboOriginalV1 => ({
  ruta_storage: `${uid}/${repo}/${nombre}`,
  sha256_servidor: 'f'.repeat(64),
  tamano_bytes: 100,
  mime: 'image/jpeg',
  recibo: `v1.${'c'.repeat(20)}.${'d'.repeat(43)}`,
  expira_en: new Date(AHORA + 7 * 86_400_000).toISOString(),
});

function nueva(reporte_id: string, origen: 'live' | 'galeria' = 'live'): EntradaClipNueva {
  const ids = ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  const { payload } = construirPayloadClip({
    reporte_id,
    uid: UID,
    clip: { evidencia_id: '11111111-1111-4111-8111-111111111111', mime: 'video/webm', tamanoBytes: 4, duracionS: 10, sha256: 'a'.repeat(64) },
    fotogramas: ids.map((evidencia_id, i) => ({ evidencia_id, mime: 'image/jpeg', tamanoBytes: 100, ancho: 1280, alto: 720, hash: 'b'.repeat(64), orden: i + 1 })),
    ubicacion: { lat: 6.24, lon: -75.58 },
    aviso_legal_id: '66666666-6666-4666-8666-666666666666',
    consentimiento_hash: 'f'.repeat(64),
    cliente_version: 'qtpillo-pwa/0.0.0',
    origen_captura: origen,
  });
  if (!payload) throw new Error('payload de prueba inválido');
  return {
    reporte_id,
    uid: UID,
    clipBlob: new Blob(['clip'], { type: 'video/webm' }),
    clipMime: 'video/webm',
    clipDuracionS: 10,
    clipSha256: 'a'.repeat(64),
    fotogramas: payload.evidencias.map((e, i) => ({ evidencia_id: ids[i]!, ruta_storage: e.ruta_storage, mime: 'image/jpeg', blob: new Blob([`f${i}`], { type: 'image/jpeg' }), subido: false })),
    payload,
  };
}

function montar(adapter: Partial<IngestaClipApiAdapter>, almacen = new AlmacenClipsMemoria()) {
  TestBed.configureTestingModule({
    providers: [
      ColaClipsService,
      { provide: ALMACEN_CLIPS, useValue: almacen },
      { provide: IngestaClipApiAdapter, useValue: adapter },
      { provide: SesionService, useValue: { uid: () => UID } },
      { provide: RELOJ_CLIPS, useValue: () => AHORA },
    ],
  });
  return { cola: TestBed.inject(ColaClipsService), almacen };
}

describe('ColaClipsService — camino feliz', () => {
  it('sube clip, cada fotograma y crea el reporte en orden; solo entonces queda recibido', async () => {
    const orden: string[] = [];
    const adapter = {
      subirClip: vi.fn(async (_r: string, _b: Blob, _d: number, nombre: string) => {
        orden.push('clip');
        return reciboClip(UID, REPO_ID, nombre);
      }),
      subirFotograma: vi.fn(async (_r: string, _b: Blob, nombre: string) => {
        orden.push(`foto:${nombre}`);
        return { recibo: reciboFoto(UID, REPO_ID, nombre), nombre };
      }),
      crearReporteClip: vi.fn(async () => {
        orden.push('crear');
        return { reporte_id: REPO_ID, estado: 'recibido' as const, recibido_en: '2026-10-01T12:00:01Z', ya_recibido: false, numero_expediente: 'QTP-2026-000123' };
      }),
    };
    const { cola, almacen } = montar(adapter);
    await cola.encolar(nueva(REPO_ID));
    const resumen = await cola.procesar({ ignorarEspera: true });
    expect(resumen.enviados).toHaveLength(1);
    expect(orden[0]).toBe('clip');
    expect(orden.at(-1)).toBe('crear');
    const guardada = await almacen.obtener(REPO_ID);
    expect(guardada?.estado).toBe('recibido');
    expect(guardada?.numero_expediente).toBe('QTP-2026-000123');
  });
});

const REPO_ID = '11111111-2222-4333-8444-555555555555';

describe('ColaClipsService — un clip = un reporte', () => {
  it('dos clips de la misma sesión terminan con reporte_id y recibos independientes', async () => {
    const repo2 = '99999999-8888-4777-8666-555555555555';
    const adapter = {
      subirClip: vi.fn(async (r: string, _b: Blob, _d: number, nombre: string) => reciboClip(UID, r, nombre)),
      subirFotograma: vi.fn(async (r: string, _b: Blob, nombre: string) => ({ recibo: reciboFoto(UID, r, nombre), nombre })),
      crearReporteClip: vi.fn(async (payload: { reporte_id: string }) => ({ reporte_id: payload.reporte_id, estado: 'recibido' as const, recibido_en: '2026-10-01T12:00:01Z', ya_recibido: false })),
    };
    const { cola, almacen } = montar(adapter);
    await cola.encolar(nueva(REPO_ID));
    await cola.encolar(nueva(repo2));
    await cola.procesar({ ignorarEspera: true });
    const ids = (await almacen.listar()).map((e) => e.reporte_id).sort();
    expect(ids).toEqual([REPO_ID, repo2].sort());
    expect(adapter.subirClip.mock.calls.map((c) => c[0])).toEqual([REPO_ID, repo2]);
    for (const e of await almacen.listar()) expect(e.estado).toBe('recibido');
  });
});

describe('ColaClipsService — fallo y reintento idempotente', () => {
  it('un fallo de red deja error_recuperable (nunca recibido) y el reintento no vuelve a subir el clip', async () => {
    let crear = 0;
    const adapter = {
      subirClip: vi.fn(async (_r: string, _b: Blob, _d: number, nombre: string) => reciboClip(UID, REPO_ID, nombre)),
      subirFotograma: vi.fn(async (_r: string, _b: Blob, nombre: string) => ({ recibo: reciboFoto(UID, REPO_ID, nombre), nombre })),
      crearReporteClip: vi.fn(async () => {
        crear += 1;
        if (crear === 1) throw new ErrorIngesta('red', '');
        return { reporte_id: REPO_ID, estado: 'recibido' as const, recibido_en: '2026-10-01T12:00:01Z', ya_recibido: false };
      }),
    };
    const { cola, almacen } = montar(adapter);
    await cola.encolar(nueva(REPO_ID));
    await cola.procesar({ ignorarEspera: true });
    let guardada = await almacen.obtener(REPO_ID);
    expect(guardada?.estado).toBe('error_recuperable');
    expect(guardada?.estado).not.toBe('recibido');
    expect(guardada?.reciboClip).toBeDefined();
    const subidasClip = adapter.subirClip.mock.calls.length;

    await cola.reintentar(REPO_ID);
    guardada = await almacen.obtener(REPO_ID);
    expect(guardada?.estado).toBe('recibido');
    // Idempotencia: el recibo del clip ya estaba persistido, no se vuelve a subir.
    expect(adapter.subirClip.mock.calls.length).toBe(subidasClip);
    expect(adapter.crearReporteClip).toHaveBeenCalledTimes(2);
  });

  it('un fallo definitivo deja error_definitivo y no marca recibido', async () => {
    const adapter = {
      subirClip: vi.fn(async (_r: string, _b: Blob, _d: number, nombre: string) => reciboClip(UID, REPO_ID, nombre)),
      subirFotograma: vi.fn(async (_r: string, _b: Blob, nombre: string) => ({ recibo: reciboFoto(UID, REPO_ID, nombre), nombre })),
      crearReporteClip: vi.fn(async () => {
        throw new ErrorIngesta('validacion', 'CONTRATO');
      }),
    };
    const { cola, almacen } = montar(adapter);
    await cola.encolar(nueva(REPO_ID));
    await cola.procesar({ ignorarEspera: true });
    const guardada = await almacen.obtener(REPO_ID);
    expect(guardada?.estado).toBe('error_definitivo');
  });
});
