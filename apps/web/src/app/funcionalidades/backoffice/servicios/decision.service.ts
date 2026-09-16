import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import type { EstadoReporte } from '../../../compartido/ui/estados';
import type { DecisionInsert } from '../decision.logica';
import { PUERTO_DECISION, type ResultadoDecision, type ViaDecision } from '../decision/puerto-decision';
import { normalizarBusqueda } from './bandeja.service';

export { ErrorDecisionRegistrada } from '../decision.logica';

export interface LiteralCatalogo {
  readonly literal: string;
  readonly descripcion: string;
  readonly verificado: boolean;
}

export interface InfraccionCatalogo {
  readonly codigo: string;
  readonly descripcion: string;
  readonly verificado: boolean;
  readonly literales: readonly LiteralCatalogo[];
}

export interface ReporteEncontrado {
  readonly id: string;
  readonly expediente: string;
  readonly estado: EstadoReporte;
}

/**
 * Decisión humana: único camino a aprobado/rechazado/devuelto/duplicado. El registro pasa por
 * `PUERTO_DECISION` (DA-22): INSERT en `decisiones` con el JWT del validador (`insert`, sin firma) o
 * `POST /v1/reportes/{id}/decisiones` (`api`, firmada y con sello). En ambos casos el trigger
 * `decisiones_aplicar` mueve el estado; nunca se hace UPDATE de `reportes.estado`. Las lecturas de apoyo
 * (catálogo, búsqueda del original) siguen siendo PostgREST con la RLS del rol.
 */
@Injectable({ providedIn: 'root' })
export class DecisionService {
  private readonly supabase = inject(SupabaseService);
  private readonly puerto = inject(PUERTO_DECISION);

  /** Camino vigente de las decisiones (para avisos de pantalla). */
  get via(): ViaDecision {
    return this.puerto.via;
  }

  /** Catálogo vigente de infracciones con sus literales. */
  async catalogo(): Promise<InfraccionCatalogo[]> {
    const c = this.supabase.cliente;
    const [infracciones, literales] = await Promise.all([
      c.from('infracciones').select('codigo, descripcion, verificado').eq('vigente', true).order('codigo'),
      c.from('infraccion_literales').select('codigo_infraccion, literal, descripcion, verificado').order('literal'),
    ]);
    if (infracciones.error) throw infracciones.error;
    if (literales.error) throw literales.error;
    return (infracciones.data ?? []).map((i) => ({
      codigo: i.codigo,
      descripcion: i.descripcion,
      verificado: i.verificado,
      literales: (literales.data ?? [])
        .filter((l) => l.codigo_infraccion === i.codigo)
        .map((l) => ({ literal: l.literal, descripcion: l.descripcion, verificado: l.verificado })),
    }));
  }

  /** Busca el reporte original de un duplicado por número de expediente exacto. */
  async buscarPorExpediente(numero: string, excluirId: string): Promise<ReporteEncontrado | null> {
    const expediente = normalizarBusqueda(numero);
    if (!expediente) return null;
    const { data, error } = await this.supabase.cliente
      .from('reportes')
      .select('id, numero_expediente, estado')
      .eq('numero_expediente', expediente)
      .neq('id', excluirId)
      .maybeSingle();
    if (error) throw error;
    return data && data.numero_expediente ? { id: data.id, expediente: data.numero_expediente, estado: data.estado } : null;
  }

  /** Registra por el puerto vigente; lanza `ErrorDecisionRegistrada` ya traducido (`DEC-*`). */
  registrar(fila: DecisionInsert): Promise<ResultadoDecision> {
    return this.puerto.registrar(fila);
  }
}
