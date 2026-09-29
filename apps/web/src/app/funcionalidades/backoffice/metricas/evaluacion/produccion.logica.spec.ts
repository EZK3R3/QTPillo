import continuaValida from '@contratos/examples/metricas_evaluacion_continua.v1.valido.json';
import operacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import type { MetricasEvaluacionContinuaV1 } from '@contratos/generated/ts/metricas_evaluacion_continua.v1';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import {
  aucDesdeTriage,
  codigoDesdeConcordancia,
  codigoDesdePares,
  esRechazoPorFraude,
  inyeccionDesdeGuardrails,
  produccionDesdeContinua,
  produccionDesdeOperacion,
  sospechaDesdeBandas,
  sospechaDesdeTriage,
} from './produccion.logica';

const OPERACION = operacionValida.value as unknown as MetricasOperacionV1;
const CONTINUA = continuaValida.value as unknown as MetricasEvaluacionContinuaV1;
type Bin = MetricasEvaluacionContinuaV1['triage'][number];
const bin = (score: number, banda: Bin['banda'], resultado: Bin['resultado'], n = 1, motivo: Bin['motivo'] = null): Bin => ({ score, banda, resultado, motivo, n });

describe('produccion.logica — adaptador de metricas_operacion', () => {
  it('sospecha (banda ≠ aceptar) frente a rechazo entre aprobados y rechazados con score; devolver y duplicado no cuentan', () => {
    // Ejemplo: aceptar→aprobar 6, revisar→aprobar 1, revisar→rechazar 2, revisar→devolver 1, revisar→duplicado 1,
    // revisar→sin_decision 9, descartar→sin_decision 4.
    const s = sospechaDesdeBandas(OPERACION.bandas_decision)!;
    expect(s).toMatchObject({ vp: 2, fp: 1, fn: 0, vn: 6, verificados: 9, sinVerificar: 13, criterio: 'cualquier_rechazo' });
    expect(s.precision.texto).toBe('2 de 3');
    expect(s.recall.texto).toBe('2 de 2');
    expect(s.f1).toBeCloseTo(0.8, 10);
  });

  it('un rechazo en la banda aceptar es un falso negativo; sin score no cuenta; sin verificados, null', () => {
    const s = sospechaDesdeBandas([
      { banda: 'aceptar', accion: 'rechazar', n: 2 },
      { banda: 'sin_score', accion: 'rechazar', n: 5 },
      { banda: 'descartar', accion: 'rechazar', n: 1 },
    ])!;
    expect(s).toMatchObject({ vp: 1, fn: 2, fp: 0, vn: 0 });
    expect(sospechaDesdeBandas([{ banda: 'revisar', accion: 'sin_decision', n: 3 }])).toBeNull();
    expect(sospechaDesdeBandas([])).toBeNull();
  });

  it('exactitud del código entre las aprobaciones con propuesta; sin propuestas, null', () => {
    expect(codigoDesdeConcordancia(OPERACION.concordancia)).toMatchObject({ exacta: { x: 5, n: 6 }, topK: null, aprobaciones: 7, sinPropuesta: 1 });
    expect(codigoDesdeConcordancia({ n: 2, coincide: 0, corregido: 0, sin_propuesta: 2 })).toBeNull();
  });

  it('produccionDesdeOperacion normaliza origen, periodo, ciudad y reportes sin origen; latencia e inyección no vienen', () => {
    const p = produccionDesdeOperacion(OPERACION);
    expect(p).toMatchObject({ fuente: 'operacion', origen: 'real', desde: '2026-09-21', hasta: '2026-09-27', sinOrigen: 2, latencia: null, inyeccion: null, lecturaPlaca: null, continua: null });
    expect(p.ciudadId).toBe(OPERACION.ciudad_id);
    expect(p.sospecha?.verificados).toBe(9);
    expect(p.codigo?.exacta.valor).toBeCloseTo(5 / 6, 10);
  });
});

