import { Injector } from '@angular/core';
import { vi } from 'vitest';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import { CIUDAD_SINTETICA, INFRACCIONES_SINTETICAS, LIMITE_CON_CRS, MAPA_CALOR_SINTETICO, SERIE_SINTETICA } from '../mapa-calor.fixtures';
import { ErrorFormaMapa } from '../mapa-calor.logica';
import { MapaService } from './mapa.service';

interface Respuesta {
  data?: unknown;
  error?: unknown;
}

/** Cliente falso: `from()` encadena select/not/eq/order y resuelve con la respuesta de la tabla; `rpc()` registra la llamada. */
function clienteFalso(tablas: Record<string, Respuesta>, rpcs: Record<string, Respuesta>) {
  const llamadas: { tabla?: string; cadena: string[]; rpc?: string; argumentos?: unknown }[] = [];
  const rpc = vi.fn(async (nombre: string, argumentos: unknown) => {
    llamadas.push({ rpc: nombre, cadena: [], argumentos });
    return rpcs[nombre] ?? { data: null, error: { code: 'PGRST202', message: 'sin rpc' } };
  });
  const from = vi.fn((tabla: string) => {
    const registro = { tabla, cadena: [] as string[] };
    llamadas.push(registro);
    const consulta = {
      select: (columnas: string) => (registro.cadena.push(`select:${columnas}`), consulta),
      not: (...args: unknown[]) => (registro.cadena.push(`not:${args.join(',')}`), consulta),
      eq: (...args: unknown[]) => (registro.cadena.push(`eq:${args.join(',')}`), consulta),
      order: (columna: string) => (registro.cadena.push(`order:${columna}`), consulta),
      then: (resolver: (r: Respuesta) => void) => resolver(tablas[tabla] ?? { data: [], error: null }),
    };
    return consulta;
  });
  return { cliente: { from, rpc }, llamadas, rpc, from };
}

/** Inyector propio por montaje: varios servicios en un mismo `it` sin reconfigurar el TestBed. */
function montar(tablas: Record<string, Respuesta> = {}, rpcs: Record<string, Respuesta> = {}) {
  const falso = clienteFalso(tablas, rpcs);
  const inyector = Injector.create({
    providers: [MapaService, { provide: SupabaseService, useValue: { cliente: falso.cliente, configurado: true } }],
  });
  return { servicio: inyector.get(MapaService), ...falso };
}

describe('MapaService', () => {
  it('ciudadesConLimite pide codigo_dane, nombre y limite no nulo por nombre, elimina el crs y omite límites que no son MultiPolygon', async () => {
    const { servicio, llamadas } = montar({
      ciudades: {
        data: [
          { codigo_dane: CIUDAD_SINTETICA.codigo_dane, nombre: CIUDAD_SINTETICA.nombre, limite: LIMITE_CON_CRS },
          { codigo_dane: '11001', nombre: 'Bogotá', limite: { type: 'Point', coordinates: [-74, 4.6] } },
        ],
        error: null,
      },
    });
    const ciudades = await servicio.ciudadesConLimite();
    expect(llamadas[0]).toEqual({ tabla: 'ciudades', cadena: ['select:codigo_dane, nombre, limite', 'not:limite,is,', 'order:nombre'] });
    expect(ciudades).toEqual([{ codigoDane: '99999', nombre: 'Ciudad Sintética', limite: CIUDAD_SINTETICA.limite }]);
    expect('crs' in ciudades[0]!.limite).toBe(false);
  });

  it('ciudadesConLimite y codigos propagan el error de PostgREST y toleran data nula', async () => {
    const error = { code: '42501', message: 'permission denied' };
    const { servicio } = montar({ ciudades: { data: null, error }, infracciones: { data: null, error: null } });
    await expect(servicio.ciudadesConLimite()).rejects.toBe(error);
    expect(await servicio.codigos()).toEqual([]);
  });

  it('codigos lee los vigentes ordenados por código', async () => {
    const { servicio, llamadas } = montar({ infracciones: { data: [...INFRACCIONES_SINTETICAS], error: null } });
    const codigos = await servicio.codigos();
    expect(llamadas[0]).toEqual({ tabla: 'infracciones', cadena: ['select:codigo, descripcion', 'eq:vigente,true', 'order:codigo'] });
    expect(codigos).toEqual(INFRACCIONES_SINTETICAS.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion })));
  });

  it('mapaCalor llama a la RPC con los argumentos tal cual y devuelve la respuesta verificada', async () => {
    const { servicio, rpc } = montar({}, { mapa_calor_reportes: { data: MAPA_CALOR_SINTETICO, error: null } });
    const argumentos = { p_ciudad_id: '99999', p_desde: '2026-08-17', p_hasta: '2026-09-15', p_tamano_celda_m: 500 as const };
    const respuesta = await servicio.mapaCalor(argumentos);
    expect(rpc).toHaveBeenCalledWith('mapa_calor_reportes', argumentos);
    expect(respuesta).toBe(MAPA_CALOR_SINTETICO);
  });

  it('mapaCalor propaga el error de la base y falla cerrado ante una forma inesperada', async () => {
    const error = { code: '42501', message: 'mapa_calor_no_autorizado' };
    const { servicio } = montar({}, { mapa_calor_reportes: { data: null, error } });
    const argumentos = { p_ciudad_id: '99999', p_desde: '2026-08-17', p_hasta: '2026-09-15', p_tamano_celda_m: 500 as const };
    await expect(servicio.mapaCalor(argumentos)).rejects.toBe(error);

    const conPuntos = montar({}, { mapa_calor_reportes: { data: { ...MAPA_CALOR_SINTETICO, puntos: [[-75.5, 6.2]] }, error: null } });
    await expect(conPuntos.servicio.mapaCalor(argumentos)).rejects.toBeInstanceOf(ErrorFormaMapa);
  });

  it('serie llama a serie_reportes, devuelve las filas verificadas y falla cerrado si una fila no cumple', async () => {
    const { servicio, rpc } = montar({}, { serie_reportes: { data: SERIE_SINTETICA, error: null } });
    const argumentos = { p_desde: '2026-08-17', p_hasta: '2026-09-15', p_granularidad: 'dia', p_ciudad_id: '99999' };
    expect(await servicio.serie(argumentos)).toBe(SERIE_SINTETICA);
    expect(rpc).toHaveBeenCalledWith('serie_reportes', argumentos);

    const rota = montar({}, { serie_reportes: { data: [{ ...SERIE_SINTETICA[0], autor_id: 'x' }], error: null } });
    await expect(rota.servicio.serie(argumentos)).rejects.toBeInstanceOf(ErrorFormaMapa);

    const error = { code: '22023', message: 'granularidad_no_permitida' };
    const conError = montar({}, { serie_reportes: { data: null, error } });
    await expect(conError.servicio.serie(argumentos)).rejects.toBe(error);
  });
});
