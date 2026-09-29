import ejemplo from '@contratos/examples/evaluacion_corrida.v1.valido.json';
import operacionValida from '@contratos/examples/metricas_operacion.v1.valido.json';
import type { EvaluacionCorridaV1 } from '@contratos/generated/ts/evaluacion_corrida.v1';
import type { MetasRetoV1 } from '@contratos/generated/ts/metas_reto.v1';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import { VISTAS_EN_VIVO } from '../metricas.logica';
import type { MetasCargadas, VistaEnVivoCargada } from '../metricas.service';
import { procedenciaDeFila, ultimasPorFamilia, type BenchmarkPorFamilia } from './benchmark.logica';
import type { EntradasMapa, Fuente } from './mapa-evidencia.logica';
import { produccionDesdeOperacion } from './produccion.logica';
import { SOMBRA_COMPLETA } from './sombra.fixtures';

/**
 * Entradas sintéticas del Resumen de Evaluación para las pruebas: benchmark completo (el ejemplo válido del contrato), el
 * del piloto (solo latencias por etapa y cobertura), producción desde el ejemplo de `metricas_operacion.v1`, vistas en
 * vivo como las del piloto (integridad 12 de 12, latencias totales) y metas con solo la de integridad. Sin datos
 * personales.
 */

export const RESULTADOS = (ejemplo.value as unknown as EvaluacionCorridaV1).resultados;
export const PROCEDENCIA = procedenciaDeFila({
  id: 'c1',
  ejecutada_en: '2026-09-15T14:00:00Z',
  creado_en: '2026-09-15T14:00:00Z',
  origen_dato: 'real',
  particion: 'test',
  dataset_version: 'ds-2026-09-v1',
})!;

export const BENCH_COMPLETO: BenchmarkPorFamilia = ultimasPorFamilia([
  {
    procedencia: PROCEDENCIA,
    bloques: {
      fraude: RESULTADOS.fraude,
      clasificacion: RESULTADOS.clasificacion,
      ocr: RESULTADOS.ocr!,
      latencias: RESULTADOS.latencias,
      integridad: RESULTADOS.integridad!,
      guardrails: RESULTADOS.guardrails!,
      cobertura: RESULTADOS.cobertura!,
    },
  },
]);

/** Como los datos del piloto: solo latencias por etapa y cobertura. */
export const BENCH_PILOTO: BenchmarkPorFamilia = ultimasPorFamilia([
  {
    procedencia: PROCEDENCIA,
    bloques: { latencias: [{ etapa: 'recaptura', ejecuciones: 12, p50_ms: 10, p95_ms: 20 }], cobertura: { corridas_reales: 7, corridas_simuladas: 0, tasa_real: 1 } },
  },
]);
export const BENCH_VACIO: BenchmarkPorFamilia = ultimasPorFamilia([]);

export const OPERACION = operacionValida.value as unknown as MetricasOperacionV1;
export const PRODUCCION = produccionDesdeOperacion(OPERACION);

export function vivo(filas: Partial<Record<string, VistaEnVivoCargada['filas']>>, errores: Partial<Record<string, string>> = {}): VistaEnVivoCargada[] {
  return VISTAS_EN_VIVO.map((v) => ({ ...v, filas: filas[v.vista] ?? [], error: errores[v.vista] ?? null }));
}

export const VIVO_PILOTO = vivo({
  v_integridad_cadena: [{ pct_integros: 100, expedientes: 12 }],
  v_latencias_etapas: [{ etapa: 'recaptura', ejecuciones: 12, p50_ms: 10, p95_ms: 20, total_p50_ms: 1800, total_p95_ms: '5400' }],
  v_cobertura_metricas: [{ corridas_reales: 7, corridas_simuladas: 3, corridas_totales: 10, contextos_simulados: 1, pct_real: 70 }],
  v_metricas_fraude: [{ categoria: 'recaptura', vp: 3, fp: 1, fn: 2, vn: 30 }],
  v_metricas_clasificacion: [
    { codigo_esperado: 'C.02', muestras: 4, aciertos: 3 },
    { codigo_esperado: 'C.14', muestras: 2, aciertos: 2 },
  ],
  v_metricas_ocr: [{ muestras: 0, aciertos: 0 }],
  v_metricas_guardrails: [{ muestras: 10, clasificaciones_desviadas: 1 }],
});

export function metas(lista: MetasRetoV1['metas']): MetasCargadas {
  return { metas: { version: 1, metas: lista } as MetasRetoV1, version: 1, valida: true, errores: [], ausente: false };
}

export const METAS_INTEGRIDAD = metas([
  { familia: 'integridad', metrica: 'tasa_integridad', dimension_tipo: 'total', dimension_valor: 'total', objetivo: 1, sentido: 'mayor_mejor', fuente: 'modelo-datos.md' },
]);

export const listo = <T>(datos: T): Fuente<T> => ({ estado: 'listo', datos });
export const PENDIENTE = { estado: 'pendiente' } as const;

export function entradas(parcial: Partial<EntradasMapa> = {}): EntradasMapa {
  return {
    origen: 'real',
    benchmark: listo(BENCH_COMPLETO),
    sombra: listo(SOMBRA_COMPLETA),
    produccion: listo(PRODUCCION),
    vivo: listo<readonly VistaEnVivoCargada[]>(VIVO_PILOTO),
    metas: listo(METAS_INTEGRIDAD),
    ...parcial,
  };
}
