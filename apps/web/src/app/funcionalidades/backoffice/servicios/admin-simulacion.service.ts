/** CÓDIGO MUERTO INTENCIONAL (CA-asi-funciona-analisis, Opción A):
 * La ruta Administración › Simulación ya no reserva corridas; este servicio
 * queda sin importadores productivos y SE CONSERVA solo porque DA-31 prohíbe
 * perder patrones de `scripts/umbrales-cobertura.json` sin aprobación de
 * política (capa `administracion`). Limpieza diferida: quitar archivo + patrón
 * con propuesta de política, fuera de este CA. */
import { Injectable, inject } from '@angular/core';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { resolverRespuesta } from '../admin.logica';

export interface AnalisisPendiente {
  readonly id: string;
  readonly reporteId: string;
  readonly version: number;
  readonly creadoEn: string;
}

export interface PaginaPendientes {
  readonly filas: AnalisisPendiente[];
  readonly hayMas: boolean;
}

export const TAMANO_PAGINA_SIMULACION = 25;

/**
 * Corridas candidatas a simulación: `analisis` pendientes del worker con la sesión del administrador
 * (`analisis_select_backoffice`). Reservar es la RPC `reservar_analisis_simulacion`: la corrida pasa a
 * `consumidor = 'simulador'` y `origen_dato = 'simulado'`, y `tomar_analisis()` deja de verla (DA-27, DA-28).
 * Solo pide columnas de la corrida: el autor del reporte no sale del servicio (web.md §8).
 */
@Injectable({ providedIn: 'root' })
export class AdminSimulacionService {
  private readonly supabase = inject(SupabaseService);

  async pendientes(pagina = 0): Promise<PaginaPendientes> {
    const desde = pagina * TAMANO_PAGINA_SIMULACION;
    const data = await resolverRespuesta(
      this.supabase.cliente
        .from('analisis')
        .select('id, reporte_id, version, creado_en')
        .eq('estado', 'pendiente')
        .eq('consumidor', 'worker')
        .order('creado_en', { ascending: true })
        .order('id', { ascending: true })
        .range(desde, desde + TAMANO_PAGINA_SIMULACION),
    );
    const filas = (data ?? []).map((a) => ({ id: a.id, reporteId: a.reporte_id, version: a.version, creadoEn: a.creado_en }));
    return { filas: filas.slice(0, TAMANO_PAGINA_SIMULACION), hayMas: filas.length > TAMANO_PAGINA_SIMULACION };
  }

  async reservar(analisisId: string): Promise<void> {
    await resolverRespuesta(this.supabase.cliente.rpc('reservar_analisis_simulacion', { p_analisis_id: analisisId }));
  }
}
