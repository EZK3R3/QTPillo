import { TestBed } from '@angular/core/testing';
import publicasInvalidas from '@contratos/examples/estadisticas_publicas.v1.invalido.json';
import publicasValidas from '@contratos/examples/estadisticas_publicas.v1.valido.json';
import { vi } from 'vitest';

import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { ErrorCifras, EstadisticasPublicasService, FUENTE_ESTADISTICAS_PUBLICAS, VIGENCIA_LECTURA_MS, type FuenteEstadisticas } from './estadisticas-publicas.service';

function montar(fuente: FuenteEstadisticas) {
  TestBed.resetTestingModule();
  const espia = vi.fn(fuente);
  TestBed.configureTestingModule({ providers: [{ provide: FUENTE_ESTADISTICAS_PUBLICAS, useValue: espia }] });
  return { servicio: TestBed.inject(EstadisticasPublicasService), fuente: espia };
}

describe('EstadisticasPublicasService', () => {
  it('devuelve la instantánea validada contra estadisticas_publicas.v1', async () => {
    const { servicio } = montar(async () => ({ data: publicasValidas.value, error: null }));
    expect(await servicio.cargar()).toEqual(publicasValidas.value);
  });

  it('null de la base: aún no hay instantánea (no es un error)', async () => {
    const { servicio } = montar(async () => ({ data: null, error: null }));
    expect(await servicio.cargar()).toBeNull();
  });

  it('una respuesta que no cumple el contrato no se pinta: TRA-CONTRATO', async () => {
    const { servicio } = montar(async () => ({ data: publicasInvalidas.value, error: null }));
    await expect(servicio.cargar()).rejects.toMatchObject({ codigo: 'TRA-CONTRATO' });
  });

  it('errores de la base o de la red como TRA-*, sin su texto', async () => {
    const noDisponible = montar(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.estadisticas_publicas' } }));
    await expect(noDisponible.servicio.cargar()).rejects.toBeInstanceOf(ErrorCifras);
    await expect(noDisponible.servicio.cargar()).rejects.toMatchObject({ codigo: 'TRA-NO-DISPONIBLE' });
    const sinRed = montar(async () => {
      throw new TypeError('Failed to fetch');
    });
    const error = await sinRed.servicio.cargar().catch((e: ErrorCifras) => e);
    expect(error).toMatchObject({ codigo: 'TRA-RED' });
    expect((error as ErrorCifras).mensaje).not.toMatch(/fetch/i);
  });

  it('la fuente por defecto llama a estadisticas_publicas sin argumentos con el cliente Supabase', async () => {
    TestBed.resetTestingModule();
    const rpc = vi.fn(async () => ({ data: publicasValidas.value, error: null }));
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: { rpc } } }] });
    expect(await TestBed.inject(EstadisticasPublicasService).cargar()).toEqual(publicasValidas.value);
    expect(rpc.mock.calls).toEqual([['estadisticas_publicas']]);
  });

  it('sin proyecto configurado no pregunta a nadie y dice que no está disponible (TRA-NO-DISPONIBLE), nunca datos de relleno', async () => {
    TestBed.resetTestingModule();
    const rpc = vi.fn();
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: false, cliente: { rpc } } }] });
    await expect(TestBed.inject(EstadisticasPublicasService).cargar()).rejects.toMatchObject({ codigo: 'TRA-NO-DISPONIBLE' });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('«no disponible» solo cuando la función no existe en la base', async () => {
    const { servicio } = montar(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.estadisticas_publicas' } }));
    await expect(servicio.cargar()).rejects.toMatchObject({ codigo: 'TRA-NO-DISPONIBLE' });
  });

  it('reutiliza una lectura correcta 10 minutos; una fallida no se guarda', async () => {
    const { servicio, fuente } = montar(async () => ({ data: publicasValidas.value, error: null }));
    await servicio.cargar(1_000);
    await servicio.cargar(1_000 + VIGENCIA_LECTURA_MS - 1);
    expect(fuente).toHaveBeenCalledTimes(1);
    await servicio.cargar(1_000 + VIGENCIA_LECTURA_MS);
    expect(fuente).toHaveBeenCalledTimes(2);

    let intentos = 0;
    const inestable = montar(async () => (++intentos === 1 ? { data: null, error: { message: 'Failed to fetch' } } : { data: publicasValidas.value, error: null }));
    await expect(inestable.servicio.cargar(5_000)).rejects.toMatchObject({ codigo: 'TRA-RED' });
    expect(await inestable.servicio.cargar(5_001)).toEqual(publicasValidas.value);
    expect(inestable.fuente).toHaveBeenCalledTimes(2);
  });
});
