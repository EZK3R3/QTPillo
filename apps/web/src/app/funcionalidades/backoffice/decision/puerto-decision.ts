import { InjectionToken, inject } from '@angular/core';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';

import { environment } from '../../../../environments/environment';
import type { Environment } from '../../../../environments/environment.tipo';
import { ETIQUETA_FIRMA, ETIQUETA_SELLO, type EstadoFirma, type EstadoSello } from '../../../compartido/ui/chain-timeline.component';
import type { DecisionInsert } from '../decision.logica';
import { DecisionApiAdapter } from './decision-api.adapter';
import { DecisionInsertAdapter } from './decision-insert.adapter';

export { ETIQUETA_FIRMA, ETIQUETA_SELLO };

/** Camino de la decisión humana (DA-22): INSERT directo en `decisiones` o `POST /v1/reportes/{id}/decisiones`. */
export type ViaDecision = Environment['decisionAdaptador'];

/** Estado de la firma Ed25519 tal como lo devuelve la API (`decision_registrada.v1`), o `sin_firma` con `insert`. */
export type EstadoFirmaDecision = EstadoFirma;
/** Estado del sello de tiempo según la API, o `sin_sello` con `insert`. */
export type EstadoSelloDecision = EstadoSello;

/**
 * Lo que devuelve el puerto tras registrar. Con `api`, `registrada` es la respuesta literal
 * (`decision_registrada.v1`) y solo sirve como retroalimentación inmediata: la línea de tiempo se lee de la
 * base (`custodia_eventos.firma`, `sellos_tiempo`), que es la fuente (A4). Con `insert` no hay firma ni sello.
 */
export interface ResultadoDecision {
  readonly via: ViaDecision;
  readonly firma: EstadoFirmaDecision;
  readonly sello: EstadoSelloDecision;
  readonly registrada: DecisionRegistradaV1 | null;
}

/** Frontera backoffice → registro de la decisión. La fila es la de `construirInsert` (sin `validador_id` ni `creado_en`). */
export interface PuertoDecision {
  readonly via: ViaDecision;
  registrar(fila: DecisionInsert): Promise<ResultadoDecision>;
}

/** `api` solo si además hay `PUBLIC_API_URL`; en cualquier otro caso `insert` (la guarda de entorno ya avisa, DA-22). */
export function elegirViaDecision(configuracion: Pick<Environment, 'decisionAdaptador' | 'apiUrl'>): ViaDecision {
  return configuracion.decisionAdaptador === 'api' && configuracion.apiUrl.trim().length > 0 ? 'api' : 'insert';
}

/**
 * Puerto de decisiones elegido por `environment.decisionAdaptador`. Raíz para que el expediente no dependa de
 * proveedores de ruta: cambiar el camino es cambiar `PUBLIC_DECISION_ADAPTADOR` y regenerar el entorno.
 */
export const PUERTO_DECISION = new InjectionToken<PuertoDecision>('PUERTO_DECISION', {
  providedIn: 'root',
  factory: () => {
    const via = elegirViaDecision(environment);
    if (via !== environment.decisionAdaptador) {
      console.warn('PUERTO_DECISION: PUBLIC_DECISION_ADAPTADOR=api sin PUBLIC_API_URL; se usa insert y las decisiones quedan sin firma.');
    }
    return via === 'api' ? inject(DecisionApiAdapter) : inject(DecisionInsertAdapter);
  },
});
