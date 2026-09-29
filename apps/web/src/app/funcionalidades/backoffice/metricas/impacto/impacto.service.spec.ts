import { TestBed } from '@angular/core/testing';
import invalido from '@contratos/examples/metricas_impacto.v1.invalido.json';
import { vi } from 'vitest';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import type { RespuestaRpc } from '../fuentes-metricas';
import { FUENTE_METRICAS_IMPACTO, type ArgumentosImpacto } from './fuente-impacto';
import { IMPACTO, conCambios, conOrigen } from './impacto.fixtures';
import { ImpactoService, type FiltroImpacto } from './impacto.service';

/**
 * IM-01: `metricas_impacto` por `FUENTE_METRICAS_IMPACTO` (inyectada) con los argumentos exactos, validación de
 * `metricas_impacto.v1` y del origen, periodo y ciudad pedidos (fallo cerrado `MET-CONTRATO`), filtros que la base
 * rechazaría detenidos antes de llamar y errores `MET-*` sin el texto de la base. El catálogo de infracciones desde un
 * `SupabaseService` falso.
 */

const FILTRO: FiltroImpacto = { origen: 'real', rango: { desde: '2026-09-01', hasta: '2026-09-29' }, ciudadId: '05001' };

type Responder = (argumentos: ArgumentosImpacto) => RespuestaRpc | Error;

function montar(responder: Responder = () => ({ data: IMPACTO, error: null }), catalogo: { data: unknown; error: unknown } | Error = { data: [], error: null }) {
  TestBed.resetTestingModule();
  const fuente = vi.fn(async (argumentos: ArgumentosImpacto) => {
    const respuesta = responder(argumentos);
    if (respuesta instanceof Error) throw respuesta;
    return respuesta;
  });
  const consulta = {
    select: vi.fn(() => consulta),
    eq: vi.fn(() => consulta),
    order: vi.fn(() => (catalogo instanceof Error ? Promise.reject(catalogo) : Promise.resolve(catalogo))),
  };
  const cliente = { from: vi.fn(() => consulta) };
  TestBed.configureTestingModule({
    providers: [
      { provide: FUENTE_METRICAS_IMPACTO, useValue: fuente },
      { provide: SupabaseService, useValue: { configurado: true, cliente } },
    ],
  });
  return { servicio: TestBed.inject(ImpactoService), fuente, cliente, consulta };
}

const error = (code: string, message: string): Responder => () => ({ data: null, error: { code, message } });

