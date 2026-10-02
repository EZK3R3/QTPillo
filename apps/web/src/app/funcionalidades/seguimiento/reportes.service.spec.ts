import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SupabaseService } from '../../compartido/clientes/supabase.service';
import { ACCIONES_VISIBLES } from './linea-tiempo';
import { ErrorLectura, ReportesService, TAMANO_LOTE_MIS_REPORTES, elegirDerivada, type FilaMisReportes } from './reportes.service';

/**
 * N-02 / E11.1 — la web ciudadana solo lee lo suyo y nunca el score: `v_mis_reportes` (10 columnas sobre
 * `mis_reportes()`), `custodia_eventos` filtrado por la lista blanca de acciones y `evidencias` con
 * `tipo in (redactada, miniatura)`. Cliente Supabase simulado que registra cada tabla y filtro pedido.
 */

/** Las 10 columnas de la vista. Si la base añade una, `cubreTodas` deja de compilar y hay que revisarla (tsc -p tsconfig.spec.json). */
const COLUMNAS_V_MIS_REPORTES = [
  'analisis_creado_en',
  'analisis_estado',
  'analisis_finalizado_en',
  'analisis_version',
  'decision_accion',
  'decision_codigo_confirmado',
  'decision_creado_en',
  'estado',
  'numero_expediente',
  'reporte_id',
] as const satisfies readonly (keyof FilaMisReportes)[];

type ColumnaFaltante = Exclude<keyof FilaMisReportes, (typeof COLUMNAS_V_MIS_REPORTES)[number]>;
const cubreTodas: [ColumnaFaltante] extends [never] ? true : false = true;

const TABLAS_PERMITIDAS = ['v_mis_reportes', 'custodia_eventos', 'evidencias'] as const;
const REPORTE = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

interface Consulta {
  tabla: string;
  select: string | null;
  filtros: { metodo: string; args: unknown[] }[];
}

/** Query builder «thenable» que registra la cadena y resuelve la respuesta programada por tabla. */
function clienteRegistrador(respuestas: Record<string, { data: unknown; error: unknown }>) {
  const consultas: Consulta[] = [];
  const from = vi.fn((tabla: string) => {
    const consulta: Consulta = { tabla, select: null, filtros: [] };
    consultas.push(consulta);
    const respuesta = respuestas[tabla] ?? { data: null, error: null };
    const builder: Record<string, unknown> = {
      select: (columnas: string) => ((consulta.select = columnas), builder),
      maybeSingle: async () => respuesta,
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(respuesta).then(ok, ko),
    };
    for (const metodo of ['eq', 'in', 'order', 'ilike', 'or', 'limit']) {
      builder[metodo] = (...args: unknown[]) => (consulta.filtros.push({ metodo, args }), builder);
    }
    return builder;
  });
  return { cliente: { from }, consultas };
}

function servicio(respuestas: Record<string, { data: unknown; error: unknown }>) {
  const falso = clienteRegistrador(respuestas);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { cliente: falso.cliente, configurado: true } }] });
  return { servicio: TestBed.inject(ReportesService), ...falso };
}

const fila: FilaMisReportes = {
  reporte_id: REPORTE,
  estado: 'en_revision',
  numero_expediente: 'QTP-2026-000123',
  analisis_estado: 'completado',
  analisis_creado_en: '2026-09-15T12:00:00Z',
  analisis_finalizado_en: '2026-09-15T12:00:20Z',
  analisis_version: 1,
  decision_accion: null,
  decision_codigo_confirmado: null,
  decision_creado_en: null,
};

