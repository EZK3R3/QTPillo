import { TestBed } from '@angular/core/testing';
import corridaValida from '@contratos/examples/evaluacion_corrida.v1.valido.json';
import continuaValida from '@contratos/examples/metricas_evaluacion_continua.v1.valido.json';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';
import { vi } from 'vitest';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import { ErrorMetricas } from '../metricas.service';
import { EvaluacionService } from './evaluacion.service';
import { FUENTE_METRICAS_EVALUACION_CONTINUA, type ArgumentosContinua } from './fuente-continua';
import { IA, RECAPTURA, RECAPTURA_VARIADA, SPLICING } from './sombra.fixtures';

/**
 * Lecturas de Evaluación sobre `evaluaciones_corridas`: benchmark (50 corridas del origen y la partición, no retiradas, en
 * orden, con cada familia por ruta JSON y validada contra su fragmento) y sombra (`limit(1)` por detector con el bloque no
 * nulo filtrado con `->>`) y evaluación continua (`metricas_evaluacion_continua` por su puerto, validada contra su contrato y
 * su origen). Cliente Supabase y puerto falsos que registran cada petición; sin red.
 */

interface Peticion {
  readonly nombre: string;
  readonly filtros: [string, string, unknown][];
  select?: string;
  orden: [string, unknown][];
  limite?: number;
}

type Respuesta = { data: unknown; error: unknown } | Error;

function clienteFalso(responder: (p: Peticion) => Respuesta) {
  const peticiones: Peticion[] = [];
  const cliente = {
    from: (nombre: string) => {
      const p: Peticion = { nombre, filtros: [], orden: [] };
      peticiones.push(p);
      const c = {
        select: (columnas: string) => ((p.select = columnas), c),
        eq: (columna: string, valor: unknown) => (p.filtros.push([columna, 'eq', valor]), c),
        is: (columna: string, valor: unknown) => (p.filtros.push([columna, 'is', valor]), c),
        not: (columna: string, operador: string, valor: unknown) => (p.filtros.push([columna, `not.${operador}`, valor]), c),
        order: (columna: string, opciones: unknown) => (p.orden.push([columna, opciones]), c),
        limit: (n: number) => ((p.limite = n), c),
        then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
          const r = responder(p);
          return (r instanceof Error ? Promise.reject(r) : Promise.resolve(r)).then(ok, ko);
        },
      };
      return c;
    },
  };
  return { cliente, peticiones };
}

function montar(responder: (p: Peticion) => Respuesta) {
  const { cliente, peticiones } = clienteFalso(responder);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente } }] });
  return { servicio: TestBed.inject(EvaluacionService), peticiones };
}

const RESULTADOS = (corridaValida.value as unknown as EvaluacionCorridaV1).resultados;
const PROCEDENCIA = {
  id: 'c1',
  ejecutada_en: '2026-09-15T14:00:00Z',
  creado_en: '2026-09-15T14:01:00Z',
  origen_dato: 'simulado',
  particion: 'test',
  dataset_version: 'ds-2026-09-v1',
  dataset_hash: 'abc',
  perfil_ejecucion_id: 'p1',
  herramienta: 'pixelguard-benchmark',
  herramienta_version: '0.1.0',
  mvp: true,
  estado: 'completo',
};
const FILTRO = { origen: 'simulado', particion: 'test' } as const;

