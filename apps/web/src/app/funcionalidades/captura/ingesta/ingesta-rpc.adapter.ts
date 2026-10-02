import { Injectable, inject } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';

import { SupabaseService, type ClienteSupabase } from '../../../compartido/clientes/supabase.service';
import { esNumeroExpediente } from '../../../compartido/ui/numero-expediente';
import {
  ErrorIngesta,
  clasificarErrorIngesta,
  esClaveDuplicada,
  type PuertoIngesta,
  type ResultadoIngesta,
} from './puerto-ingesta';

export type ArgumentosCrearReporte = Database['public']['Functions']['crear_reporte']['Args'];

/**
 * Mapeo 1:1 del contrato `ingesta_reporte.v1` a los argumentos `p_*` de `crear_reporte`.
 * Las claves ausentes se omiten para que apliquen los `default` de la función. En la vía RPC no
 * hay un servidor que recalcule el hash: `sha256_servidor` es `hash_cliente` (el bucket es
 * INSERT-only y el worker verifica los bytes después).
 */
export function aArgumentosCrearReporte(p: IngestaReporteV1): ArgumentosCrearReporte {
  return {
    p_reporte_id: p.reporte_id,
    p_ubicacion: { lat: p.ubicacion.lat, lon: p.ubicacion.lon },
    p_aviso_legal_id: p.aviso_legal_id,
    p_consentimiento_hash: p.consentimiento_hash,
    p_origen_captura: p.origen_captura,
    p_evidencias: p.evidencias.map((e) => ({ ...e, sha256_servidor: e.hash_cliente })),
    ...(p.precision_gps_m !== undefined && { p_precision_gps_m: p.precision_gps_m }),
    ...(p.capturado_en !== undefined && { p_capturado_en: p.capturado_en }),
    ...(p.tap !== undefined && { p_tap: { x: p.tap.x, y: p.tap.y } }),
    ...(p.tipo_vehiculo !== undefined && { p_tipo_vehiculo: p.tipo_vehiculo }),
    ...(p.descripcion !== undefined && { p_descripcion: p.descripcion }),
    ...(p.cliente_version !== undefined && { p_cliente_version: p.cliente_version }),
    ...(p.fingerprint_dispositivo !== undefined && { p_fingerprint_dispositivo: p.fingerprint_dispositivo }),
    ...(p.reporte_externo_id !== undefined && { p_reporte_externo_id: p.reporte_externo_id }),
    // La exclusión del entrenamiento viaja solo si la persona la eligió; sin ella aplica el `default false`.
    ...(p.excluir_fotos_entrenamiento === true && { p_excluir_fotos_entrenamiento: true }),
    // Sin nulls: los metadatos se omiten si no vienen (una entrada antigua de la cola no los trae).
    ...(p.metadatos_captura !== undefined && { p_metadatos_captura: p.metadatos_captura as unknown as ArgumentosCrearReporte['p_metadatos_captura'] }),
  };
}

/**
 * Un reintento cuyo `reporte_id` ya existe (23505 en la RPC, 409 en la API) se confirma leyendo
 * `v_mis_reportes`: si la fila es visible para esta sesión, el reporte ya estaba recibido.
 */
export async function confirmarRecibido(cliente: ClienteSupabase, reporteId: string): Promise<ResultadoIngesta> {
  const { data, error } = await cliente
    .from('v_mis_reportes')
    .select('reporte_id, estado, numero_expediente')
    .eq('reporte_id', reporteId)
    .maybeSingle();
  if (error) throw clasificarErrorIngesta(error);
  if (!data?.reporte_id) throw new ErrorIngesta('validacion', 'DUP');
  return {
    reporte_id: data.reporte_id,
    estado: data.estado,
    recibido_en: null,
    ya_recibido: true,
    ...(esNumeroExpediente(data.numero_expediente) && { numero_expediente: data.numero_expediente }),
  };
}

/** Ingesta por PostgREST: `rpc('crear_reporte')` con el JWT de la sesión del navegador. */
@Injectable()
export class IngestaRpcAdapter implements PuertoIngesta {
  private readonly supabase = inject(SupabaseService);

  async ingerir(payload: IngestaReporteV1): Promise<ResultadoIngesta> {
    const cliente = this.supabase.cliente;
    let respuesta: Awaited<ReturnType<typeof cliente.rpc<'crear_reporte'>>>;
    try {
      respuesta = await cliente.rpc('crear_reporte', aArgumentosCrearReporte(payload));
    } catch (e) {
      throw clasificarErrorIngesta(e);
    }
    const { data, error } = respuesta;
    if (error) {
      if (esClaveDuplicada(error)) return confirmarRecibido(cliente, payload.reporte_id);
      throw clasificarErrorIngesta(error);
    }
    const fila = Array.isArray(data) ? data[0] : null;
    if (!fila) throw new ErrorIngesta('servidor', 'VACIO');
    return {
      reporte_id: fila.reporte_id,
      estado: fila.estado,
      recibido_en: fila.recibido_en,
      ya_recibido: false,
      ...(esNumeroExpediente(fila.numero_expediente) && { numero_expediente: fila.numero_expediente }),
    };
  }
}
