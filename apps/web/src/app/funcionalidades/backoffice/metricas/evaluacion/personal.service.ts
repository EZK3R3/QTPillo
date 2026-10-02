import { Injectable, inject } from '@angular/core';
import type { MetricasConcordanciaEvaluadorV1 } from '@contratos/generated/ts/metricas_concordancia_evaluador.v1';
import type { MetricasRetroalimentacionV1 } from '@contratos/generated/ts/metricas_retroalimentacion.v1';

import { FuncionNoDisponible, TRANSPORTE_CONTRATO, type FuncionContrato } from '../../../../compartido/clientes/rpc-contrato';
import type { NombreEsquema } from '../../../../compartido/contratos/validador-esquema';
import { traducirErrorMetricas } from '../metricas.logica';
import { ErrorMetricas } from '../metricas.service';
import { problemaFiltro, type FiltroOperacion } from '../operacion/operacion.logica';
import { MENSAJE_RANGO } from '../periodo.logica';

interface Eco {
  readonly origen: string;
  readonly desde: string;
  readonly hasta: string;
  readonly ciudad_id: string | null;
}

/**
 * Métricas según el personal (DA-90, RE-04) con la sesión del personal (la base exige validación o administración):
 * `metricas_retroalimentacion(p_origen, p_desde, p_hasta, p_ciudad_id)` y `metricas_concordancia_evaluador(…)` por
 * `TRANSPORTE_CONTRATO`. El filtro se valida antes de llamar (`MET-RANGO`, `MET-FILTRO`); la respuesta, contra su
 * JSON Schema y contra el origen, el periodo y la ciudad pedidos (`MET-CONTRATO`, fallo cerrado, DA-12). Sin la
 * función en este entorno, `MET-NO-DISPONIBLE`. Solo lee.
 */
@Injectable({ providedIn: 'root' })
export class MetricasPersonalService {
  private readonly transporte = inject(TRANSPORTE_CONTRATO);

  retroalimentacion(filtro: FiltroOperacion): Promise<MetricasRetroalimentacionV1> {
    return this.leer<MetricasRetroalimentacionV1>('metricas_retroalimentacion', 'metricas_retroalimentacion.v1', filtro);
  }

  concordancia(filtro: FiltroOperacion): Promise<MetricasConcordanciaEvaluadorV1> {
    return this.leer<MetricasConcordanciaEvaluadorV1>('metricas_concordancia_evaluador', 'metricas_concordancia_evaluador.v1', filtro);
  }

  private async leer<T extends Eco>(funcion: FuncionContrato, esquema: NombreEsquema, filtro: FiltroOperacion): Promise<T> {
    const problema = problemaFiltro(filtro);
    if (problema === 'ciudad') throw new ErrorMetricas('MET-FILTRO', 'Elige una ciudad de la lista.');
    if (problema) throw new ErrorMetricas('MET-RANGO', MENSAJE_RANGO[problema]);
    let respuesta: unknown;
    try {
      respuesta = await this.transporte.llamar(funcion, {
        p_origen: filtro.origen,
        p_desde: filtro.rango.desde,
        p_hasta: filtro.rango.hasta,
        p_ciudad_id: filtro.ciudadId,
      });
    } catch (e) {
      if (e instanceof FuncionNoDisponible) {
        throw new ErrorMetricas('MET-NO-DISPONIBLE', 'Esta vista necesita una función de la base que aún no está disponible en este entorno.');
      }
      const t = traducirErrorMetricas(e);
      throw new ErrorMetricas(t.codigo, t.mensaje);
    }
    const { validarContraEsquema } = await import('../../../../compartido/contratos/validador-esquema');
    if (!(await validarContraEsquema(esquema, respuesta)).valido) {
      throw new ErrorMetricas('MET-CONTRATO', `La respuesta de la base no cumple el contrato ${esquema}: no se muestra.`);
    }
    const datos = respuesta as T;
    if (datos.origen !== filtro.origen || datos.desde !== filtro.rango.desde || datos.hasta !== filtro.rango.hasta || datos.ciudad_id !== filtro.ciudadId) {
      throw new ErrorMetricas('MET-CONTRATO', 'La base respondió con un origen, un periodo o una ciudad distintos de los pedidos: no se muestra.');
    }
    return datos;
  }
}
