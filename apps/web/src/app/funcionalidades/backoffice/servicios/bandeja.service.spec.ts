import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CicloSesionService } from '../../../compartido/clientes/ciclo-sesion';
import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { BandejaService, ESTADOS_BANDEJA, conteosDesdeFilas, type FilaConteoBandeja } from './bandeja.service';

/** El filtro, la búsqueda, la página y la selección de la bandeja no pasan a la siguiente persona que entra. */

describe('BandejaService — estado de la sesión', () => {
  function montar() {
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: {} } }] });
    return TestBed.inject(BandejaService);
  }

  function ensuciar(bandeja: BandejaService): void {
    bandeja.filtroEstado.set('aprobado');
    bandeja.busqueda.set('QTP-2026-000123');
    bandeja.pagina.set(3);
    bandeja.seleccionId.set('0e2e0000-0000-4000-8000-000000000001');
    bandeja.seleccionIndice.set(7);
  }

  function inicial(bandeja: BandejaService) {
    return {
      filtro: bandeja.filtroEstado(),
      busqueda: bandeja.busqueda(),
      pagina: bandeja.pagina(),
      seleccion: bandeja.seleccionId(),
      indice: bandeja.seleccionIndice(),
    };
  }

  const INICIAL = { filtro: 'en_revision', busqueda: '', pagina: 0, seleccion: null, indice: 0 };

  it('reiniciar vuelve a la bandeja inicial', () => {
    const bandeja = montar();
    ensuciar(bandeja);
    bandeja.reiniciar();
    expect(inicial(bandeja)).toEqual(INICIAL);
  });

  it('al cerrarse la sesión o pasar a otra cuenta se reinicia sola', () => {
    const bandeja = montar();
    ensuciar(bandeja);
    TestBed.inject(CicloSesionService).notificarCambioDeUsuario();
    expect(inicial(bandeja)).toEqual(INICIAL);
  });
});

describe('BandejaService — conteos con conteos_bandeja()', () => {
  const FILAS: FilaConteoBandeja[] = ESTADOS_BANDEJA.map((estado, i) => ({ estado, total: i === 0 ? '12' : i }));

  function conCliente(rpc: ReturnType<typeof vi.fn>) {
    const eq = vi.fn(async (_c: string, estado: string) => ({ count: estado === 'en_revision' ? 7 : 0, error: null }));
    const from = vi.fn(() => ({ select: () => ({ eq }) }));
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: { rpc, from } } }] });
    return { bandeja: TestBed.inject(BandejaService), from, eq };
  }

  it('una sola llamada a la RPC, sin argumentos, y ningún count por estado', async () => {
    const rpc = vi.fn(async () => ({ data: FILAS, error: null }));
    const { bandeja, from } = conCliente(rpc);
    const conteos = await bandeja.conteos();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('conteos_bandeja');
    expect(from).not.toHaveBeenCalled();
    expect(conteos).toEqual({ en_revision: 12, error_analisis: 1, devuelto: 2, en_analisis: 3, recibido: 4, aprobado: 5, rechazado: 6, duplicado: 7, descartado: 8 });
  });

  it('sin la función en la base (PGRST202) cae a los nueve conteos por estado', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.conteos_bandeja' } }));
    const { bandeja, eq } = conCliente(rpc);
    const conteos = await bandeja.conteos();
    expect(eq).toHaveBeenCalledTimes(ESTADOS_BANDEJA.length);
    expect(conteos['en_revision']).toBe(7);
  });

  it('sin rol de validación (42501) propaga el error; no hay respaldo', async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: '42501', message: 'bandeja_no_autorizada: rol' } }));
    const { bandeja, from } = conCliente(rpc);
    await expect(bandeja.conteos()).rejects.toMatchObject({ code: '42501' });
    expect(from).not.toHaveBeenCalled();
  });

  it('conteosDesdeFilas: los nueve estados, 0 para los ausentes o ilegibles, e ignora estados ajenos', () => {
    const conteos = conteosDesdeFilas([
      { estado: 'aprobado', total: '3' },
      { estado: 'rechazado', total: 'x' },
      { estado: 'otro' as FilaConteoBandeja['estado'], total: 9 },
    ]);
    expect(Object.keys(conteos)).toEqual([...ESTADOS_BANDEJA]);
    expect(conteos['aprobado']).toBe(3);
    expect(conteos['rechazado']).toBe(0);
    expect(conteos['en_revision']).toBe(0);
  });
});