describe('EvaluacionService — benchmark', () => {
  it('pide las 50 corridas no retiradas del origen y la partición, más recientes primero, con las familias por ruta JSON', async () => {
    const { servicio, peticiones } = montar(() => ({ data: [{ ...PROCEDENCIA, ...RESULTADOS }], error: null }));
    const corridas = await servicio.benchmark(FILTRO);
    const [p] = peticiones;
    expect(p!.nombre).toBe('evaluaciones_corridas');
    expect(p!.select).toContain('fraude:payload->resultados->fraude');
    expect(p!.filtros).toEqual([
      ['origen_dato', 'eq', 'simulado'],
      ['particion', 'eq', 'test'],
      ['retirada_en', 'is', null],
    ]);
    expect(p!.orden).toEqual([
      ['ejecutada_en', { ascending: false }],
      ['creado_en', { ascending: false }],
    ]);
    expect(p!.limite).toBe(50);
    expect(corridas).toHaveLength(1);
    expect(Object.keys(corridas[0]!.bloques).sort()).toEqual(['clasificacion', 'cobertura', 'fraude', 'integridad', 'latencias', 'ocr', 'guardrails'].sort());
    expect(corridas[0]!.procedencia.corridaId).toBe('c1');
  });

  it('omite las familias vacías o nulas y descarta las filas de otro origen o sin procedencia (fallo cerrado)', async () => {
    const { servicio } = montar(() => ({
      data: [
        { ...PROCEDENCIA, fraude: [], ocr: null, cobertura: RESULTADOS.cobertura },
        { ...PROCEDENCIA, id: 'otro', origen_dato: 'real', cobertura: RESULTADOS.cobertura },
        { id: 'sin-fecha', origen_dato: 'simulado' },
      ],
      error: null,
    }));
    const corridas = await servicio.benchmark(FILTRO);
    expect(corridas).toHaveLength(1);
    expect(Object.keys(corridas[0]!.bloques)).toEqual(['cobertura']);
    const { servicio: vacio } = montar(() => ({ data: null, error: null }));
    expect(await vacio.benchmark(FILTRO)).toEqual([]);
  });

  it('un bloque que no cumple su fragmento de evaluacion_corrida.v1 invalida la lectura (MET-CONTRATO)', async () => {
    const { servicio } = montar(() => ({ data: [{ ...PROCEDENCIA, ocr: { muestras: -1, aciertos: 0, exactitud: 2 } }], error: null }));
    await expect(servicio.benchmark(FILTRO)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    // A-12: un bloque de tipo inesperado no se omite: falla cerrado.
    for (const raro of ['texto', 7, true]) {
      const { servicio: tipo } = montar(() => ({ data: [{ ...PROCEDENCIA, cobertura: RESULTADOS.cobertura, fraude: raro }], error: null }));
      await expect(tipo.benchmark(FILTRO), String(raro)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    }
  });

  it('traduce el error de PostgREST y la red caída a ErrorMetricas', async () => {
    const { servicio } = montar(() => ({ data: null, error: { code: '42501', message: 'permission denied' } }));
    await expect(servicio.benchmark(FILTRO)).rejects.toBeInstanceOf(ErrorMetricas);
    await expect(servicio.benchmark(FILTRO)).rejects.toMatchObject({ codigo: 'MET-ROL' });
    const { servicio: sinRed } = montar(() => new TypeError('Failed to fetch'));
    await expect(sinRed.benchmark(FILTRO)).rejects.toMatchObject({ codigo: 'MET-RED' });
  });
});

describe('EvaluacionService — detectores en sombra', () => {
  const real = { ...PROCEDENCIA, origen_dato: 'real' };
  const bloques: Record<string, unknown> = {
    recaptura_shadow: RECAPTURA_VARIADA,
    ia_generada_shadow: IA,
    splicing_shadow: SPLICING,
  };

  it('una petición por detector con limit(1) y el bloque no nulo (->>); valida cada bloque y los excluidos', async () => {
    const { servicio, peticiones } = montar((p) => {
      const clave = /bloque:payload->resultados->(\w+)/.exec(p.select ?? '')?.[1] ?? '';
      const excluidos = clave === 'splicing_shadow' ? { excluidos: [{ candidato: 'turbolens', causa: 'aceptacion_pendiente' }] } : {};
      return { data: [{ ...real, bloque: bloques[clave], ...excluidos }], error: null };
    });
    const sombra = await servicio.sombra({ origen: 'real', particion: 'test' });
    expect(peticiones).toHaveLength(3);
    for (const p of peticiones) {
      expect(p.limite).toBe(1);
      expect(p.filtros).toContainEqual(['retirada_en', 'is', null]);
      expect(p.filtros.find((f) => f[1] === 'not.is')?.[0]).toMatch(/^payload->resultados->>\w+_shadow$/);
    }
    expect(sombra.recaptura).toMatchObject({ estado: 'ok', procedencia: { corridaId: 'c1' } });
    expect(sombra.ia_generada.estado).toBe('ok');
    expect(sombra.splicing.estado).toBe('ok');
    expect(sombra.excluidos).toEqual([{ candidato: 'turbolens', causa: 'aceptacion_pendiente' }]);
  });

  it('sin fila o sin bloque → vacío; otro origen (de la fila o del bloque) nunca se muestra; bloque inválido → MET-CONTRATO', async () => {
    const { servicio } = montar((p) => {
      if (p.select?.includes('recaptura_shadow')) return { data: [], error: null };
      if (p.select?.includes('ia_generada_shadow')) return { data: [{ ...PROCEDENCIA, bloque: IA }], error: null };
      return { data: [{ ...real, bloque: { ...SPLICING, corte_evaluacion: 0.7 }, excluidos: [{ candidato: 'x', causa: 'y' }] }], error: null };
    });
    const sombra = await servicio.sombra({ origen: 'real', particion: 'test' });
    expect(sombra.recaptura).toEqual({ estado: 'vacio' });
    expect(sombra.ia_generada).toEqual({ estado: 'vacio' });
    expect(sombra.splicing).toMatchObject({ estado: 'error', codigo: 'MET-CONTRATO' });
    expect(sombra.excluidos).toEqual([]);

    const { servicio: mezclado } = montar(() => ({ data: [{ ...real, bloque: RECAPTURA }], error: null }));
    // El ejemplo del contrato es simulado: pedido como real, se rechaza aunque la fila diga real.
    expect((await mezclado.sombra({ origen: 'real', particion: 'test' })).recaptura).toMatchObject({ estado: 'error', codigo: 'MET-CONTRATO' });
  });

  it('excluidos fuera de su fragmento fallan cerrado (MET-CONTRATO, A-12); el error de un detector no oculta a los demás', async () => {
    const { servicio } = montar((p) => {
      if (p.select?.includes('recaptura_shadow')) return { data: null, error: { code: '42501', message: 'permission denied' } };
      if (p.select?.includes('ia_generada_shadow')) return new TypeError('Failed to fetch');
      return { data: [{ ...real, bloque: SPLICING, excluidos: [{ candidato: 'desconocido', causa: 'otra' }] }], error: null };
    });
    const sombra = await servicio.sombra({ origen: 'real', particion: 'test' });
    expect(sombra.recaptura).toMatchObject({ estado: 'error', codigo: 'MET-ROL' });
    expect(sombra.ia_generada).toMatchObject({ estado: 'error', codigo: 'MET-RED' });
    expect(sombra.splicing).toMatchObject({ estado: 'error', codigo: 'MET-CONTRATO' });
    expect(sombra.excluidos).toEqual([]);

    // Un bloque de tipo inesperado tampoco se toma por vacío; excluidos nulos o ausentes son ninguno.
    const { servicio: otro } = montar((p) => {
      if (p.select?.includes('recaptura_shadow')) return { data: [{ ...real, bloque: 'texto' }], error: null };
      if (p.select?.includes('ia_generada_shadow')) return { data: [{ ...real, bloque: [] }], error: null };
      return { data: [{ ...real, bloque: SPLICING, excluidos: null }], error: null };
    });
    const otra = await otro.sombra({ origen: 'real', particion: 'test' });
    expect(otra.recaptura).toMatchObject({ estado: 'error', codigo: 'MET-CONTRATO' });
    expect(otra.ia_generada).toEqual({ estado: 'vacio' });
    expect(otra.splicing.estado).toBe('ok');
    expect(otra.excluidos).toEqual([]);
  });
});

describe('EvaluacionService — evaluación continua', () => {
  const CONTINUA = continuaValida.value;
  const FILTRO_CONTINUA = { origen: 'real', rango: { desde: '2026-09-01', hasta: '2026-09-29' }, ciudadId: '05001' } as const;

  function montarContinua(responder: (a: ArgumentosContinua) => Promise<{ data: unknown; error: unknown }>) {
    const fuente = vi.fn(responder);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { configurado: true, cliente: {} } },
        { provide: FUENTE_METRICAS_EVALUACION_CONTINUA, useValue: fuente },
      ],
    });
    return { servicio: TestBed.inject(EvaluacionService), fuente };
  }

  it('pide origen, rango y ciudad y devuelve la respuesta que cumple el contrato', async () => {
    const { servicio, fuente } = montarContinua(async () => ({ data: CONTINUA, error: null }));
    const datos = await servicio.continua(FILTRO_CONTINUA);
    expect(fuente).toHaveBeenCalledWith({ p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-29', p_ciudad_id: '05001' });
    expect(datos.universo).toEqual({ reportes: 18, con_decision: 11, sin_origen: 2 });
  });

  it('filtro inválido: no llama a la base (MET-RANGO, MET-FILTRO)', async () => {
    const { servicio, fuente } = montarContinua(async () => ({ data: CONTINUA, error: null }));
    await expect(servicio.continua({ ...FILTRO_CONTINUA, rango: { desde: '2026-09-29', hasta: '2026-09-01' } })).rejects.toMatchObject({ codigo: 'MET-RANGO' });
    await expect(servicio.continua({ ...FILTRO_CONTINUA, ciudadId: 'Medellín' })).rejects.toMatchObject({ codigo: 'MET-FILTRO' });
    expect(fuente).not.toHaveBeenCalled();
  });

  it('fallo cerrado: fuera del contrato, otro origen, otro periodo u otra ciudad → MET-CONTRATO', async () => {
    const invalida = montarContinua(async () => ({ data: { ...CONTINUA, reporte_ids: ['x'] }, error: null }));
    await expect(invalida.servicio.continua(FILTRO_CONTINUA)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    const otroOrigen = montarContinua(async () => ({ data: { ...CONTINUA, origen: 'simulado' }, error: null }));
    await expect(otroOrigen.servicio.continua(FILTRO_CONTINUA)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    // A-11: la base repite el periodo y la ciudad; si no son los pedidos, no se pinta.
    const otroPeriodo = montarContinua(async () => ({ data: { ...CONTINUA, desde: '2026-08-01' }, error: null }));
    await expect(otroPeriodo.servicio.continua(FILTRO_CONTINUA)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    const otroFin = montarContinua(async () => ({ data: { ...CONTINUA, hasta: '2026-09-28' }, error: null }));
    await expect(otroFin.servicio.continua(FILTRO_CONTINUA)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
    const otraCiudad = montarContinua(async () => ({ data: { ...CONTINUA, ciudad_id: null }, error: null }));
    await expect(otraCiudad.servicio.continua(FILTRO_CONTINUA)).rejects.toMatchObject({ codigo: 'MET-CONTRATO' });
  });

  it('función inexistente → MET-NO-DISPONIBLE; red caída → MET-RED; nunca el texto de la base', async () => {
    const noDisponible = montarContinua(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.metricas_evaluacion_continua' } }));
    const e = await noDisponible.servicio.continua(FILTRO_CONTINUA).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErrorMetricas);
    expect(e).toMatchObject({ codigo: 'MET-NO-DISPONIBLE' });
    expect((e as Error).message).not.toContain('public.metricas_evaluacion_continua');
    const red = montarContinua(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(red.servicio.continua(FILTRO_CONTINUA)).rejects.toMatchObject({ codigo: 'MET-RED' });
  });

  it('el puerto por defecto llama a la RPC con la sesión del cliente y, sin ciudad, no envía p_ciudad_id', async () => {
    // Como la base: la respuesta repite la ciudad pedida (sin ciudad, `null`).
    const rpc = vi.fn(async (_nombre: string, a: { p_ciudad_id?: string }) => ({ data: { ...CONTINUA, ciudad_id: a.p_ciudad_id ?? null }, error: null }));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: { rpc } } }] });
    const servicio = TestBed.inject(EvaluacionService);
    await servicio.continua(FILTRO_CONTINUA);
    expect(rpc).toHaveBeenLastCalledWith('metricas_evaluacion_continua', { p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-29', p_ciudad_id: '05001' });
    await servicio.continua({ ...FILTRO_CONTINUA, ciudadId: null });
    expect(rpc).toHaveBeenLastCalledWith('metricas_evaluacion_continua', { p_origen: 'real', p_desde: '2026-09-01', p_hasta: '2026-09-29' });
  });
});