describe('ReportesService — lecturas del ciudadano (N-02)', () => {
  it('la vista v_mis_reportes tiene exactamente 10 columnas de estado y ninguna de score, señales ni custodia', () => {
    expect(cubreTodas).toBe(true);
    expect(COLUMNAS_V_MIS_REPORTES).toHaveLength(10);
    for (const columna of COLUMNAS_V_MIS_REPORTES) expect(columna).not.toMatch(/score|senal|señal|payload|custodia|autor|fingerprint|ubicacion/i);
  });

  it('listar solo consulta v_mis_reportes, ordenada por analisis_creado_en y limitada al lote (más una fila)', async () => {
    const f = servicio({ v_mis_reportes: { data: [fila], error: null } });
    expect(await f.servicio.listar()).toEqual({ filas: [fila], hayMas: false });
    expect(f.consultas.map((c) => c.tabla)).toEqual(['v_mis_reportes']);
    expect(f.consultas[0]).toMatchObject({
      select: '*',
      filtros: [
        { metodo: 'order', args: ['analisis_creado_en', { ascending: false, nullsFirst: false }] },
        { metodo: 'limit', args: [TAMANO_LOTE_MIS_REPORTES + 1] },
      ],
    });
  });

  it('listar devuelve como mucho el lote pedido y avisa si hay más filas después', async () => {
    const filas = Array.from({ length: 4 }, (_, i) => ({ ...fila, reporte_id: `${REPORTE.slice(0, -1)}${i}` }));
    const f = servicio({ v_mis_reportes: { data: filas, error: null } });
    expect(await f.servicio.listar('', 3)).toEqual({ filas: filas.slice(0, 3), hayMas: true });
    expect(f.consultas[0]?.filtros.at(-1)).toEqual({ metodo: 'limit', args: [4] });
  });

  it('listar(busqueda) filtra por número en el servidor: completo → eq, últimos dígitos → ilike de sufijo, saneado', async () => {
    const f = servicio({ v_mis_reportes: { data: [fila], error: null } });
    await f.servicio.listar(' qtp-2026-000123 ');
    await f.servicio.listar("123'),*");
    await f.servicio.listar('');
    expect(f.consultas.map((c) => c.filtros[0])).toEqual([
      { metodo: 'eq', args: ['numero_expediente', 'QTP-2026-000123'] },
      { metodo: 'ilike', args: ['numero_expediente', '%123'] },
      { metodo: 'order', args: ['analisis_creado_en', { ascending: false, nullsFirst: false }] },
    ]);
    expect(f.consultas.map((c) => c.tabla)).toEqual(['v_mis_reportes', 'v_mis_reportes', 'v_mis_reportes']);
  });

  it('detalle consulta solo v_mis_reportes, custodia_eventos (lista blanca) y evidencias (redactada|miniatura)', async () => {
    const f = servicio({
      v_mis_reportes: { data: fila, error: null },
      custodia_eventos: { data: [{ secuencia: 1, accion: 'reporte_creado', ocurrido_en: '2026-09-15T12:00:00Z', payload: {} }], error: null },
      evidencias: {
        data: [
          { id: 'e-mini', tipo: 'miniatura', orden: 1, ruta_storage: 'r/e-mini.webp' },
          { id: 'e-red', tipo: 'redactada', orden: 1, ruta_storage: 'r/e-red.jpg' },
        ],
        error: null,
      },
    });
    const detalle = await f.servicio.detalle(REPORTE);
    expect(detalle?.fila).toEqual(fila);
    expect(detalle?.hitos).toHaveLength(1);
    expect(detalle?.derivada).toEqual({ evidencia_id: 'e-red', tipo: 'redactada', ruta_storage: 'r/e-red.jpg' });

    const tablas = f.consultas.map((c) => c.tabla).sort();
    expect(tablas).toEqual([...TABLAS_PERMITIDAS].sort());
    for (const tabla of tablas) expect(TABLAS_PERMITIDAS).toContain(tabla);

    const custodia = f.consultas.find((c) => c.tabla === 'custodia_eventos');
    expect(custodia?.select).toBe('secuencia, accion, ocurrido_en, payload');
    expect(custodia?.select).not.toMatch(/hash|actor|ip|user_agent/);
    expect(custodia?.filtros).toEqual(
      expect.arrayContaining([
        { metodo: 'eq', args: ['reporte_id', REPORTE] },
        { metodo: 'in', args: ['accion', [...ACCIONES_VISIBLES]] },
      ]),
    );

    const evidencias = f.consultas.find((c) => c.tabla === 'evidencias');
    expect(evidencias?.select).toBe('id, tipo, orden, ruta_storage');
    expect(evidencias?.select).not.toMatch(/sha256|hash|exif|score/);
    expect(evidencias?.filtros).toEqual(
      expect.arrayContaining([
        { metodo: 'eq', args: ['reporte_id', REPORTE] },
        { metodo: 'in', args: ['tipo', ['redactada', 'miniatura']] },
      ]),
    );
  });

  it('un id que no es uuid no toca la red; un reporte invisible por RLS devuelve null; un error de la vista se tipa', async () => {
    const f = servicio({ v_mis_reportes: { data: null, error: null } });
    expect(await f.servicio.detalle('no-es-uuid')).toBeNull();
    expect(f.consultas).toHaveLength(0);
    expect(await f.servicio.detalle(REPORTE)).toBeNull();

    TestBed.resetTestingModule();
    const conError = servicio({ v_mis_reportes: { data: null, error: { code: 'PGRST301', message: 'JWT expired' } } });
    await expect(conError.servicio.listar()).rejects.toBeInstanceOf(ErrorLectura);
    await expect(conError.servicio.detalle(REPORTE)).rejects.toMatchObject({ codigo: 'LEC-PGRST301' });
    const error = await conError.servicio.listar().catch((e: ErrorLectura) => e);
    expect((error as ErrorLectura).mensajeHumano).not.toMatch(/JWT|PGRST/);
  });

  it('si la cadena o las evidencias fallan, el detalle sigue sin ellas', async () => {
    const f = servicio({
      v_mis_reportes: { data: fila, error: null },
      custodia_eventos: { data: null, error: { code: '42501', message: 'denied' } },
      evidencias: { data: null, error: { code: '42501', message: 'denied' } },
    });
    const detalle = await f.servicio.detalle(REPORTE);
    expect(detalle).toEqual({ fila, hitos: [], derivada: null });
  });

  it('elegirDerivada prefiere la redactada, después la miniatura, y nunca el original', () => {
    const filas = [
      { id: 'o', tipo: 'original' as const, orden: 1, ruta_storage: 'o.jpg' },
      { id: 'm2', tipo: 'miniatura' as const, orden: 2, ruta_storage: 'm2.webp' },
      { id: 'm1', tipo: 'miniatura' as const, orden: 1, ruta_storage: 'm1.webp' },
    ];
    expect(elegirDerivada(filas)).toEqual({ evidencia_id: 'm1', tipo: 'miniatura', ruta_storage: 'm1.webp' });
    expect(elegirDerivada([...filas, { id: 'r', tipo: 'redactada' as const, orden: 3, ruta_storage: 'r.jpg' }])?.evidencia_id).toBe('r');
    expect(elegirDerivada([filas[0]!])).toBeNull();
    expect(elegirDerivada([])).toBeNull();
  });
});

