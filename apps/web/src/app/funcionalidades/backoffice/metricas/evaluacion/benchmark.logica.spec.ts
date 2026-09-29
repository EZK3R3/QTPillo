import ejemplo from '@contratos/examples/evaluacion_corrida.v1.valido.json';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';

import {
  CORRIDAS_BENCHMARK,
  FAMILIAS_BENCHMARK,
  SELECCION_BENCHMARK,
  exactitudCodigo,
  exactitudOcr,
  f1DesdeConteos,
  bloqueAusente,
  familiaConDatos,
  latenciaTotal,
  metricasConfusion,
  metricasFraude,
  procedenciaDeFila,
  punteroResultados,
  tasaDesviacion,
  tasaIntegridad,
  tasaReal,
  textoProcedencia,
  ultimasPorFamilia,
  type CorridaBenchmark,
  type ProcedenciaCorrida,
} from './benchmark.logica';

const corrida = ejemplo.value as unknown as EvaluacionCorridaV1;
const r = corrida.resultados;

const FILA = {
  id: 'c1',
  ejecutada_en: '2026-09-15T14:00:00Z',
  creado_en: '2026-09-15T14:05:00Z',
  origen_dato: 'real',
  particion: 'test',
  dataset_version: 'ds-2026-09-v1',
  dataset_hash: 'abc',
  perfil_ejecucion_id: 'p1',
  herramienta: 'pixelguard-benchmark',
  herramienta_version: '0.1.0',
  mvp: true,
  estado: 'completo',
};

function procedencia(parcial: Partial<ProcedenciaCorrida> = {}): ProcedenciaCorrida {
  return { ...procedenciaDeFila(FILA)!, ...parcial };
}

describe('benchmark.logica — lectura de las corridas', () => {
  it('pide la procedencia y cada familia por ruta JSON, sin el payload completo', () => {
    expect(CORRIDAS_BENCHMARK).toBe(50);
    expect(FAMILIAS_BENCHMARK).toHaveLength(7);
    expect(SELECCION_BENCHMARK).toContain('fraude:payload->resultados->fraude');
    expect(SELECCION_BENCHMARK).toContain('cobertura:payload->resultados->cobertura');
    expect(SELECCION_BENCHMARK).not.toMatch(/(^|,)payload(,|$)/);
    expect(punteroResultados('ocr')).toBe('/properties/resultados/properties/ocr');
  });

  it('procedenciaDeFila normaliza la fila y descarta la que no tiene id, fecha u origen conocido', () => {
    expect(procedenciaDeFila(FILA)).toEqual({
      corridaId: 'c1',
      ejecutadaEn: '2026-09-15T14:00:00Z',
      creadoEn: '2026-09-15T14:05:00Z',
      origen: 'real',
      particion: 'test',
      datasetVersion: 'ds-2026-09-v1',
      datasetHash: 'abc',
      perfilEjecucionId: 'p1',
      herramienta: 'pixelguard-benchmark',
      herramientaVersion: '0.1.0',
      mvp: true,
      estado: 'completo',
    });
    expect(procedenciaDeFila({ id: 'c', ejecutada_en: 'x', origen_dato: 'simulado', mvp: 'si' })).toMatchObject({ origen: 'simulado', mvp: false, particion: '' });
    expect(procedenciaDeFila(null)).toBeNull();
    expect(procedenciaDeFila('texto')).toBeNull();
    expect(procedenciaDeFila({ ...FILA, id: '' })).toBeNull();
    expect(procedenciaDeFila({ ...FILA, ejecutada_en: 5 })).toBeNull();
    expect(procedenciaDeFila({ ...FILA, origen_dato: 'mixto' })).toBeNull();
  });

  it('bloqueAusente: solo null, undefined o un arreglo vacío; un tipo inesperado no está ausente (se valida)', () => {
    expect([null, undefined, []].map(bloqueAusente)).toEqual([true, true, true]);
    expect(['x', 0, true, {}, [1]].map(bloqueAusente)).toEqual([false, false, false, false, false]);
  });

  it('familiaConDatos: arreglo no vacío u objeto no nulo', () => {
    expect(familiaConDatos([])).toBe(false);
    expect(familiaConDatos([1])).toBe(true);
    expect(familiaConDatos(null)).toBe(false);
    expect(familiaConDatos(undefined)).toBe(false);
    expect(familiaConDatos({})).toBe(true);
    expect(familiaConDatos('x')).toBe(false);
  });

  it('ultimasPorFamilia toma, por familia, la corrida más reciente que la trae con datos', () => {
    const antigua: CorridaBenchmark = {
      procedencia: procedencia({ corridaId: 'antigua', ejecutadaEn: '2026-09-10T00:00:00Z' }),
      bloques: { fraude: r.fraude, ocr: r.ocr!, cobertura: r.cobertura! },
    };
    const reciente: CorridaBenchmark = {
      procedencia: procedencia({ corridaId: 'reciente', ejecutadaEn: '2026-09-20T00:00:00Z' }),
      bloques: { latencias: r.latencias, cobertura: { corridas_reales: 2, corridas_simuladas: 0, tasa_real: 1 } },
    };
    // Misma fecha: manda la creada después.
    const gemela: CorridaBenchmark = {
      procedencia: procedencia({ corridaId: 'gemela', ejecutadaEn: '2026-09-20T00:00:00Z', creadoEn: '2026-09-20T01:00:00Z' }),
      bloques: { integridad: r.integridad! },
    };
    const gemelaPrevia: CorridaBenchmark = {
      procedencia: procedencia({ corridaId: 'gemela-previa', ejecutadaEn: '2026-09-20T00:00:00Z', creadoEn: '2026-09-20T00:30:00Z' }),
      bloques: { integridad: { reportes: 1, integros: 0, rupturas: 1, tasa_integridad: 0 } },
    };
    const b = ultimasPorFamilia([antigua, gemelaPrevia, reciente, gemela]);
    expect(b.fraude?.procedencia.corridaId).toBe('antigua');
    expect(b.ocr?.bloque.aciertos).toBe(24);
    expect(b.cobertura?.procedencia.corridaId).toBe('reciente');
    expect(b.latencias?.procedencia.corridaId).toBe('reciente');
    expect(b.integridad?.procedencia.corridaId).toBe('gemela');
    expect(b.clasificacion).toBeNull();
    expect(b.guardrails).toBeNull();
    expect(Object.values(ultimasPorFamilia([])).every((v) => v === null)).toBe(true);
  });
});

