import { Injectable, inject } from '@angular/core';
import type { MetricasImpactoV1 } from '@contratos/generated/ts/metricas_impacto.v1';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import { validarContraEsquema } from '../../../../compartido/contratos/validador-esquema';
import type { RespuestaRpc } from '../fuentes-metricas';
import { traducirErrorMetricas } from '../metricas.logica';
import { ErrorMetricas } from '../metricas.service';
import { problemaFiltro, type FiltroOperacion } from '../operacion/operacion.logica';
import { MENSAJE_RANGO } from '../periodo.logica';
import { FUENTE_METRICAS_IMPACTO } from './fuente-impacto';

/** Filtro de la vista: origen explícito, días de Bogotá (ambos incluidos) y ciudad DANE opcional (como Operación). */
export type FiltroImpacto = FiltroOperacion;

/**
 * Datos de la vista «Infracciones y ciudadanía» con la sesión del personal (IM-01): `metricas_impacto(p_origen, p_desde,
 * p_hasta, p_ciudad_id)` por `FUENTE_METRICAS_IMPACTO` (la base exige validación o administración), validada contra
 * `metricas_impacto.v1` antes de pintarla y con el mismo origen, periodo y ciudad pedidos (fallo cerrado `MET-CONTRATO`,
 * DA-12). El catálogo de infracciones vigentes da la descripción de cada código. Errores como `ErrorMetricas` con código
 * `MET-*`, nunca el texto de la base.
 */
@Injectable({ providedIn: 'root' })
export class ImpactoService {
  private readonly fuente = inject(FUENTE_METRICAS_IMPACTO);
  private readonly supabase = inject(SupabaseService);

  async cargar(filtro: FiltroImpacto): Promise<MetricasImpactoV1> {
    const problema = problemaFiltro(filtro);
    if (problema === 'ciudad') throw new ErrorMetricas('MET-FILTRO', 'Elige una ciudad de la lista.');
    if (problema) throw new ErrorMetricas('MET-RANGO', MENSAJE_RANGO[problema]);
    let respuesta: RespuestaRpc;
    try {
      respuesta = await this.fuente({ p_origen: filtro.origen, p_desde: filtro.rango.desde, p_hasta: filtro.rango.hasta, p_ciudad_id: filtro.ciudadId });
    } catch (e) {
      throw traducir(e);
    }
    if (respuesta.error) throw traducir(respuesta.error);
    const contrato = await validarContraEsquema('metricas_impacto.v1', respuesta.data);
    if (!contrato.valido) throw new ErrorMetricas('MET-CONTRATO', 'La respuesta de la base no cumple el contrato metricas_impacto.v1: no se muestra.');
    const datos = respuesta.data as MetricasImpactoV1;
    if (datos.origen !== filtro.origen) throw new ErrorMetricas('MET-CONTRATO', 'La base respondió con un origen distinto del pedido: no se muestra.');
    if (datos.desde !== filtro.rango.desde || datos.hasta !== filtro.rango.hasta || datos.ciudad_id !== filtro.ciudadId) {
      throw new ErrorMetricas('MET-CONTRATO', 'La base respondió con un periodo o una ciudad distintos de los pedidos: no se muestra.');
    }
    return datos;
  }

  /** Descripción de cada código vigente del catálogo (`infracciones`). Si la lectura falla, ninguna: la tabla muestra «—». */
  async descripciones(): Promise<ReadonlyMap<string, string>> {
    try {
      const { data, error } = await this.supabase.cliente.from('infracciones').select('codigo, descripcion').eq('vigente', true).order('codigo', { ascending: true });
      if (error || !data) return new Map();
      const mapa = new Map<string, string>();
      for (const i of data) if (!mapa.has(i.codigo)) mapa.set(i.codigo, i.descripcion);
      return mapa;
    } catch {
      return new Map();
    }
  }
}

function traducir(error: unknown): ErrorMetricas {
  const t = traducirErrorMetricas(error);
  return new ErrorMetricas(t.codigo, t.mensaje);
}
