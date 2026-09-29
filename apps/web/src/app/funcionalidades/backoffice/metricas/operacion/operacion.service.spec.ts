import { TestBed } from '@angular/core/testing';
import operacionInvalida from '@contratos/examples/metricas_operacion.v1.invalido.json';
import operacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import usoInvalido from '@contratos/examples/metricas_uso.v1.invalido.json';
import usoValido from '@contratos/examples/metricas_uso.v1.valido.json';
import { vi } from 'vitest';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import { FUENTE_METRICAS_OPERACION, FUENTE_METRICAS_USO, type RespuestaRpc } from '../fuentes-metricas';
import { UsoService } from '../uso/uso.service';
import type { FiltroOperacion } from './operacion.logica';
import { OperacionService } from './operacion.service';

/**
 * Operación y Uso de la app con las fuentes por defecto (`FUENTE_METRICAS_OPERACION`, `FUENTE_METRICAS_USO`) sobre un
 * `SupabaseService` falso: nombre de la RPC y argumentos exactos, validación del contrato con los ejemplos de
 * `packages/contracts/examples/` y errores `MET-*` sin el texto de la base.
 */

const FILTRO: FiltroOperacion = { origen: 'real', rango: { desde: '2026-09-21', hasta: '2026-09-27' }, ciudadId: '05001' };

type Responder = (funcion: string, argumentos: unknown) => RespuestaRpc | Error;

function clienteFalso(responder: Responder, ciudades: { data: unknown; error: unknown } | Error) {
  const consulta = {
    select: vi.fn(() => consulta),
    eq: vi.fn(() => consulta),
    order: vi.fn(() => (ciudades instanceof Error ? Promise.reject(ciudades) : Promise.resolve(ciudades))),
  };
  const rpc = vi.fn(async (funcion: string, argumentos?: unknown) => {
    const respuesta = responder(funcion, argumentos);
    if (respuesta instanceof Error) throw respuesta;
    return respuesta;
  });
  return { from: vi.fn(() => consulta), rpc, consulta };
}

function montar(responder: Responder = () => ({ data: null, error: null }), ciudades: { data: unknown; error: unknown } | Error = { data: [], error: null }) {
  TestBed.resetTestingModule();
  const cliente = clienteFalso(responder, ciudades);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente } }] });
  return { operacionService: TestBed.inject(OperacionService), usoService: TestBed.inject(UsoService), cliente };
}

const responderCon = (datos: unknown): Responder => () => ({ data: datos, error: null });

