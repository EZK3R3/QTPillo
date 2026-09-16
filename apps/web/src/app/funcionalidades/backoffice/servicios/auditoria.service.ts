import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { resolverRespuesta } from '../admin.logica';
import {
  SELECT_AUDITORIA,
  TAMANO_PAGINA_AUDITORIA,
  prefijoLike,
  rangoIso,
  type ActorTipo,
  type FiltroAuditoria,
  type ResultadoAuditoria,
} from '../admin/auditoria.logica';

export interface FilaAuditoria {
  readonly id: number;
  readonly ocurridoEn: string;
  readonly actorTipo: ActorTipo;
  readonly rol: string | null;
  readonly accion: string;
  readonly objetoTipo: string | null;
  readonly objetoId: string | null;
  readonly reporteId: string | null;
  readonly resultado: ResultadoAuditoria;
  readonly duracionMs: number | null;
}

export interface PaginaAuditoria {
  readonly filas: FilaAuditoria[];
  readonly hayMas: boolean;
}

/**
 * `auditoria_log` con la sesión del administrador (`auditoria_log_select_admin`), solo las columnas
 * de `SELECT_AUDITORIA` (E6.3: nunca `ip`, `user_agent`, `actor_id` ni `detalle`). Filtros por
 * prefijo de acción, tipo de actor, resultado y rango de fechas de Bogotá; páginas de 50 con una
 * fila extra para saber si hay siguiente.
 */
@Injectable({ providedIn: 'root' })
export class AuditoriaService {
  private readonly supabase = inject(SupabaseService);

  async pagina(filtro: FiltroAuditoria, pagina = 0): Promise<PaginaAuditoria> {
    const desde = pagina * TAMANO_PAGINA_AUDITORIA;
    const rango = rangoIso(filtro.desde, filtro.hasta);
    let consulta = this.supabase.cliente.from('auditoria_log').select(SELECT_AUDITORIA).gte('ocurrido_en', rango.desdeIso).lt('ocurrido_en', rango.hastaIso);
    if (filtro.accion.trim()) consulta = consulta.ilike('accion', prefijoLike(filtro.accion));
    if (filtro.actorTipo) consulta = consulta.eq('actor_tipo', filtro.actorTipo);
    if (filtro.resultado) consulta = consulta.eq('resultado', filtro.resultado);
    const data = await resolverRespuesta(
      consulta
        .order('ocurrido_en', { ascending: false })
        .order('id', { ascending: false })
        .range(desde, desde + TAMANO_PAGINA_AUDITORIA),
    );
    const filas = (data ?? []).map((f) => ({
      id: f.id,
      ocurridoEn: f.ocurrido_en,
      actorTipo: f.actor_tipo,
      rol: f.rol,
      accion: f.accion,
      objetoTipo: f.objeto_tipo,
      objetoId: f.objeto_id,
      reporteId: f.reporte_id,
      resultado: f.resultado,
      duracionMs: f.duracion_ms,
    }));
    return { filas: filas.slice(0, TAMANO_PAGINA_AUDITORIA), hayMas: filas.length > TAMANO_PAGINA_AUDITORIA };
  }
}
