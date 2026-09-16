import { Injectable, inject, signal, type Signal } from '@angular/core';
import type { RealtimeChannel } from '@supabase/supabase-js';

import { environment } from '../../../environments/environment';
import { SupabaseService } from './supabase.service';

export type ModoActualizacion = 'conectando' | 'realtime' | 'polling' | 'detenido';

export interface Suscripcion {
  /** Cómo se están recibiendo los cambios. */
  readonly modo: Signal<ModoActualizacion>;
  /** Cierra el canal y el polling. Llamar en `DestroyRef.onDestroy`. */
  detener(): void;
}

/** Tiempo máximo para que Realtime llegue a SUBSCRIBED antes de caer a polling (límite técnico). */
const ESPERA_SUBSCRIBED_MS = 8_000;

/**
 * Cambios en vivo sobre `public.reportes` del usuario, con respaldo por polling.
 * La RLS filtra en el servidor; el filtro `autor_id=eq.<uid>` solo reduce el tráfico.
 * Si el canal no llega a SUBSCRIBED (o se cae), `recargar` se invoca cada `pollingMs`.
 */
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private readonly supabase = inject(SupabaseService);

  observarMisReportes(uid: string, recargar: () => void | Promise<void>): Suscripcion {
    const modo = signal<ModoActualizacion>('conectando');
    let canal: RealtimeChannel | null = null;
    let polling: ReturnType<typeof setInterval> | null = null;
    let espera: ReturnType<typeof setTimeout> | null = null;

    const iniciarPolling = () => {
      if (polling || modo() === 'detenido') return;
      modo.set('polling');
      polling = setInterval(() => void recargar(), environment.pollingMs);
    };
    const pararPolling = () => {
      if (polling) clearInterval(polling);
      polling = null;
    };

    if (!this.supabase.configurado) {
      iniciarPolling();
    } else {
      espera = setTimeout(() => {
        if (modo() === 'conectando') iniciarPolling();
      }, ESPERA_SUBSCRIBED_MS);

      canal = this.supabase.cliente
        .channel(`reportes:${uid}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'reportes', filter: `autor_id=eq.${uid}` },
          () => void recargar(),
        )
        .subscribe((estado) => {
          if (modo() === 'detenido') return;
          if (estado === 'SUBSCRIBED') {
            if (espera) clearTimeout(espera);
            pararPolling();
            modo.set('realtime');
            void recargar();
          } else if (estado === 'CHANNEL_ERROR' || estado === 'TIMED_OUT' || estado === 'CLOSED') {
            iniciarPolling();
          }
        });
    }

    return {
      modo: modo.asReadonly(),
      detener: () => {
        modo.set('detenido');
        if (espera) clearTimeout(espera);
        pararPolling();
        if (canal) void this.supabase.cliente.removeChannel(canal);
        canal = null;
      },
    };
  }
}
