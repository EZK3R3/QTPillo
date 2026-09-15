import { TestBed } from '@angular/core/testing';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import { vi } from 'vitest';

import fixtureValido from '@contratos/examples/ingesta_reporte.v1.valido.json';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { clasificarErrorStorage, esObjetoExistente } from '../servicios/subida-evidencias.service';
import { clasificarProblema } from './ingesta-api.adapter';
import { IngestaRpcAdapter, aArgumentosCrearReporte } from './ingesta-rpc.adapter';
import { ErrorIngesta, clasificarErrorIngesta } from './puerto-ingesta';

const payload = fixtureValido.value as IngestaReporteV1;

describe('aArgumentosCrearReporte (ingesta_reporte.v1 → p_*)', () => {
  it('cada clave del fixture válido pasa a p_<clave> y sha256_servidor = hash_cliente', () => {
    const args = aArgumentosCrearReporte(payload);
    const claves = Object.keys(payload).map((k) => `p_${k}`).sort();
    expect(Object.keys(args).sort()).toEqual(claves);
    expect(args.p_reporte_id).toBe(payload.reporte_id);
    expect(args.p_ubicacion).toEqual(payload.ubicacion);
    expect(args.p_tap).toEqual(payload.tap);
    expect(args.p_origen_captura).toBe('live');
    const evidencias = args.p_evidencias as Record<string, unknown>[];
    expect(evidencias).toHaveLength(payload.evidencias.length);
    payload.evidencias.forEach((e, i) => {
      expect(evidencias[i]).toEqual({ ...e, sha256_servidor: e.hash_cliente });
    });
  });

  it('omite las claves opcionales ausentes para que apliquen los default', () => {
    const minimo: IngestaReporteV1 = {
      reporte_id: payload.reporte_id,
      ubicacion: payload.ubicacion,
      aviso_legal_id: payload.aviso_legal_id,
      consentimiento_hash: payload.consentimiento_hash,
      origen_captura: 'live',
      evidencias: payload.evidencias.slice(0, 1),
    };
    const args = aArgumentosCrearReporte(minimo);
    expect(Object.keys(args).sort()).toEqual(
      ['p_aviso_legal_id', 'p_consentimiento_hash', 'p_evidencias', 'p_origen_captura', 'p_reporte_id', 'p_ubicacion'].sort(),
    );
  });
});

function clienteRpc(rpc: ReturnType<typeof vi.fn>, filaVista: { reporte_id: string; estado: string } | null) {
  const maybeSingle = vi.fn(async () => ({ data: filaVista, error: null }));
  const eq = vi.fn(() => ({ maybeSingle }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { cliente: { rpc, from }, mocks: { from, select, eq, maybeSingle } };
}

function adaptador(cliente: unknown): IngestaRpcAdapter {
  TestBed.configureTestingModule({
    providers: [IngestaRpcAdapter, { provide: SupabaseService, useValue: { cliente, configurado: true } }],
  });
  return TestBed.inject(IngestaRpcAdapter);
}

describe('IngestaRpcAdapter', () => {
  it('devuelve estado y recibido_en que fija la base', async () => {
    const rpc = vi.fn(async () => ({
      data: [{ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z' }],
      error: null,
    }));
    const r = await adaptador(clienteRpc(rpc, null).cliente).ingerir(payload);
    expect(rpc).toHaveBeenCalledWith('crear_reporte', aArgumentosCrearReporte(payload));
    expect(r).toEqual({ reporte_id: payload.reporte_id, estado: 'recibido', recibido_en: '2026-09-14T13:42:09Z', ya_recibido: false });
  });

  it('23505 (reporte_id repetido) es idempotente: se confirma en v_mis_reportes', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "reportes_pkey"' } }));
    const falso = clienteRpc(rpc, { reporte_id: payload.reporte_id, estado: 'en_analisis' });
    const r = await adaptador(falso.cliente).ingerir(payload);
    expect(falso.mocks.from).toHaveBeenCalledWith('v_mis_reportes');
    expect(falso.mocks.eq).toHaveBeenCalledWith('reporte_id', payload.reporte_id);
    expect(r).toEqual({ reporte_id: payload.reporte_id, estado: 'en_analisis', recibido_en: null, ya_recibido: true });
  });

  it('23505 sin fila visible no se da por recibido', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: '23505', message: 'duplicate' } }));
    await expect(adaptador(clienteRpc(rpc, null).cliente).ingerir(payload)).rejects.toMatchObject({ tipo: 'validacion', codigo: 'ING-VAL-DUP' });
  });

  it('el rechazo del trigger de consentimiento es un error tipado, no reintentable', async () => {
    const rpc = vi.fn(async () => ({
      data: null,
      error: { code: 'P0001', message: 'consentimiento_invalido: el hash enviado no corresponde al aviso vigente' },
    }));
    const error = await adaptador(clienteRpc(rpc, null).cliente).ingerir(payload).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorIngesta);
    expect(error).toMatchObject({ tipo: 'consentimiento', codigo: 'ING-CON-HASH', reintentable: false });
    expect((error as ErrorIngesta).mensajeHumano).not.toMatch(/hash|error|[!¡]/i);
  });
});

describe('clasificación de errores', () => {
  it('red, sesión, validación y servidor', () => {
    expect(clasificarErrorIngesta({ code: '', message: 'TypeError: Failed to fetch' }).tipo).toBe('red');
    expect(clasificarErrorIngesta({ code: 'P0001', message: 'sesion_requerida: crear_reporte exige una sesion' }).tipo).toBe('sesion');
    expect(clasificarErrorIngesta({ code: 'PGRST301', message: 'JWT expired' }).tipo).toBe('sesion');
    expect(clasificarErrorIngesta({ code: 'P0001', message: 'evidencias_invalidas: se esperan entre 1 y 3' }).tipo).toBe('validacion');
    expect(clasificarErrorIngesta({ code: '23514', message: 'violates check constraint' }).tipo).toBe('validacion');
    expect(clasificarErrorIngesta({ code: 'XX000', message: 'internal' })).toMatchObject({ tipo: 'servidor', codigo: 'ING-SRV-XX000' });
    expect(new ErrorIngesta('red').mensajeHumano).toBe('Guardado en tu dispositivo. Se enviará cuando haya conexión.');
  });

  it('problem+json de la API', () => {
    expect(clasificarProblema(422, { type: 'https://qtpillo.quipux.com/problemas/consentimiento-invalido' }).tipo).toBe('consentimiento');
    expect(clasificarProblema(401, null).tipo).toBe('sesion');
    expect(clasificarProblema(422, { code: 'evidencias_invalidas' }).tipo).toBe('validacion');
    expect(clasificarProblema(503, null).tipo).toBe('servidor');
  });

  it('Storage: 409/Duplicate al reintentar la misma ruta es éxito; lo demás se tipa', () => {
    expect(esObjetoExistente({ status: 400, statusCode: '409', message: 'The resource already exists' })).toBe(true);
    expect(esObjetoExistente({ status: 409, message: 'Duplicate' })).toBe(true);
    expect(esObjetoExistente({ status: 403, message: 'new row violates row-level security policy' })).toBe(false);
    expect(clasificarErrorStorage({ status: 403, message: 'new row violates row-level security policy' }).tipo).toBe('sesion');
    expect(clasificarErrorStorage({ status: 413, message: 'Payload too large' }).tipo).toBe('validacion');
    expect(clasificarErrorStorage({ message: 'Failed to fetch' }).tipo).toBe('red');
    expect(clasificarErrorStorage({ status: 500, message: 'boom' }).tipo).toBe('servidor');
  });
});
