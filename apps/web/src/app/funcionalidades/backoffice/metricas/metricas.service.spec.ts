import { TestBed } from '@angular/core/testing';
import corridaValida from '@contratos/examples/evaluacion_corrida.v1.valido.json';
import metasValidas from '@contratos/examples/metas_reto.v1.valido.json';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { formatearCelda } from '../../../compartido/graficas/tabla-datos.component';
import { VISTAS_EN_VIVO } from './metricas.logica';
import { CORRIDAS_LISTADAS, ErrorMetricas, MetricasService } from './metricas.service';

/**
 * E1, E2 — el servicio lee SOLO por `evaluaciones_ultima`/`evaluaciones_serie` con origen y partición
 * explícitos, toma `metas_reto` vigente validándola en el navegador, y escribe únicamente por las RPC
 * `registrar_evaluacion_corrida` (una llamada; «ya existía» por id igual) y `retirar_evaluacion_corrida`.
 * Cliente Supabase falso: registra cada petición; sin red.
 */

interface Peticion {
  readonly tipo: 'rpc' | 'from';
  readonly nombre: string;
  readonly args?: unknown;
  readonly filtros: [string, ...unknown[]][];
  select?: string;
  /** `count` pedido en las opciones de `select` (`exact` para el conteo de una vista). */
  conteo?: string;
  orden?: unknown;
  limite?: number;
  unica?: boolean;
}

type Respuesta = { data: unknown; error: unknown; count?: number | null } | Error;
type Responder = (peticion: Peticion) => Respuesta;

function clienteFalso(responder: Responder) {
  const peticiones: Peticion[] = [];
  const resolver = (p: Peticion) => {
    const r = responder(p);
    return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
  };
  const constructor = (p: Peticion) => {
    const c = {
      select: (columnas: string, opciones?: { count?: string }) => {
        p.select = columnas;
        if (opciones?.count) p.conteo = opciones.count;
        return c;
      },
      eq: (columna: string, valor: unknown) => {
        p.filtros.push([columna, 'eq', valor]);
        return c;
      },
      is: (columna: string, valor: unknown) => {
        p.filtros.push([columna, 'is', valor]);
        return c;
      },
      order: (columna: string, opciones: unknown) => {
        p.orden = [columna, opciones];
        return c;
      },
      limit: (n: number) => {
        p.limite = n;
        return c;
      },
      maybeSingle: () => {
        p.unica = true;
        return resolver(p);
      },
      then: (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) => resolver(p).then(onFulfilled, onRejected),
    };
    return c;
  };
  const cliente = {
    rpc: (nombre: string, args: unknown) => {
      const p: Peticion = { tipo: 'rpc', nombre, args, filtros: [] };
      peticiones.push(p);
      return resolver(p);
    },
    from: (nombre: string) => {
      const p: Peticion = { tipo: 'from', nombre, filtros: [] };
      peticiones.push(p);
      return constructor(p);
    },
  };
  return { cliente, peticiones };
}

function montar(responder: Responder) {
  const { cliente, peticiones } = clienteFalso(responder);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente } }] });
  return { servicio: TestBed.inject(MetricasService), peticiones };
}

const ok = (data: unknown): Respuesta => ({ data, error: null });
const CORRIDA = corridaValida.value as EvaluacionCorridaV1;
const ID = 'c0000000-0000-4000-8000-000000000001';

const filaRpc = {
  corrida_id: ID,
  ejecutada_en: '2026-09-15T14:00:00Z',
  origen_dato: 'simulado',
  particion: 'test',
  mvp: true,
  estado_corrida: 'completo',
  perfil_ejecucion_id: CORRIDA.perfil_ejecucion_id,
  perfil_clave: null,
  prompt_version: null,
  dataset_version: 'ds-2026-09-v1',
  dataset_hash: CORRIDA.dataset.hash,
  familia: 'ocr',
  metrica: 'exactitud',
  dimension_tipo: 'total',
  dimension_valor: 'total',
  valor: '0.8',
  n: 30,
};

