import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import {
  ArgumentoInvalido,
  FuncionNoDisponible,
  TRANSPORTE_CONTRATO,
  TRANSPORTE_NO_DISPONIBLE,
  esJson,
  transporteRpc,
  type ClienteRpc,
} from './rpc-contrato';
import { SupabaseService } from './supabase.service';

const REPORTE = '11111111-2222-4333-8444-555555555555';

/** Cliente con solo `rpc`: devuelve `respuesta` y registra cada llamada. */
function clienteFalso(respuesta: { data: unknown; error: unknown } = { data: { ok: true }, error: null }) {
  const rpc = vi.fn(async (_funcion: string, _argumentos: unknown) => respuesta);
  return { rpc, cliente: { rpc } as unknown as ClienteRpc };
}

/** Puerto de las funciones con contrato: por `cliente.rpc` con Supabase configurado; sin entorno, falla cerrado. */
describe('TRANSPORTE_CONTRATO', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('sin Supabase configurado no está disponible y rechaza cada llamada sin salir a la red', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: false } }] });
    const transporte = TestBed.inject(TRANSPORTE_CONTRATO);
    expect(transporte).toBe(TRANSPORTE_NO_DISPONIBLE);
    expect(transporte.disponible).toBe(false);
    const error = await transporte.llamar('casos_parecidos', { p_reporte_id: 'x' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(FuncionNoDisponible);
    expect(error).toMatchObject({ code: 'RPC-NO-DISPONIBLE', funcion: 'casos_parecidos' });
    expect((error as Error).message).toContain('casos_parecidos');
  });

  it('con Supabase configurado llama a cliente.rpc con la sesión del navegador', async () => {
    const { rpc, cliente } = clienteFalso({ data: { reporte_id: REPORTE }, error: null });
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente } }] });
    const transporte = TestBed.inject(TRANSPORTE_CONTRATO);
    expect(transporte.disponible).toBe(true);
    await expect(transporte.llamar('preferencia_entrenamiento', { p_reporte_id: REPORTE })).resolves.toEqual({ reporte_id: REPORTE });
    expect(rpc).toHaveBeenCalledWith('preferencia_entrenamiento', { p_reporte_id: REPORTE });
  });
});

describe('transporteRpc', () => {
  it('cada función publicada pasa sus argumentos con la firma de la base', async () => {
    const { rpc, cliente } = clienteFalso();
    const t = transporteRpc(() => cliente);
    const solicitud = { campo: 'placa', veredicto: 'correcto', lista: [1, 'a', null], anidado: { x: true } };
    await t.llamar('registrar_retroalimentacion', { p_solicitud: solicitud });
    await t.llamar('retroalimentaciones_reporte', { p_reporte_id: REPORTE });
    await t.llamar('casos_parecidos', { p_reporte_id: REPORTE, p_origen: 'simulado' });
    await t.llamar('excluir_reporte_entrenamiento', { p_reporte_id: REPORTE });
    expect(rpc.mock.calls).toEqual([
      ['registrar_retroalimentacion', { p_solicitud: solicitud }],
      ['retroalimentaciones_reporte', { p_reporte_id: REPORTE }],
      ['casos_parecidos', { p_reporte_id: REPORTE, p_origen: 'simulado' }],
      ['excluir_reporte_entrenamiento', { p_reporte_id: REPORTE }],
    ]);
  });

  it('las métricas omiten p_ciudad_id nulo (aplica el default: todas las ciudades) y lo pasan si hay ciudad', async () => {
    const { rpc, cliente } = clienteFalso();
    const t = transporteRpc(() => cliente);
    const base = { p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-30' };
    await t.llamar('metricas_retroalimentacion', { ...base, p_ciudad_id: null });
    await t.llamar('metricas_retroalimentacion', { ...base, p_ciudad_id: '05001' });
    expect(rpc.mock.calls[0]).toEqual(['metricas_retroalimentacion', base]);
    expect(rpc.mock.calls[1]).toEqual(['metricas_retroalimentacion', { ...base, p_ciudad_id: '05001' }]);
    // Sin origen opcional en casos parecidos tampoco viaja la clave.
    await t.llamar('casos_parecidos', { p_reporte_id: REPORTE, p_origen: null });
    expect(rpc.mock.calls[2]).toEqual(['casos_parecidos', { p_reporte_id: REPORTE }]);
  });

  it('la concordancia del evaluador pasa la misma firma que las métricas de retroalimentación', async () => {
    const { rpc, cliente } = clienteFalso();
    const t = transporteRpc(() => cliente);
    const base = { p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-30' };
    await t.llamar('metricas_concordancia_evaluador', { ...base, p_ciudad_id: null });
    await t.llamar('metricas_concordancia_evaluador', { ...base, p_ciudad_id: '05001' });
    expect(rpc.mock.calls).toEqual([
      ['metricas_concordancia_evaluador', base],
      ['metricas_concordancia_evaluador', { ...base, p_ciudad_id: '05001' }],
    ]);
    const error = await t.llamar('metricas_concordancia_evaluador', { ...base, p_origen: 'inventado' }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ArgumentoInvalido);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('un argumento con otra forma es ArgumentoInvalido (RPC-ARGUMENTOS) y no llama a la base', async () => {
    const { rpc, cliente } = clienteFalso();
    const t = transporteRpc(() => cliente);
    const casos = [
      t.llamar('casos_parecidos', { p_reporte_id: 7 }),
      t.llamar('casos_parecidos', { p_reporte_id: REPORTE, p_origen: 'inventado' }),
      t.llamar('metricas_retroalimentacion', { p_origen: 'real', p_desde: '2026-09-01' }),
      t.llamar('registrar_retroalimentacion', { p_solicitud: { cuando: new Date() } }),
    ];
    for (const llamada of casos) {
      const error = await llamada.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ArgumentoInvalido);
      expect(error).toMatchObject({ code: 'RPC-ARGUMENTOS' });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('el error de PostgREST se propaga tal cual para que la pantalla lo traduzca', async () => {
    const errorBase = { code: '42501', message: 'retroalimentacion_no_autorizada: sin rol' };
    const { cliente } = clienteFalso({ data: null, error: errorBase });
    await expect(transporteRpc(() => cliente).llamar('retroalimentaciones_reporte', { p_reporte_id: REPORTE })).rejects.toBe(errorBase);
  });
});

describe('esJson', () => {
  it('acepta primitivos, listas y objetos planos; rechaza lo que jsonb no representa', () => {
    expect([null, 'a', 1, true, [1, [2]], { a: { b: [null] }, c: undefined }, Object.create(null)].every(esJson)).toBe(true);
    expect([Number.NaN, Number.POSITIVE_INFINITY, undefined, () => 1, new Date(), new Map(), [1, Symbol('s')], { a: 1n }].some(esJson)).toBe(false);
  });
});
