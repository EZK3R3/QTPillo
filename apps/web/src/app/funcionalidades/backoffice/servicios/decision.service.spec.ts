import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { BORRADOR_VACIO, construirInsert, type BorradorDecision, type ContextoDecision } from '../decision.logica';
import { DecisionService, ErrorDecisionRegistrada } from './decision.service';

/**
 * E8 — la decisión humana es un INSERT en `decisiones` con el JWT del validador: la fila es la de
 * `construirInsert` sin `validador_id` ni `creado_en`, nunca se toca `reportes` (el trigger
 * `decisiones_aplicar` mueve el estado) y los errores de la base llegan traducidos a `DEC-*`.
 * Cliente Supabase simulado; mensajes de error copiados de los triggers y restricciones reales.
 */

interface Llamada {
  readonly tabla: string;
  readonly metodo: string;
  readonly args: readonly unknown[];
}

type Resultado = { data?: unknown; error: unknown } | (() => Promise<never>);

const METODOS = ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'neq', 'is', 'in', 'order', 'limit', 'maybeSingle', 'single'];

/** Constructor encadenable de PostgREST: registra cada llamada y al esperarlo resuelve el resultado de su tabla. */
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
  const rpc = vi.fn();
  return { cliente: { from, rpc }, llamadas, from, rpc };
}

function montar(resultados: Readonly<Record<string, Resultado>>) {
  const falso = clienteFalso(resultados);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado: true, cliente: falso.cliente } }] });
  return { servicio: TestBed.inject(DecisionService), ...falso };
}

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SCORE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORIGINAL = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CLASIFICACION = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MOTIVO = '  Vehículo detenido sobre el andén peatonal (sintético).  ';

const EN_REVISION: ContextoDecision = { reporteId: REPORTE, estado: 'en_revision', scoreVigenteId: SCORE, esPropio: false };
const SIN_SCORE: ContextoDecision = { reporteId: REPORTE, estado: 'error_analisis', scoreVigenteId: null, esPropio: false };

const CASOS: readonly { readonly nombre: string; readonly borrador: BorradorDecision; readonly contexto: ContextoDecision; readonly fila: Record<string, unknown> }[] = [
  {
    nombre: 'aprobar',
    borrador: { ...BORRADOR_VACIO, accion: 'aprobar', codigo: 'C.02', literal: 'a', literalRequerido: true, confirmaCodigo: true, motivo: MOTIVO, clasificacionIaId: CLASIFICACION },
    contexto: EN_REVISION,
    fila: {
      reporte_id: REPORTE,
      accion: 'aprobar',
      motivo: MOTIVO.trim(),
      score_id: SCORE,
      clasificacion_ia_id: CLASIFICACION,
      codigo_confirmado: 'C.02',
      literal_confirmado: 'a',
    },
  },
  {
    nombre: 'rechazar',
    borrador: { ...BORRADOR_VACIO, accion: 'rechazar', categoria: 'no_es_infraccion', motivo: MOTIVO },
    contexto: EN_REVISION,
    fila: { reporte_id: REPORTE, accion: 'rechazar', motivo: MOTIVO.trim(), score_id: SCORE, categoria_motivo: 'no_es_infraccion' },
  },
  {
    nombre: 'devolver',
    borrador: { ...BORRADOR_VACIO, accion: 'devolver', categoria: 'datos_incompletos', motivo: MOTIVO },
    contexto: SIN_SCORE,
    fila: { reporte_id: REPORTE, accion: 'devolver', motivo: MOTIVO.trim(), score_id: null, categoria_motivo: 'datos_incompletos' },
  },
  {
    nombre: 'marcar_duplicado',
    borrador: { ...BORRADOR_VACIO, accion: 'marcar_duplicado', duplicadoDe: ORIGINAL, motivo: MOTIVO },
    contexto: EN_REVISION,
    fila: { reporte_id: REPORTE, accion: 'marcar_duplicado', motivo: MOTIVO.trim(), score_id: SCORE, reporte_duplicado_de: ORIGINAL, categoria_motivo: 'duplicado' },
  },
];

