import { Injectable, inject } from '@angular/core';
import type { MetricasOperacionV1 } from '@contratos/generated/ts/metricas_operacion.v1';

import { SupabaseService } from '../../../../compartido/clientes/supabase.service';
import { validarContraEsquema } from '../../../../compartido/contratos/validador-esquema';
import { FUENTE_METRICAS_OPERACION, type RespuestaRpc } from '../fuentes-metricas';
import { traducirErrorMetricas } from '../metricas.logica';
import { ErrorMetricas } from '../metricas.service';
import { MENSAJE_RANGO } from '../periodo.logica';
import { problemaFiltro, type FiltroOperacion } from './operacion.logica';

export interface CiudadFiltro {
  readonly codigoDane: string;
  readonly nombre: string;
}

/**
 * Datos de la pestaña Operación con la sesión del personal: `metricas_operacion(p_origen, p_desde, p_hasta,
 * p_ciudad_id)` por `FUENTE_METRICAS_OPERACION` (la base exige validación o administración), validada contra
 * `metricas_operacion.v1` antes de pintarla (`MET-CONTRATO`) y con el mismo origen, periodo y ciudad pedidos (fallo cerrado, DA-12). Las
 * ciudades del filtro salen de `ciudades` (activas). Errores como `ErrorMetricas` con código `MET-*`, nunca el texto
 * de la base.
 */
@Injectable({ providedIn: 'root' })
export class OperacionService {
  private readonly fuente = inject(FUENTE_METRICAS_OPERACION);
  private readonly supabase = inject(SupabaseService);

  async cargar(filtro: FiltroOperacion): Promise<MetricasOperacionV1> {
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
    const contrato = await validarContraEsquema('metricas_operacion.v1', respuesta.data);
    if (!contrato.valido) throw new ErrorMetricas('MET-CONTRATO', 'La respuesta de la base no cumple el contrato metricas_operacion.v1: no se muestra.');
    const datos = respuesta.data as MetricasOperacionV1;
    if (datos.origen !== filtro.origen) throw new ErrorMetricas('MET-CONTRATO', 'La base respondió con un origen distinto del pedido: no se muestra.');
    if (datos.desde !== filtro.rango.desde || datos.hasta !== filtro.rango.hasta || datos.ciudad_id !== filtro.ciudadId) {
      throw new ErrorMetricas('MET-CONTRATO', 'La base respondió con un periodo o una ciudad distintos de los pedidos: no se muestra.');
    }
    return datos;
  }

  /** Ciudades activas para el filtro, por nombre. Si la lectura falla, el filtro ofrece solo «Todas las ciudades». */
  async ciudades(): Promise<CiudadFiltro[]> {
    try {
      const { data, error } = await this.supabase.cliente.from('ciudades').select('codigo_dane, nombre').eq('activa', true).order('nombre', { ascending: true });
      if (error || !data) return [];
      return data.map((c) => ({ codigoDane: c.codigo_dane, nombre: c.nombre }));
    } catch {
      return [];
    }
  }
}

function traducir(error: unknown): ErrorMetricas {
  const t = traducirErrorMetricas(error);
  return new ErrorMetricas(t.codigo, t.mensaje);
}
