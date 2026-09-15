import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import type { EstadoReporte } from '../../../compartido/ui/estados';
import { traducirErrorDecision, type DecisionInsert } from '../decision.logica';
import { normalizarBusqueda } from './bandeja.service';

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

/** Error ya traducido para la persona (código corto + mensaje humano). */
export class ErrorDecisionRegistrada extends Error {
  constructor(
    readonly codigo: string,
    mensaje: string,
  ) {
    super(mensaje);
    this.name = 'ErrorDecisionRegistrada';
  }
}

/**
 * Decisión humana: único camino a aprobado/rechazado/devuelto/duplicado. INSERT en `decisiones` con
 * el JWT del validador (política `decisiones_insert_validador`); el trigger `decisiones_aplicar`
 * mueve el estado. Nunca se hace UPDATE de `reportes.estado`.
 */
@Injectable({ providedIn: 'root' })
export class DecisionService {
  private readonly supabase = inject(SupabaseService);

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

  async registrar(fila: DecisionInsert): Promise<void> {
    let error: unknown = null;
    try {
      ({ error } = await this.supabase.cliente.from('decisiones').insert(fila));
    } catch (e) {
      error = e;
    }
    if (error) {
      const t = traducirErrorDecision(error);
      throw new ErrorDecisionRegistrada(t.codigo, t.mensaje);
    }
  }
}