describe('produccion.logica — evaluación continua', () => {
  it('sospecha: positivo = rechazo por manipulación entre aprobados y rechazados; otro motivo es negativo; devolver o duplicar no cuentan', () => {
    // Ejemplo: fraude en 44 y 48 (revisar) → VP 2; aprobados en 61 (revisar, 2) y rechazo «no es infracción» en 66 → FP 3;
    // aprobados en 72 y 78 (aceptar) → VN 4. Sin verificar: descartes (3), duplicado automático (1) y en espera (3).
    const s = sospechaDesdeTriage(CONTINUA.triage)!;
    expect(s).toMatchObject({ vp: 2, fp: 3, fn: 0, vn: 4, verificados: 9, sinVerificar: 7, criterio: 'rechazo_por_fraude' });
    expect(s.precision.texto).toBe('2 de 5');
    expect(s.recall.texto).toBe('2 de 2');
    expect(s.f1).toBeCloseTo(4 / 7, 10);
  });

  it('un rechazo por manipulación en «aceptar» es un falso negativo; sin verificados, null', () => {
    expect(sospechaDesdeTriage([bin(90, 'aceptar', 'rechazado', 2, 'fraude_sospechado'), bin(30, 'descartar', 'aprobado')])).toMatchObject({ vp: 0, fn: 2, fp: 1, vn: 0 });
    expect(sospechaDesdeTriage([bin(55, 'revisar', 'devuelto', 1, 'fraude_sospechado'), bin(20, 'descartar', 'descartado_ia', 4)])).toBeNull();
    expect(esRechazoPorFraude({ resultado: 'devuelto', motivo: 'fraude_sospechado' })).toBe(false);
  });

  it('AUC por −score: separación perfecta = 1 y un rechazo por manipulación con más score que todos = 0; empates a ½', () => {
    const perfecta = aucDesdeTriage(CONTINUA.triage)!;
    expect(perfecta).toMatchObject({ auc: 1, positivos: 2, negativos: 7, nPequeno: true });
    expect(perfecta.bajo).toBe(1);
    const inversa = aucDesdeTriage([bin(90, 'aceptar', 'rechazado', 1, 'fraude_sospechado'), bin(40, 'revisar', 'aprobado')])!;
    expect(inversa.auc).toBe(0);
    const empate = aucDesdeTriage([bin(50, 'revisar', 'rechazado', 1, 'fraude_sospechado'), bin(50, 'revisar', 'aprobado')])!;
    expect(empate.auc).toBe(0.5);
    expect(empate.bajo).toBeLessThan(0.5);
    expect(empate.alto).toBeGreaterThan(0.5);
    expect(aucDesdeTriage([bin(50, 'revisar', 'aprobado', 40)])).toBeNull();
  });

  it('AUC con grupos grandes no lleva n pequeño', () => {
    const a = aucDesdeTriage([bin(20, 'descartar', 'rechazado', 30, 'fraude_sospechado'), bin(80, 'aceptar', 'aprobado', 30)])!;
    expect(a.nPequeno).toBe(false);
    expect(a.auc).toBe(1);
  });

  it('código: exacta entre las que tuvieron propuesta, top-k entre todas; sin pares, null', () => {
    expect(codigoDesdePares(CONTINUA.clasificacion)).toMatchObject({ exacta: { x: 4, n: 5 }, topK: { x: 5, n: 6 }, aprobaciones: 6, sinPropuesta: 1 });
    expect(codigoDesdePares({ aprobaciones: 3, pares: [] })).toBeNull();
    const soloSinPropuesta = codigoDesdePares({ aprobaciones: 1, pares: [{ propuesto: null, fuente: null, confirmado: 'C.02', en_candidatas: true, n: 1 }] })!;
    expect(soloSinPropuesta.exacta.valor).toBeNull();
    expect(soloSinPropuesta.topK?.texto).toBe('1 de 1');
  });

  it('inyección: alertas de todas las fuentes sobre sus clasificaciones', () => {
    expect(inyeccionDesdeGuardrails(CONTINUA.guardrails)).toMatchObject({ x: 0, n: 39 });
    expect(inyeccionDesdeGuardrails([]).texto).toBe('No calculable (n = 0)');
  });

  it('produccionDesdeContinua normaliza periodo, sospecha, código, latencia total, inyección, lectura de placa y sin origen', () => {
    const p = produccionDesdeContinua(CONTINUA);
    expect(p).toMatchObject({ fuente: 'continua', origen: 'real', desde: '2026-09-01', hasta: '2026-09-29', ciudadId: '05001', sinOrigen: 2 });
    expect(p.latencia).toEqual({ p50: 9120, p95: 17850.5, n: 18 });
    expect(p.inyeccion).toMatchObject({ x: 0, n: 39 });
    expect(p.lecturaPlaca).toMatchObject({ x: 13, n: 16 });
    expect(p.sospecha?.criterio).toBe('rechazo_por_fraude');
    expect(p.continua).toBe(CONTINUA);
    expect(produccionDesdeContinua({ ...CONTINUA, placa: { ...CONTINUA.placa, intentadas: 0 } }).lecturaPlaca).toBeNull();
  });
});
