import { Injectable, inject } from '@angular/core';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import type { DecisionSolicitudV1 } from '@contratos/generated/ts/decision_solicitud.v1';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import { esDecisionRegistradaV1, rutaDecisiones, traducirErrorDecisionApi } from '../../../compartido/clientes/api-custodia.logica';
import { ErrorDecisionRegistrada, type DecisionInsert } from '../decision.logica';
import type { PuertoDecision, ResultadoDecision } from './puerto-decision';

/**
 * Fila de `construirInsert` → cuerpo `decision_solicitud.v1` (A2). Solo copia los campos del contrato:
 * `reporte_id` va en la ruta y `validador_id` sale del JWT verificado por la API, así que nunca viajan en el
 * cuerpo (tampoco `via`, `creado_en`, `id` ni `cliente_integracion_id`). Los `undefined` no se envían; los
 * `null` explícitos sí (el esquema los admite).
 */
export function construirSolicitudDecision(fila: DecisionInsert): DecisionSolicitudV1 {
  if (typeof fila.motivo !== 'string') {
    throw new ErrorDecisionRegistrada('DEC-CONTRATO', 'La decisión necesita un motivo para enviarse a la API.');
  }
  const solicitud: DecisionSolicitudV1 = { accion: fila.accion, motivo: fila.motivo };
  if (fila.categoria_motivo !== undefined) solicitud.categoria_motivo = fila.categoria_motivo;
  if (fila.codigo_confirmado !== undefined) solicitud.codigo_confirmado = fila.codigo_confirmado;
  if (fila.literal_confirmado !== undefined) solicitud.literal_confirmado = fila.literal_confirmado;
  if (fila.reporte_duplicado_de !== undefined) solicitud.reporte_duplicado_de = fila.reporte_duplicado_de;
  if (fila.clasificacion_ia_id !== undefined) solicitud.clasificacion_ia_id = fila.clasificacion_ia_id;
  if (fila.score_id !== undefined) solicitud.score_id = fila.score_id;
  return solicitud;
}

/**
 * Camino `api` (DA-22, DA-36): `POST /v1/reportes/{reporte_id}/decisiones` con el Bearer de la sesión. La API
 * registra, firma con Ed25519 y solicita el sello; responde `decision_registrada.v1`, que aquí se valida en
 * forma (fallo cerrado `DEC-FORMA`) y en identidad (mismo reporte y misma acción). Los códigos del contrato se
 * traducen a `DEC-*` en `traducirErrorDecisionApi`.
 */
@Injectable({ providedIn: 'root' })
export class DecisionApiAdapter implements PuertoDecision {
  readonly via = 'api' as const;

  private readonly api = inject(ApiCustodiaCliente);

  async registrar(fila: DecisionInsert): Promise<ResultadoDecision> {
    const solicitud = construirSolicitudDecision(fila);
    let registrada: DecisionRegistradaV1;
    try {
      registrada = await this.api.post(rutaDecisiones(fila.reporte_id), solicitud, esDecisionRegistradaV1);
    } catch (e) {
      if (e instanceof ErrorDecisionRegistrada) throw e;
      const t = traducirErrorDecisionApi(e);
      throw new ErrorDecisionRegistrada(t.codigo, t.mensaje);
    }
    if (registrada.reporte_id.toLowerCase() !== fila.reporte_id.toLowerCase() || registrada.accion !== fila.accion) {
      throw new ErrorDecisionRegistrada(
        'DEC-FORMA',
        'La API confirmó una decisión distinta de la enviada. Recarga el expediente para comprobar qué quedó registrado.',
      );
    }
    return { via: 'api', firma: registrada.firma.estado, sello: registrada.sello.estado, registrada };
  }
}