describe('benchmark.logica — métricas desde los conteos', () => {
  it('F1 = 2vp/(2vp+fp+fn) y null sin denominador', () => {
    expect(f1DesdeConteos(3, 1, 2)).toBeCloseTo(6 / 9, 10);
    expect(f1DesdeConteos(0, 0, 0)).toBeNull();
    expect(f1DesdeConteos(0, 0, 5)).toBe(0);
  });

  it('metricasConfusion: precisión «3 de 4» y recall «3 de 5» con su IC de Wilson y chip de n pequeño', () => {
    const m = metricasConfusion(3, 1, 2, 94);
    expect(m.precision.texto).toBe('3 de 4');
    expect(m.precision.valor).toBe(0.75);
    expect(m.precision.ic95?.bajo).toBeCloseTo(0.3006, 3);
    expect(m.precision.ic95?.alto).toBeCloseTo(0.9544, 3);
    expect(m.precision.nPequeno).toBe(true);
    expect(m.recall.texto).toBe('3 de 5');
    expect(m.vn).toBe(94);
  });

  it('metricasFraude recalcula desde vp/fp/fn: ia_generada sin positivos tiene precisión no calculable y F1 0', () => {
    const m = metricasFraude(r.fraude);
    expect(m.map((x) => x.categoria)).toEqual(['autentica', 'recaptura', 'editada', 'ia_generada', 'duplicada']);
    const recaptura = m.find((x) => x.categoria === 'recaptura')!;
    expect(recaptura.precision.texto).toBe('8 de 10');
    expect(recaptura.recall.texto).toBe('8 de 9');
    expect(recaptura.f1).toBeCloseTo(0.842105, 5);
    const ia = m.find((x) => x.categoria === 'ia_generada')!;
    expect(ia.precision.valor).toBeNull();
    expect(ia.precision.texto).toBe('No calculable (n = 0)');
    expect(ia.f1).toBe(0);
  });

  it('exactitud del código (Σ aciertos de Σ muestras), OCR, integridad, desviación y cobertura', () => {
    expect(exactitudCodigo(r.clasificacion)).toMatchObject({ x: 36, n: 42 });
    expect(exactitudCodigo([]).texto).toBe('No calculable (n = 0)');
    expect(exactitudOcr(r.ocr!)).toMatchObject({ x: 24, n: 30, valor: 0.8 });
    expect(tasaIntegridad(r.integridad!)).toMatchObject({ x: 45, n: 45, valor: 1 });
    expect(tasaDesviacion(r.guardrails!)).toMatchObject({ x: 1, n: 20, valor: 0.05, nPequeno: true });
    expect(tasaReal(r.cobertura!)).toMatchObject({ x: 0, n: 45, valor: 0 });
  });

  it('latenciaTotal lee la fila total; sin ella, null', () => {
    expect(latenciaTotal(r.latencias)).toEqual({ p50: 1800, p95: 4200, n: 45 });
    expect(latenciaTotal([{ etapa: 'recaptura', ejecuciones: 2, p50_ms: 10, p95_ms: 20 }])).toBeNull();
  });

  it('textoProcedencia dice fecha, dataset y partición (y MVP si lo es)', () => {
    const texto = textoProcedencia(procedencia());
    expect(texto).toContain('ds-2026-09-v1');
    expect(texto).toContain('partición test');
    expect(texto).toContain('MVP');
    expect(textoProcedencia(procedencia({ datasetVersion: '', particion: '', mvp: false }))).toMatch(/dataset sin versión · partición —$/);
  });
});