describe('ReportesService — conteos de la portada (S3, S4)', () => {
  it('contar() pide solo el conteo exacto sin filas y devuelve null si la lectura falla', async () => {
    const ok = servicio({ v_mis_reportes: { data: null, error: null, count: 4 } as { data: unknown; error: unknown } });
    expect(await ok.servicio.contar()).toBe(4);
    expect(ok.consultas).toEqual([{ tabla: 'v_mis_reportes', select: 'reporte_id', filtros: [] }]);
    TestBed.resetTestingModule();
    const vacio = servicio({ v_mis_reportes: { data: null, error: null } });
    expect(await vacio.servicio.contar()).toBe(0);
    TestBed.resetTestingModule();
    const ko = servicio({ v_mis_reportes: { data: null, error: { code: '42501' } } });
    expect(await ko.servicio.contar()).toBeNull();
  });

  it('estados() lee solo la columna estado y devuelve null si la lectura falla', async () => {
    const ok = servicio({ v_mis_reportes: { data: [{ estado: 'recibido' }], error: null } });
    expect(await ok.servicio.estados()).toEqual([{ estado: 'recibido' }]);
    expect(ok.consultas[0]?.select).toBe('estado');
    TestBed.resetTestingModule();
    const nulo = servicio({ v_mis_reportes: { data: null, error: null } });
    expect(await nulo.servicio.estados()).toEqual([]);
    TestBed.resetTestingModule();
    const ko = servicio({ v_mis_reportes: { data: null, error: { code: 'PGRST' } } });
    expect(await ko.servicio.estados()).toBeNull();
  });
});