describe('ImpactoService.cargar', () => {
  it('pide metricas_impacto con el filtro y devuelve la respuesta validada', async () => {
    const { servicio, fuente } = montar();
    expect(await servicio.cargar(FILTRO)).toEqual(IMPACTO);
    expect(fuente).toHaveBeenCalledWith({ p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-29', p_ciudad_id: '05001' });
  });

  it('todas las ciudades viajan como null y el simulado se acepta si la base responde simulado', async () => {
    const { servicio, fuente } = montar((a) => ({ data: { ...conOrigen(a.p_origen), ciudad_id: a.p_ciudad_id }, error: null }));
    const datos = await servicio.cargar({ ...FILTRO, origen: 'simulado', ciudadId: null });
    expect(datos.origen).toBe('simulado');
    expect(fuente).toHaveBeenCalledWith(expect.objectContaining({ p_origen: 'simulado', p_ciudad_id: null }));
  });

  it('un filtro que la base rechazaría no sale: MET-FILTRO o MET-RANGO sin llamar', async () => {
    const { servicio, fuente } = montar();
    await expect(servicio.cargar({ ...FILTRO, ciudadId: 'Medellin' })).rejects.toMatchObject({ codigo: 'MET-FILTRO' });
    await expect(servicio.cargar({ ...FILTRO, rango: { desde: '2026-09-30', hasta: '2026-09-29' } })).rejects.toMatchObject({ codigo: 'MET-RANGO' });
    await expect(servicio.cargar({ ...FILTRO, rango: { desde: '2025-01-01', hasta: '2026-09-29' } })).rejects.toMatchObject({ codigo: 'MET-RANGO' });
    expect(fuente).not.toHaveBeenCalled();
  });

  it('fuera del contrato, con otro origen, otro periodo u otra ciudad no se pinta: MET-CONTRATO', async () => {
    await expect(montar(() => ({ data: invalido.value, error: null })).servicio.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    await expect(montar(() => ({ data: conOrigen('simulado'), error: null })).servicio.cargar(FILTRO)).rejects.toMatchObject({
      codigo: 'MET-CONTRATO',
      message: expect.stringContaining('origen distinto'),
    });
    await expect(montar(() => ({ data: conCambios({ desde: '2026-09-02' }), error: null })).servicio.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    await expect(montar(() => ({ data: conCambios({ hasta: '2026-09-28' }), error: null })).servicio.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    await expect(montar(() => ({ data: conCambios({ ciudad_id: null }), error: null })).servicio.cargar(FILTRO)).rejects.toMatchObject({
      codigo: 'MET-CONTRATO',
      message: expect.stringContaining('periodo o una ciudad'),
    });
    await expect(montar(() => ({ data: null, error: null })).servicio.cargar(FILTRO)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
  });

  it('errores de la base y de la red como MET-*, sin el texto de la base', async () => {
    const casos: readonly [Responder, string][] = [
      [error('42501', 'metricas_no_autorizadas: las metricas son de validacion y administracion'), 'MET-ROL'],
      [error('P0001', 'rango_fechas_invalido: desde <= hasta y como maximo 366 dias'), 'MET-RANGO'],
      [error('P0001', 'origen_invalido: real o simulado'), 'MET-FILTRO'],
      [error('P0001', 'ciudad_invalida: codigo DANE de 5 digitos'), 'MET-FILTRO'],
      [error('PGRST202', 'Could not find the function public.metricas_impacto'), 'MET-NO-DISPONIBLE'],
      [() => new TypeError('Failed to fetch'), 'MET-RED'],
      [error('XX000', 'algo interno con detalles'), 'MET-DESC'],
    ];
    for (const [responder, codigo] of casos) {
      const fallo = await montar(responder)
        .servicio.cargar(FILTRO)
        .then(
          () => null,
          (e: unknown) => e as { codigo: string; message: string },
        );
      expect(fallo?.codigo, codigo).toBe(codigo);
      expect(fallo?.message).not.toMatch(/metricas_no_autorizadas|detalles|Could not find/);
    }
  });

});

describe('FUENTE_METRICAS_IMPACTO por defecto', () => {
  it('rpc metricas_impacto con los argumentos exactos; sin ciudad, p_ciudad_id no viaja', async () => {
    TestBed.resetTestingModule();
    const rpc = vi.fn(async () => ({ data: IMPACTO, error: null }));
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: { rpc } } }] });
    const fuente = TestBed.inject(FUENTE_METRICAS_IMPACTO);
    await fuente({ p_origen: 'simulado', p_desde: '2026-09-01', p_hasta: '2026-09-29', p_ciudad_id: '05001' });
    await fuente({ p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-29', p_ciudad_id: null });
    expect(rpc.mock.calls).toEqual([
      ['metricas_impacto', { p_origen: 'simulado', p_desde: '2026-09-01', p_hasta: '2026-09-29', p_ciudad_id: '05001' }],
      ['metricas_impacto', { p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-29' }],
    ]);
    expect(await TestBed.inject(ImpactoService).cargar(FILTRO)).toEqual(IMPACTO);
  });
});

describe('ImpactoService.descripciones', () => {
  it('lee el catálogo vigente por código; un código repetido conserva la primera descripción', async () => {
    const { servicio, cliente, consulta } = montar(undefined, {
      data: [
        { codigo: 'C.02', descripcion: 'Estacionar en sitio prohibido' },
        { codigo: 'C.02', descripcion: 'Repetida' },
        { codigo: 'C.14', descripcion: 'Pico y placa' },
      ],
      error: null,
    });
    const mapa = await servicio.descripciones();
    expect([...mapa]).toEqual([
      ['C.02', 'Estacionar en sitio prohibido'],
      ['C.14', 'Pico y placa'],
    ]);
    expect(cliente.from).toHaveBeenCalledWith('infracciones');
    expect(consulta.select).toHaveBeenCalledWith('codigo, descripcion');
    expect(consulta.eq).toHaveBeenCalledWith('vigente', true);
  });

  it('si la lectura falla o no trae filas, ninguna descripción', async () => {
    expect((await montar(undefined, { data: null, error: { code: '42501' } }).servicio.descripciones()).size).toBe(0);
    expect((await montar(undefined, { data: null, error: null }).servicio.descripciones()).size).toBe(0);
    expect((await montar(undefined, new TypeError('Failed to fetch')).servicio.descripciones()).size).toBe(0);
  });
});