describe('MetricasService — lecturas', () => {
  it('ultima llama a evaluaciones_ultima con origen y partición explícitos y normaliza las filas', async () => {
    const { servicio, peticiones } = montar(() => ok([filaRpc]));
    const filas = await servicio.ultima({ origen: 'simulado', particion: 'test' });
    expect(peticiones).toEqual([{ tipo: 'rpc', nombre: 'evaluaciones_ultima', args: { p_origen: 'simulado', p_particion: 'test' }, filtros: [] }]);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ valor: 0.8, n: 30, perfil_clave: null, origen_dato: 'simulado' });
  });

  it('serie pasa familia y métrica solo cuando se piden', async () => {
    const { servicio, peticiones } = montar(() => ok([]));
    await servicio.serie({ origen: 'real', particion: 'valid' });
    await servicio.serie({ origen: 'real', particion: 'valid', familia: 'fraude', metrica: 'f1' });
    expect(peticiones.map((p) => p.args)).toEqual([
      { p_origen: 'real', p_particion: 'valid' },
      { p_origen: 'real', p_particion: 'valid', p_familia: 'fraude', p_metrica: 'f1' },
    ]);
  });

  it('un error de la RPC se traduce a ErrorMetricas y una excepción de red a MET-RED', async () => {
    const conError = montar(() => ({ data: null, error: { code: '22023', message: 'origen_requerido: las lecturas exigen el origen' } }));
    await expect(conError.servicio.ultima({ origen: 'real', particion: 'test' })).rejects.toMatchObject({ name: 'ErrorMetricas', codigo: 'MET-FILTRO' });
    const sinRed = montar(() => new TypeError('Failed to fetch'));
    await expect(sinRed.servicio.serie({ origen: 'real', particion: 'test' })).rejects.toBeInstanceOf(ErrorMetricas);
    await expect(sinRed.servicio.serie({ origen: 'real', particion: 'test' })).rejects.toMatchObject({ codigo: 'MET-RED' });
  });

  it('metas lee la configuración metas_reto vigente (vigente_hasta is null) y la valida', async () => {
    const { servicio, peticiones } = montar(() => ok({ valor: metasValidas.value, version: 3 }));
    const cargadas = await servicio.metas();
    expect(peticiones[0]).toMatchObject({
      tipo: 'from',
      nombre: 'configuraciones',
      select: 'valor, version',
      filtros: [
        ['clave', 'eq', 'metas_reto'],
        ['vigente_hasta', 'is', null],
      ],
      unica: true,
    });
    expect(cargadas).toMatchObject({ valida: true, version: 3, ausente: false, errores: [] });
    expect(cargadas.metas?.metas).toHaveLength(2);
  });

  it('metas: sin fila vigente → ausente; inválida → errores del esquema; repetida → meta repetida; todas sin metas', async () => {
    const ausente = await montar(() => ok(null)).servicio.metas();
    expect(ausente).toMatchObject({ metas: null, valida: false, ausente: true });
    expect(ausente.errores[0].mensaje).toMatch(/vigente/);

    const invalida = await montar(() => ok({ valor: { version: 1, metas: [] }, version: 2 })).servicio.metas();
    expect(invalida).toMatchObject({ metas: null, valida: false, version: 2, ausente: false });
    expect(invalida.errores.map((e) => e.ruta)).toContain('/metas');

    const [meta] = (metasValidas.value as { metas: unknown[] }).metas;
    const repetida = await montar(() => ok({ valor: { version: 1, metas: [meta, meta] }, version: 4 })).servicio.metas();
    expect(repetida).toMatchObject({ metas: null, valida: false });
    expect(repetida.errores[0].mensaje).toMatch(/meta repetida: integridad\/tasa_integridad\/total\/total/);

    await expect(montar(() => ({ data: null, error: { code: '42501', message: 'permission denied' } })).servicio.metas()).rejects.toMatchObject({ codigo: 'MET-ROL' });
  });

  it('enVivo consulta las siete vistas y una que falle no oculta a las demás', async () => {
    // Formato real de la base: pct_integros y pct_real ya vienen en 0..100 (round(100.0 * …, 2)).
    const { servicio, peticiones } = montar((p) => {
      if (p.nombre === 'v_metricas_ocr') return { data: null, error: { code: '42501', message: 'permission denied for view v_metricas_ocr' } };
      if (p.nombre === 'v_integridad_cadena') return { data: [{ pct_integros: 100 }], error: null, count: 45 };
      if (p.nombre === 'v_cobertura_metricas') return ok([{ corridas_totales: 3, corridas_reales: 1, corridas_simuladas: 2, pct_real: 33.33, contextos_simulados: 1 }]);
      return ok([]);
    });
    const vistas = await servicio.enVivo();
    expect(peticiones.map((p) => p.nombre)).toEqual(VISTAS_EN_VIVO.map((v) => v.vista));
    expect(peticiones.filter((p) => p.nombre !== 'v_integridad_cadena').every((p) => p.select === '*' && p.limite === undefined && p.conteo === undefined)).toBe(true);
    expect(vistas.find((v) => v.vista === 'v_metricas_ocr')).toMatchObject({ filas: [], error: 'MET-ROL' });
    expect(vistas.find((v) => v.vista === 'v_metricas_fraude')?.filas).toEqual([]);

    // v_integridad_cadena: una fila por reporte con la ventana global pct_integros → una sola fila (limit=1) y el conteo exacto.
    expect(peticiones.find((p) => p.nombre === 'v_integridad_cadena')).toMatchObject({ select: 'pct_integros', limite: 1, conteo: 'exact' });
    const integridad = vistas.find((v) => v.vista === 'v_integridad_cadena');
    expect(integridad).toMatchObject({ error: null, filas: [{ pct_integros: 100, expedientes: 45 }] });
    const celdas = (v: typeof integridad) => v?.columnas.map((c) => formatearCelda(v.filas[0]?.[c.clave], c.formato));
    expect(celdas(integridad)).toEqual(['45', '100,0 %']);
    expect(celdas(vistas.find((v) => v.vista === 'v_cobertura_metricas'))).toEqual(['1', '2', '3', '1', '33,3 %']);
  });

  it('enVivo sin conteo informado deja el número de expedientes vacío y nunca inventa filas', async () => {
    const { servicio } = montar((p) => (p.nombre === 'v_integridad_cadena' ? ok([{ pct_integros: 100 }]) : ok(null)));
    const vistas = await servicio.enVivo();
    expect(vistas.find((v) => v.vista === 'v_integridad_cadena')?.filas).toEqual([{ pct_integros: 100, expedientes: null }]);
    expect(vistas.find((v) => v.vista === 'v_cobertura_metricas')?.filas).toEqual([]);
  });

  it('corridas lista las más recientes sin payload', async () => {
    const { servicio, peticiones } = montar(() => ok([{ id: ID, ejecutada_en: '2026-09-15T14:00:00Z' }]));
    const corridas = await servicio.corridas();
    expect(corridas).toHaveLength(1);
    expect(peticiones[0]).toMatchObject({ nombre: 'evaluaciones_corridas', orden: ['ejecutada_en', { ascending: false }], limite: CORRIDAS_LISTADAS });
    expect(peticiones[0].select).not.toMatch(/payload/);
    await expect(montar(() => ({ data: null, error: { message: 'x' } })).servicio.corridas()).rejects.toMatchObject({ codigo: 'MET-DESC' });
    expect(await montar(() => ok(null)).servicio.corridas()).toEqual([]);
  });
});

