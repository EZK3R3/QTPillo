import { Injectable, inject } from '@angular/core';
import type { MetricasUsoV1 } from '@contratos/generated/ts/metricas_uso.v1';

import { validarContraEsquema } from '../../../../compartido/contratos/validador-esquema';
import { FUENTE_METRICAS_USO, type RespuestaRpc } from '../fuentes-metricas';
import { traducirErrorMetricas } from '../metricas.logica';
import { ErrorMetricas } from '../metricas.service';
import { MENSAJE_RANGO, problemaRango, type RangoFechas } from '../periodo.logica';

/**
 * Datos de la pestaña «Uso de la app» con la sesión del personal: `metricas_uso(p_desde, p_hasta)` por
 * `FUENTE_METRICAS_USO` (la base exige validación o administración), validada contra `metricas_uso.v1` antes de
 * pintarla (`MET-CONTRATO`). Errores como `ErrorMetricas` con código `MET-*`, nunca el texto de la base.
 */
@Injectable({ providedIn: 'root' })
export class UsoService {
  private readonly fuente = inject(FUENTE_METRICAS_USO);

  async cargar(rango: RangoFechas): Promise<MetricasUsoV1> {
    const problema = problemaRango(rango);
    if (problema) throw new ErrorMetricas('MET-RANGO', MENSAJE_RANGO[problema]);
    let respuesta: RespuestaRpc;
    try {
      respuesta = await this.fuente({ p_desde: rango.desde, p_hasta: rango.hasta });
    } catch (e) {
      throw traducir(e);
    }
    if (respuesta.error) throw traducir(respuesta.error);
    const contrato = await validarContraEsquema('metricas_uso.v1', respuesta.data);
    if (!contrato.valido) throw new ErrorMetricas('MET-CONTRATO', 'La respuesta de la base no cumple el contrato metricas_uso.v1: no se muestra.');
    return respuesta.data as MetricasUsoV1;
  }
}

function traducir(error: unknown): ErrorMetricas {
  const t = traducirErrorMetricas(error);
  return new ErrorMetricas(t.codigo, t.mensaje);
}