describe('fuentes por defecto de Operación y Uso', () => {
  it('metricas_operacion con los argumentos de la RPC; sin ciudad, p_ciudad_id no viaja', async () => {
    const { cliente } = montar();
    const fuente = TestBed.inject(FUENTE_METRICAS_OPERACION);
    await fuente({ p_origen: 'simulado', p_desde: '2026-09-01', p_hasta: '2026-09-30', p_ciudad_id: '05001' });
    await fuente({ p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-30', p_ciudad_id: null });
    expect(cliente.rpc.mock.calls).toEqual([
      ['metricas_operacion', { p_origen: 'simulado', p_desde: '2026-09-01', p_hasta: '2026-09-30', p_ciudad_id: '05001' }],
      ['metricas_operacion', { p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-30' }],
    ]);
  });

  it('metricas_uso con el rango', async () => {
    const { cliente } = montar();
    await TestBed.inject(FUENTE_METRICAS_USO)({ p_desde: '2026-09-25', p_hasta: '2026-09-27' });
    expect(cliente.rpc).toHaveBeenCalledWith('metricas_uso', { p_desde: '2026-09-25', p_hasta: '2026-09-27' });
  });
});

describe('OperacionService', () => {
  it('pide metricas_operacion con el filtro y devuelve la respuesta validada', async () => {
    const { operacionService, cliente } = montar(responderCon(operacionValida.value));
    expect(await operacionService.cargar(FILTRO)).toEqual(operacionValida.value);
    expect(cliente.rpc).toHaveBeenCalledWith('metricas_operacion', { p_origen: 'real', p_desde: '2026-09-21', p_hasta: '2026-09-27', p_ciudad_id: '05001' });
  });

  it('un filtro que la base rechazaría no sale: MET-FILTRO o MET-RANGO sin llamar', async () => {
    const { operacionService, cliente } = montar(responderCon(operacionValida.value));
    await expect(operacionService.cargar({ ...FILTRO, ciudadId: 'Medellin' })).rejects.toMatchObject({ codigo: 'MET-FILTRO' });
    await expect(operacionService.cargar({ ...FILTRO, rango: { desde: '2026-09-28', hasta: '2026-09-27' } })).rejects.toMatchObject({ codigo: 'MET-RANGO' });
    expect(cliente.rpc).not.toHaveBeenCalled();
  });

  it('una respuesta fuera del contrato o de otro origen no se pinta: MET-CONTRATO', async () => {
    const invalida = montar(responderCon(operacionInvalida.value));
    await expect(invalida.operacionService.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    const otroOrigen = montar(responderCon(operacionValida.value));
    await expect(otroOrigen.operacionService.cargar({ ...FILTRO, origen: 'simulado' })).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    // A-11: otro periodo u otra ciudad que los pedidos tampoco se pinta (Producción la usa de respaldo).
    const mismo = montar(responderCon(operacionValida.value));
    await expect(mismo.operacionService.cargar({ ...FILTRO, rango: { desde: '2026-09-20', hasta: '2026-09-27' } })).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    await expect(mismo.operacionService.cargar({ ...FILTRO, rango: { desde: '2026-09-21', hasta: '2026-09-26' } })).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    await expect(mismo.operacionService.cargar({ ...FILTRO, ciudadId: null })).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
  });

  it('errores de la base y de la red como MET-*; «no disponible» solo si la función no existe', async () => {
    const rol = montar(() => ({ data: null, error: { code: '42501', message: 'metricas_no_autorizadas: las metricas son de validacion y administracion' } }));
    await expect(rol.operacionService.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-ROL' });
    const rango = montar(() => ({ data: null, error: { code: 'P0001', message: 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias' } }));
    await expect(rango.operacionService.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-RANGO' });
    const red = montar(() => new TypeError('Failed to fetch'));
    await expect(red.operacionService.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-RED' });
    const sinFuncion = montar(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.metricas_operacion' } }));
    await expect(sinFuncion.operacionService.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-NO-DISPONIBLE' });
  });

  it('una fuente inyectada reemplaza a la de Supabase', async () => {
    TestBed.resetTestingModule();
    const fuente = vi.fn(async () => ({ data: operacionValida.value, error: null }));
    TestBed.configureTestingModule({ providers: [{ provide: FUENTE_METRICAS_OPERACION, useValue: fuente }, { provide: SupabaseService, useValue: { configurado: true, cliente: {} } }] });
    expect(await TestBed.inject(OperacionService).cargar(FILTRO)).toEqual(operacionValida.value);
    expect(fuente).toHaveBeenCalledTimes(1);
  });

  it('ciudades activas por nombre para el filtro; si la lectura falla, ninguna', async () => {
    const { operacionService, cliente } = montar(undefined, { data: [{ codigo_dane: '05001', nombre: 'Medellín' }], error: null });
    expect(await operacionService.ciudades()).toEqual([{ codigoDane: '05001', nombre: 'Medellín' }]);
    expect(cliente.from).toHaveBeenCalledWith('ciudades');
    expect(cliente.consulta.eq).toHaveBeenCalledWith('activa', true);
    expect(await montar(undefined, { data: null, error: { code: '42501' } }).operacionService.ciudades()).toEqual([]);
    expect(await montar(undefined, new TypeError('Failed to fetch')).operacionService.ciudades()).toEqual([]);
  });
});

describe('UsoService', () => {
  const RANGO = { desde: '2026-09-25', hasta: '2026-09-27' };

  it('pide metricas_uso con el rango y valida metricas_uso.v1', async () => {
    const { usoService, cliente } = montar(responderCon(usoValido.value));
    expect(await usoService.cargar(RANGO)).toEqual(usoValido.value);
    expect(cliente.rpc).toHaveBeenCalledWith('metricas_uso', { p_desde: '2026-09-25', p_hasta: '2026-09-27' });
  });

  it('rango inválido sin llamar; fuera del contrato MET-CONTRATO; función inexistente MET-NO-DISPONIBLE; red MET-RED; rol MET-ROL', async () => {
    const { usoService, cliente } = montar(responderCon(usoInvalido.value));
    await expect(usoService.cargar({ desde: '2026-09-27', hasta: '2026-09-25' })).rejects.toMatchObject({ codigo: 'MET-RANGO' });
    expect(cliente.rpc).not.toHaveBeenCalled();
    await expect(usoService.cargar(RANGO)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    const sinFuncion = montar(() => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.metricas_uso' } }));
    await expect(sinFuncion.usoService.cargar(RANGO)).rejects.toMatchObject({ codigo: 'MET-NO-DISPONIBLE' });
    await expect(montar(() => new TypeError('Failed to fetch')).usoService.cargar(RANGO)).rejects.toMatchObject({ codigo: 'MET-RED' });
    const rol = montar(() => ({ data: null, error: { code: '42501', message: 'metricas_no_autorizadas' } }));
    await expect(rol.usoService.cargar(RANGO)).rejects.toMatchObject({ codigo: 'MET-ROL' });
  });
});
