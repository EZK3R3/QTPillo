import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import type { Database } from '@contratos/generated/database.types';
import type { DecisionUmbral } from '@contratos/generated/ts/score_card.v3';

import { CicloSesionService } from '../../../compartido/clientes/ciclo-sesion';
import { SupabaseService, type ClienteSupabase } from '../../../compartido/clientes/supabase.service';
import type { EstadoReporte } from '../../../compartido/ui/estados';
import { aplicarFiltroExpediente, filtroBusquedaExpediente, normalizarBusqueda } from '../../../compartido/ui/numero-expediente';

export { normalizarBusqueda };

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

/** Fila de `public.conteos_bandeja()`: `total` es `bigint` (PostgREST lo entrega como número o, si no cabe, texto). */
export interface FilaConteoBandeja {
  readonly estado: EstadoReporte;
  readonly total: number | string;
}

/** SQLSTATE de PostgREST para una función que no está en su caché de esquema. */
const FUNCION_INEXISTENTE = 'PGRST202';

interface RespuestaConteos {
  readonly data: FilaConteoBandeja[] | null;
  readonly error: { readonly code?: string; readonly message?: string } | null;
}

/**
 * Llamada a `rpc('conteos_bandeja')` sin argumentos. Punto único de cambio: `database.types.ts` aún no declara la
 * función, así que la firma se fija aquí; cuando los tipos se regeneren, basta con `cliente.rpc('conteos_bandeja')`.
 */
export function llamarConteosBandeja(cliente: Pick<ClienteSupabase, 'rpc'>): PromiseLike<RespuestaConteos> {
  const rpc = cliente.rpc as unknown as (funcion: 'conteos_bandeja') => PromiseLike<RespuestaConteos>;
  return rpc.call(cliente, 'conteos_bandeja');
}

/** Filas de `conteos_bandeja()` → conteo por estado de la bandeja (0 para un estado ausente o un total ilegible). */
export function conteosDesdeFilas(filas: readonly FilaConteoBandeja[]): Partial<Record<EstadoReporte, number>> {
  const porEstado = new Map(filas.map((f) => [f.estado, Number(f.total)] as const));
  return Object.fromEntries(
    ESTADOS_BANDEJA.map((estado) => {
      const total = porEstado.get(estado);
      return [estado, total !== undefined && Number.isFinite(total) && total >= 0 ? total : 0] as const;
    }),
  );
}

/**
 * Lecturas de la bandeja con el JWT del validador (RLS `reportes_select_backoffice`). El score
 * vive en `antifraude.scores` y se une en el cliente (PostgREST no embebe entre esquemas).
 * El filtro, la búsqueda, la página y la selección viven aquí para sobrevivir a la navegación, y vuelven a su valor
 * inicial al cerrarse la sesión o pasar a otra cuenta (`CicloSesionService`).
 */
@Injectable({ providedIn: 'root' })
export class BandejaService {
  private readonly supabase = inject(SupabaseService);

  readonly filtroEstado = signal<EstadoReporte>('en_revision');
  readonly busqueda = signal('');
  readonly pagina = signal(0);
  readonly seleccionId = signal<string | null>(null);
  readonly seleccionIndice = signal(0);

  constructor() {
    const retirar = inject(CicloSesionService).alCambiarDeUsuario(() => this.reiniciar());
    inject(DestroyRef).onDestroy(retirar);
  }

  /** Filtro, búsqueda, página y selección iniciales (la bandeja de la próxima persona empieza de cero). */
  reiniciar(): void {
    this.filtroEstado.set('en_revision');
    this.busqueda.set('');
    this.pagina.set(0);
    this.seleccionId.set(null);
    this.seleccionIndice.set(0);
  }

  /**
   * Conteos por estado de los filtros con una sola llamada a `conteos_bandeja()` (nueve filas `{estado, total}`, el
   * mismo universo que los nueve `count: 'exact'`; 42501 `bandeja_no_autorizada:` sin rol de validación). Mientras la
   * función no exista en la base (PostgREST responde `PGRST202`), cae a los nueve conteos por estado.
   */
  async conteos(): Promise<Partial<Record<EstadoReporte, number>>> {
    const { data, error } = await llamarConteosBandeja(this.supabase.cliente);
    if (!error) return conteosDesdeFilas(data ?? []);
    if (error.code !== FUNCION_INEXISTENTE) throw error;
    return this.conteosPorEstado();
  }

  /** Respaldo: un `count: 'exact'` por estado (solo mientras la base no tenga `conteos_bandeja()`). */
  private async conteosPorEstado(): Promise<Partial<Record<EstadoReporte, number>>> {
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
    // Número completo, sufijo numérico («123» → QTP-2026-000123) o año; saneado en `numero-expediente.ts`.
    peticion = aplicarFiltroExpediente(peticion, filtroBusquedaExpediente(consulta.busqueda));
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
