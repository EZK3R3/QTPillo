import { Injectable, inject, signal } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';
import type { DecisionUmbral } from '@contratos/generated/ts/score_card.v3';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import type { EstadoReporte } from '../../../compartido/ui/estados';

type TipoVehiculo = Database['public']['Enums']['tipo_vehiculo'];

/** Filtros de la bandeja en orden de trabajo (lo pendiente primero). */
export const ESTADOS_BANDEJA: readonly EstadoReporte[] = [
  'en_revision',
  'error_analisis',
  'devuelto',
  'en_analisis',
  'recibido',
  'aprobado',
  'rechazado',
  'duplicado',
  'descartado',
];

export const TAMANO_PAGINA = 25;

export interface FilaBandeja {
  readonly id: string;
  readonly expediente: string | null;
  readonly estado: EstadoReporte;
  readonly recibidoEn: string;
  readonly ciudad: string | null;
  readonly tipoDeclarado: TipoVehiculo | null;
  readonly evidencias: number;
  readonly score: number | null;
  readonly decisionUmbral: DecisionUmbral | null;
  readonly revisionSugerida: boolean | null;
}

export interface PaginaBandeja {
  readonly filas: readonly FilaBandeja[];
  readonly total: number;
}

export interface ConsultaBandeja {
  readonly estado: EstadoReporte;
  readonly busqueda: string;
  readonly pagina: number;
}

/** Solo caracteres de un número de expediente (`QTP-2026-000123`): nada llega crudo al filtro. */
export function normalizarBusqueda(texto: string): string {
  return texto.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20);
}

/**
 * Lecturas de la bandeja con el JWT del validador (RLS `reportes_select_backoffice`). El score
 * vive en `antifraude.scores` y se une en el cliente (PostgREST no embebe entre esquemas).
 * El filtro, la búsqueda, la página y la selección viven aquí para sobrevivir a la navegación.
 */
@Injectable({ providedIn: 'root' })
export class BandejaService {
  private readonly supabase = inject(SupabaseService);

  readonly filtroEstado = signal<EstadoReporte>('en_revision');
  readonly busqueda = signal('');
  readonly pagina = signal(0);
  readonly seleccionId = signal<string | null>(null);
  readonly seleccionIndice = signal(0);

  async conteos(): Promise<Partial<Record<EstadoReporte, number>>> {
    const cliente = this.supabase.cliente;
    const pares = await Promise.all(
      ESTADOS_BANDEJA.map(async (estado) => {
        const { count, error } = await cliente.from('reportes').select('id', { count: 'exact', head: true }).eq('estado', estado);
        if (error) throw error;
        return [estado, count ?? 0] as const;
      }),
    );
    return Object.fromEntries(pares);
  }

  async listar(consulta: ConsultaBandeja): Promise<PaginaBandeja> {
    const cliente = this.supabase.cliente;
    const desde = consulta.pagina * TAMANO_PAGINA;
    let peticion = cliente
      .from('reportes')
      .select('id, numero_expediente, estado, recibido_en, tipo_vehiculo_declarado, score_vigente_id, ciudades(nombre), evidencias(tipo)', {
        count: 'exact',
      })
      .eq('estado', consulta.estado);
    const busqueda = normalizarBusqueda(consulta.busqueda);
    if (busqueda) peticion = peticion.ilike('numero_expediente', `%${busqueda}%`);
    const { data, count, error } = await peticion.order('recibido_en', { ascending: true }).range(desde, desde + TAMANO_PAGINA - 1);
    if (error) throw error;
    const filas = data ?? [];

    const idsScore = filas.map((f) => f.score_vigente_id).filter((id): id is string => !!id);
    const scores = new Map<string, { score: number; decision_umbral: DecisionUmbral; revision_sugerida: boolean }>();
    if (idsScore.length) {
      const respuesta = await cliente
        .schema('antifraude')
        .from('scores')
        .select('id, score, decision_umbral, revision_sugerida')
        .in('id', idsScore);
      if (respuesta.error) throw respuesta.error;
      for (const s of respuesta.data ?? []) scores.set(s.id, s);
    }

    return {
      total: count ?? 0,
      filas: filas.map((f) => {
        const s = f.score_vigente_id ? scores.get(f.score_vigente_id) : undefined;
        return {
          id: f.id,
          expediente: f.numero_expediente,
          estado: f.estado,
          recibidoEn: f.recibido_en,
          ciudad: f.ciudades?.nombre ?? null,
          tipoDeclarado: f.tipo_vehiculo_declarado,
          evidencias: (f.evidencias ?? []).filter((e) => e.tipo === 'original').length,
          score: s?.score ?? null,
          decisionUmbral: s?.decision_umbral ?? null,
          revisionSugerida: s?.revision_sugerida ?? null,
        };
      }),
    };
  }
}
