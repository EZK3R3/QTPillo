import type { Database } from '@contratos/generated/database.types';

import type { EstadoReporte } from '../ui/estados';

export type AccionDecision = Database['public']['Enums']['accion_decision'];

/** Las cuatro acciones de decisión en el orden en que el backoffice las ofrece. */
export const ACCIONES: readonly AccionDecision[] = ['aprobar', 'rechazar', 'devolver', 'marcar_duplicado'];

/**
 * Transiciones de decisión de la máquina de estados (guia-estados.md §1 y §2.1): decidir solo desde `en_revision`;
 * `devolver` también desde `error_analisis`. Vive en `compartido/` para que la guía de estados (`estados-guia.ts`) la
 * derive sin depender del backoffice; `backoffice/decision.logica.ts` la reexporta.
 *
 * `errorAnalisisRecurrente` distingue el primer error de análisis del bucle que deja una
 * devolución cuyo reanálisis volvió a fallar. El segundo argumento es opcional y por defecto
 * `false`: las guías genéricas que solo pasan el estado siguen describiendo el primer error.
 */
export function accionesPermitidas(estado: EstadoReporte, errorAnalisisRecurrente = false): AccionDecision[] {
  if (estado === 'en_revision') return [...ACCIONES];
  if (estado === 'error_analisis') return errorAnalisisRecurrente ? ['rechazar'] : ['devolver'];
  return [];
}
