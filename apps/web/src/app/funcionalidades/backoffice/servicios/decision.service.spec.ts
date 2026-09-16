import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { BORRADOR_VACIO, ErrorDecisionRegistrada, construirInsert, type ContextoDecision } from '../decision.logica';
import { PUERTO_DECISION, type PuertoDecision, type ResultadoDecision } from '../decision/puerto-decision';
import { DecisionService } from './decision.service';

/**
 * E8/E10.2 — `DecisionService`: el registro delega en `PUERTO_DECISION` con la fila exacta de `construirInsert`
 * y devuelve su resultado (firma y sello); los errores del puerto se propagan ya traducidos. Las lecturas de
 * apoyo (catálogo, búsqueda del original) siguen siendo lecturas PostgREST sin escrituras. El comportamiento
 * de cada camino está en `decision/*.adapter.spec.ts`. Cliente Supabase y puerto simulados.
 */

interface Llamada {
  readonly tabla: string;
  readonly metodo: string;
  readonly args: readonly unknown[];
}

type Resultado = { data?: unknown; error: unknown } | (() => Promise<never>);

const METODOS = ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'maybeSingle', 'single'];

function clienteFalso(resultados: Readonly<Record<string, Resultado>>) {
  const llamadas: Llamada[] = [];
  const from = vi.fn((tabla: string) => {
    const constructor: Record<string, unknown> = {};
    for (const metodo of METODOS) {
      constructor[metodo] = (...args: unknown[]) => {
        llamadas.push({ tabla, metodo, args });
        return constructor;
      };
    }
    constructor['then'] = (ok: (v: unknown) => unknown, mal: (e: unknown) => unknown) => {
      const r = resultados[tabla] ?? { data: null, error: null };
      return (typeof r === 'function' ? r() : Promise.resolve(r)).then(ok, mal);
    };
    return constructor;
  });
  return { cliente: { from, rpc: vi.fn() }, llamadas, from };
}

const RESULTADO_API: ResultadoDecision = { via: 'api', firma: 'firmada', sello: 'pendiente', registrada: null };

function montar(resultados: Readonly<Record<string, Resultado>> = {}, puerto: Partial<PuertoDecision> = {}) {
  const falso = clienteFalso(resultados);
  const puertoFalso: PuertoDecision = { via: 'api', registrar: vi.fn(async () => RESULTADO_API), ...puerto };
  TestBed.configureTestingModule({
    providers: [
      { provide: SupabaseService, useValue: { configurado: true, cliente: falso.cliente } },
      { provide: PUERTO_DECISION, useValue: puertoFalso },
    ],
  });
  return { servicio: TestBed.inject(DecisionService), puerto: puertoFalso, ...falso };
}

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCORE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORIGINAL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const EN_REVISION: ContextoDecision = { reporteId: REPORTE, estado: 'en_revision', scoreVigenteId: SCORE, esPropio: false };
const fila = () => construirInsert({ ...BORRADOR_VACIO, accion: 'rechazar', categoria: 'no_es_infraccion', motivo: 'Vehículo detenido sobre el andén (sintético).' }, EN_REVISION);

describe('DecisionService.registrar', () => {
  it('delega en PUERTO_DECISION con la fila intacta, sin tocar PostgREST, y devuelve su resultado', async () => {
    const { servicio, puerto, llamadas } = montar();
    const f = fila();
    const resultado = await servicio.registrar(f);
    expect(resultado).toEqual(RESULTADO_API);
    expect(puerto.registrar).toHaveBeenCalledTimes(1);
    expect(puerto.registrar).toHaveBeenCalledWith(f);
    expect(llamadas).toHaveLength(0);
    expect(servicio.via).toBe('api');
  });

  it('propaga el error traducido del puerto sin envolverlo', async () => {
    const error = new ErrorDecisionRegistrada('DEC-SOLO-API', 'Este entorno registra decisiones solo por la API de custodia.');
    const { servicio } = montar({}, { via: 'insert', registrar: vi.fn(async () => Promise.reject(error)) });
    await expect(servicio.registrar(fila())).rejects.toBe(error);
    expect(servicio.via).toBe('insert');
  });
});

describe('DecisionService: lecturas de apoyo', () => {
  it('catálogo: solo infracciones vigentes con sus literales agrupados por código', async () => {
    const { servicio, llamadas } = montar({
      infracciones: {
        data: [
          { codigo: 'C.02', descripcion: 'Estacionar en sitio prohibido', verificado: true },
          { codigo: 'C.14', descripcion: 'Pico y placa', verificado: false },
        ],
        error: null,
      },
      infraccion_literales: {
        data: [
          { codigo_infraccion: 'C.02', literal: 'a', descripcion: 'Sobre andenes', verificado: true },
          { codigo_infraccion: 'C.02', literal: 'b', descripcion: 'En zona verde', verificado: false },
        ],
        error: null,
      },
    });
    expect(await servicio.catalogo()).toEqual([
      {
        codigo: 'C.02',
        descripcion: 'Estacionar en sitio prohibido',
        verificado: true,
        literales: [
          { literal: 'a', descripcion: 'Sobre andenes', verificado: true },
          { literal: 'b', descripcion: 'En zona verde', verificado: false },
        ],
      },
      { codigo: 'C.14', descripcion: 'Pico y placa', verificado: false, literales: [] },
    ]);
    expect(llamadas).toContainEqual({ tabla: 'infracciones', metodo: 'eq', args: ['vigente', true] });
    expect(llamadas.every((l) => !['insert', 'update', 'upsert', 'delete'].includes(l.metodo))).toBe(true);
  });

  it('catálogo: propaga el error de cualquiera de las dos lecturas', async () => {
    const error = { code: '42501', message: 'permission denied' };
    await expect(montar({ infracciones: { data: null, error } }).servicio.catalogo()).rejects.toBe(error);
    TestBed.resetTestingModule();
    await expect(montar({ infracciones: { data: [], error: null }, infraccion_literales: { data: null, error } }).servicio.catalogo()).rejects.toBe(error);
  });

  it('buscar el original de un duplicado: número normalizado, excluye el propio reporte y no consulta con texto vacío', async () => {
    const { servicio, llamadas } = montar({
      reportes: { data: { id: ORIGINAL, numero_expediente: 'QTP-2026-000123', estado: 'aprobado' }, error: null },
    });
    expect(await servicio.buscarPorExpediente('  qtp-2026-000123 ', REPORTE)).toEqual({ id: ORIGINAL, expediente: 'QTP-2026-000123', estado: 'aprobado' });
    expect(llamadas).toContainEqual({ tabla: 'reportes', metodo: 'eq', args: ['numero_expediente', 'QTP-2026-000123'] });
    expect(llamadas).toContainEqual({ tabla: 'reportes', metodo: 'neq', args: ['id', REPORTE] });
    expect(llamadas.map((l) => l.metodo)).not.toContain('update');

    const vacio = llamadas.length;
    expect(await servicio.buscarPorExpediente('   ', REPORTE)).toBeNull();
    expect(llamadas).toHaveLength(vacio);
  });

  it('buscar el original: sin fila devuelve null y un error de la base se propaga', async () => {
    expect(await montar({ reportes: { data: null, error: null } }).servicio.buscarPorExpediente('QTP-2026-000999', REPORTE)).toBeNull();
    TestBed.resetTestingModule();
    const error = { code: 'PGRST116', message: 'multiple rows' };
    await expect(montar({ reportes: { data: null, error } }).servicio.buscarPorExpediente('QTP-2026-000999', REPORTE)).rejects.toBe(error);
  });
});