describe('MetricasService — escrituras', () => {
  it('registrarCorrida hace UNA llamada a la RPC y decide «ya existía» comparando con las candidatas previas', async () => {
    const nueva = montar((p) => (p.tipo === 'rpc' ? ok(ID) : ok([])));
    expect(await nueva.servicio.registrarCorrida(CORRIDA)).toEqual({ id: ID, yaExistia: false });
    const rpcs = nueva.peticiones.filter((p) => p.tipo === 'rpc');
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0]).toMatchObject({ nombre: 'registrar_evaluacion_corrida', args: { p_corrida: CORRIDA } });
    expect(nueva.peticiones[0]).toMatchObject({
      tipo: 'from',
      nombre: 'evaluaciones_corridas',
      select: 'id',
      filtros: [
        ['ejecutada_en', 'eq', CORRIDA.ejecutada_en],
        ['origen_dato', 'eq', 'simulado'],
        ['particion', 'eq', 'test'],
        ['dataset_version', 'eq', 'ds-2026-09-v1'],
      ],
    });

    const repetida = montar((p) => (p.tipo === 'rpc' ? ok(ID) : ok([{ id: ID }, { id: 'otra' }])));
    expect(await repetida.servicio.registrarCorrida(CORRIDA)).toEqual({ id: ID, yaExistia: true });
    expect(repetida.peticiones.filter((p) => p.tipo === 'rpc')).toHaveLength(1);
  });

  it('registrarCorrida traduce los errores de la base y no da por registrada una respuesta sin id', async () => {
    const incoherente = montar((p) => (p.tipo === 'rpc' ? { data: null, error: { code: '22023', message: 'evaluacion_incoherente: fraude.recaptura.f1 no sale de vp/fp/fn' } } : ok([])));
    await expect(incoherente.servicio.registrarCorrida(CORRIDA)).rejects.toMatchObject({ codigo: 'MET-INCOHERENTE' });
    const sinRol = montar((p) => (p.tipo === 'rpc' ? { data: null, error: { code: '42501', message: 'evaluacion_no_autorizada' } } : ok([])));
    await expect(sinRol.servicio.registrarCorrida(CORRIDA)).rejects.toMatchObject({ codigo: 'MET-ROL' });
    const sinId = montar((p) => (p.tipo === 'rpc' ? ok(null) : ok([])));
    await expect(sinId.servicio.registrarCorrida(CORRIDA)).rejects.toMatchObject({ codigo: 'MET-DESC' });
    const candidatasFallan = montar((p) => (p.tipo === 'rpc' ? ok(ID) : { data: null, error: { code: '42501', message: 'permission denied' } }));
    await expect(candidatasFallan.servicio.registrarCorrida(CORRIDA)).rejects.toMatchObject({ codigo: 'MET-ROL' });
    expect(candidatasFallan.peticiones.filter((p) => p.tipo === 'rpc')).toHaveLength(0);
  });

  it('retirarCorrida llama a retirar_evaluacion_corrida con el motivo y traduce sus errores', async () => {
    const { servicio, peticiones } = montar(() => ok(null));
    await servicio.retirarCorrida(ID, 'Dataset equivocado.');
    expect(peticiones).toEqual([{ tipo: 'rpc', nombre: 'retirar_evaluacion_corrida', args: { p_corrida_id: ID, p_motivo: 'Dataset equivocado.' }, filtros: [] }]);
    await expect(montar(() => ({ data: null, error: { code: '22023', message: 'evaluacion_ya_retirada' } })).servicio.retirarCorrida(ID, 'x')).rejects.toMatchObject({ codigo: 'MET-RETIRADA' });
    await expect(montar(() => ({ data: null, error: { code: 'P0002', message: 'evaluacion_inexistente' } })).servicio.retirarCorrida(ID, 'x')).rejects.toMatchObject({ codigo: 'MET-INEXISTENTE' });
  });

  it('el servicio no escribe en las tablas directamente: solo lee candidatas y llama a las RPC', async () => {
    const { servicio, peticiones } = montar((p) => (p.tipo === 'rpc' ? ok(ID) : ok([])));
    await servicio.registrarCorrida(CORRIDA);
    await servicio.retirarCorrida(ID, 'motivo');
    const escriturasDirectas = peticiones.filter((p) => p.tipo === 'from' && p.select !== 'id');
    expect(escriturasDirectas).toEqual([]);
  });
});
