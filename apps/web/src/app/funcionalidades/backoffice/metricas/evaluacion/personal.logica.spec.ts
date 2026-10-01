import concordanciaValida from '@contratos/examples/metricas_concordancia_evaluador.v1.valido.json';
import retroValida from '@contratos/examples/metricas_retroalimentacion.v1.valido.json';
import type { MetricasConcordanciaEvaluadorV1 } from '@contratos/generated/ts/metricas_concordancia_evaluador.v1';
import type { MetricasRetroalimentacionV1 } from '@contratos/generated/ts/metricas_retroalimentacion.v1';

import { ETIQUETA_FUENTE_SUGERENCIA, SESGO_RETRO, presentarConcordancia, presentarRetro } from './personal.logica';

/** Métricas según el personal: precisión con IC de Wilson, n pequeño, cobertura, descartes, acuerdo y concordancia. */

const RETRO = retroValida.value as MetricasRetroalimentacionV1;
const CONCORDANCIA = concordanciaValida.value as MetricasConcordanciaEvaluadorV1;

describe('presentarRetro', () => {
  it('precisión = correctos / (correctos + incorrectos + parciales), con IC 95 % y n pequeño por fila', () => {
    const v = presentarRetro(RETRO);
    expect(v.vacia).toBe(false);
    expect(v.precision.map((f) => [f.campo, f.fuente, f.n])).toEqual([
      ['Placa', 'Lectura de placa', 40],
      ['Infracción', 'Análisis de imagen', 25],
      ['Tipo de vehículo', 'Declarado por el ciudadano', 12],
      ['Evaluación de autenticidad', 'Evaluación de autenticidad', 9],
    ]);
    const placa = v.precision[0]!.precision;
    expect([placa.x, placa.n, placa.nPequeno]).toEqual([31, 39, false]);
    expect(placa.ic95!.bajo).toBeLessThan(placa.valor!);
    expect(v.precision[1]!.precision.nPequeno).toBe(true);
    expect(v.filasPrecision[0]).toMatchObject({ campo: 'Placa', n: 40, parciales: 3, no_evaluables: 1 });
    expect(String(v.filasPrecision[0]!['precision'])).toMatch(/^79,5 % \(31 de 39; IC 95 %: .+\)$/);
    expect(String(v.filasPrecision[1]!['precision'])).toContain(' · n pequeño');
    expect(v.nPequeno).toBe(true);
  });

  it('universo, cobertura, descartes de la IA y acuerdo entre personas', () => {
    const v = presentarRetro(RETRO);
    expect(v.universo).toBe('120 reportes del periodo · 80 con decisión · 42 con retroalimentación · 3 sin origen');
    expect([v.cobertura.x, v.cobertura.n]).toEqual([40, 80]);
    expect(v.descartes.reportes).toBe(15);
    expect([v.descartes.conRetro.x, v.descartes.conRetro.n]).toEqual([4, 15]);
    expect([v.descartes.confirmados.x, v.descartes.confirmados.n]).toEqual([3, 4]);
    expect(v.filasCobertura).toEqual([
      { campo: 'Placa', reportes: 38 },
      { campo: 'Infracción', reportes: 25 },
    ]);
    expect(v.filasAcuerdo[0]).toMatchObject({ campo: 'Placa', objetivos: 6 });
    expect(String(v.filasAcuerdo[0]!['acuerdo'])).toContain('5 de 6');
  });

  it('sin retroalimentación: vacía, sin chip y sin «sin origen»', () => {
    const v = presentarRetro({
      ...RETRO,
      universo: { reportes: 0, con_decision: 0, con_retroalimentacion: 0, sin_origen: 0 },
      por_campo: [],
      cobertura: { revisados: 0, con_retroalimentacion: 0, por_campo: [] },
      descartados: { reportes: 0, con_retroalimentacion: 0, correctos: 0, incorrectos: 0, no_evaluables: 0 },
      acuerdo: [],
    });
    expect(v.vacia).toBe(true);
    expect(v.nPequeno).toBe(false);
    expect(v.universo).not.toContain('sin origen');
    expect(v.cobertura.texto).toBe('No calculable (n = 0)');
  });

  it('declara el sesgo de verificación y nombra cada fuente', () => {
    expect(SESGO_RETRO).toContain('no son la exactitud global');
    expect(Object.keys(ETIQUETA_FUENTE_SUGERENCIA)).toHaveLength(11);
  });
});

describe('presentarConcordancia', () => {
  it('una fila por versión del prompt con coincidencia y presencia entre candidatas', () => {
    const v = presentarConcordancia({ ...CONCORDANCIA, por_prompt: [...CONCORDANCIA.por_prompt].reverse() });
    expect(v.vacia).toBe(false);
    expect(v.filas.map((f) => f['prompt'])).toEqual(['neurocnt-evaluacion.v2', 'neurocnt-evaluacion.v3']);
    expect(String(v.filas[0]!['coincide'])).toContain('24 de 31');
    expect(String(v.filas[1]!['en_candidatas'])).toContain('25 de 27 · n pequeño'.split(' · ')[0]!);
    expect(v.filas[1]!['sin_candidatas']).toBe(1);
    expect(v.nPequeno).toBe(true);
    expect(v.universo).toBe('64 aprobados del periodo · 58 con evaluación normativa · 2 sin origen');
    expect([v.cobertura.x, v.cobertura.n]).toEqual([58, 64]);
  });

  it('sin evaluaciones: vacía', () => {
    const v = presentarConcordancia({ ...CONCORDANCIA, universo: { aprobados: 3, con_evaluacion: 0, sin_origen: 0 }, por_prompt: [] });
    expect(v.vacia).toBe(true);
    expect(v.nPequeno).toBe(false);
    expect(v.universo).toBe('3 aprobados del periodo · 0 con evaluación normativa');
  });
});