describe('DecisionService.registrar', () => {
  for (const caso of CASOS) {
    it(`${caso.nombre}: un único INSERT en decisiones con la fila exacta de construirInsert y sin tocar reportes`, async () => {
      const { servicio, llamadas, from } = montar({ decisiones: { data: null, error: null } });
      const fila = construirInsert(caso.borrador, caso.contexto);
      expect(fila).toEqual(caso.fila);

      await servicio.registrar(fila);

      expect(from.mock.calls.map(([tabla]) => tabla)).toEqual(['decisiones']);
      expect(llamadas).toHaveLength(1);
      const [insercion] = llamadas;
      expect(insercion?.metodo).toBe('insert');
      expect(insercion?.args).toEqual([caso.fila]);
      const enviada = insercion?.args[0] as Record<string, unknown>;
      expect(Object.keys(enviada)).not.toContain('validador_id');
      expect(Object.keys(enviada)).not.toContain('creado_en');
      expect(Object.keys(enviada)).not.toContain('via');
      if (caso.nombre === 'devolver') expect(enviada['score_id']).toBeNull();
      else expect(enviada['score_id']).toBe(SCORE);
      expect(llamadas.some((l) => l.tabla === 'reportes' || ['update', 'upsert', 'delete'].includes(l.metodo))).toBe(false);
    });
  }

  const ERRORES: readonly { readonly causa: string; readonly error: unknown; readonly codigo: string }[] = [
    { causa: 'autor = validador', error: { code: 'P0001', message: 'decision_autoevaluacion: nadie decide sobre su propio reporte' }, codigo: 'DEC-AUTOR' },
    { causa: 'transición no permitida', error: { code: 'P0001', message: 'transicion_no_permitida: aprobado -> rechazado' }, codigo: 'DEC-ESTADO' },
    { causa: 'estado inválido para la acción', error: { code: 'P0001', message: 'decision_estado_invalido: aprobar exige el reporte en_revision, no recibido' }, codigo: 'DEC-ESTADO' },
    {
      causa: 'FK del literal',
      error: {
        code: '23503',
        message: 'insert or update on table "decisiones" violates foreign key constraint "decisiones_literal_fk"',
        details: 'Key (codigo_confirmado, literal_confirmado)=(C.02, z) is not present in table "infraccion_literales".',
      },
      codigo: 'DEC-LITERAL',
    },
    { causa: 'rol sin validación (trigger)', error: { code: 'P0001', message: 'decision_no_autorizada: 0000 no tiene rol de validacion' }, codigo: 'DEC-ROL' },
    { causa: 'rol sin validación (RLS)', error: { code: '42501', message: 'new row violates row-level security policy for table "decisiones"' }, codigo: 'DEC-ROL' },
    { causa: 'score no vigente', error: { code: 'P0001', message: 'decision_score_no_vigente: el score debe ser el oficial del reporte' }, codigo: 'DEC-SCORE' },
    { causa: 'CHECK de la tabla', error: { code: '23514', message: 'new row for relation "decisiones" violates check constraint "decisiones_motivo_largo"' }, codigo: 'DEC-DATOS' },
  ];

  for (const caso of ERRORES) {
    it(`traduce el error de la base (${caso.causa}) a ${caso.codigo} sin exponer el texto crudo`, async () => {
      const { servicio } = montar({ decisiones: { data: null, error: caso.error } });
      const fila = construirInsert(CASOS[1]?.borrador ?? BORRADOR_VACIO, EN_REVISION);
      const fallo = await servicio.registrar(fila).then(
        () => null,
        (e: unknown) => e,
      );
      expect(fallo).toBeInstanceOf(ErrorDecisionRegistrada);
      const error = fallo as ErrorDecisionRegistrada;
      expect(error.codigo).toBe(caso.codigo);
      expect(error.message).not.toMatch(/decision_|violates|policy|constraint|P0001|235\d\d|42501/);
    });
  }

  it('un fallo de red lanzado por el cliente también se traduce (DEC-RED)', async () => {
    const { servicio } = montar({ decisiones: () => Promise.reject(new TypeError('Failed to fetch')) });
    await expect(servicio.registrar(construirInsert(CASOS[1]?.borrador ?? BORRADOR_VACIO, EN_REVISION))).rejects.toMatchObject({
      name: 'ErrorDecisionRegistrada',
      codigo: 'DEC-RED',
    });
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
