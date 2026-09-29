import ejemplo from '@contratos/examples/metricas_impacto.v1.valido.json';
import type { MetricasImpactoV1 } from '@contratos/generated/ts/metricas_impacto.v1';

/**
 * Datos SINTÉTICOS de la vista «Infracciones y ciudadanía» para Vitest: el ejemplo válido de
 * `packages/contracts/examples/metricas_impacto.v1.valido.json` (septiembre de 2026, origen real, Medellín; el formato real
 * de la base) y variantes con cambios puntuales. Sin placas, identificadores, coordenadas ni textos.
 */
export const IMPACTO = ejemplo.value as MetricasImpactoV1;

/** El ejemplo con los campos de primer nivel reemplazados. */
export function conCambios(cambios: Partial<MetricasImpactoV1>): MetricasImpactoV1 {
  return { ...IMPACTO, ...cambios };
}

/** El ejemplo con otro origen (como lo devolvería la base al pedir ese origen). */
export function conOrigen(origen: MetricasImpactoV1['origen']): MetricasImpactoV1 {
  return { ...IMPACTO, origen };
}
