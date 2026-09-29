import operacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import { codigoDesdeConcordancia, produccionDesdeOperacion, sospechaDesdeBandas } from './produccion.logica';

const OPERACION = operacionValida.value as unknown as MetricasOperacionV1;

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
    expect(p).toMatchObject({ fuente: 'operacion', origen: 'real', desde: '2026-09-21', hasta: '2026-09-27', sinOrigen: 2, latencia: null, inyeccion: null });
    expect(p.ciudadId).toBe(OPERACION.ciudad_id);
    expect(p.sospecha?.verificados).toBe(9);
    expect(p.codigo?.exacta.valor).toBeCloseTo(5 / 6, 10);
  });
});
