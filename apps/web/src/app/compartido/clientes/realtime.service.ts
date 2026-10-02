import { Injectable, inject, signal, type Signal } from '@angular/core';
import type { RealtimeChannel } from '@supabase/supabase-js';

import { environment } from '../../../environments/environment';
import { ALEATORIO_RED, crearAgrupador, crearSondeo, type DocumentoVisible, type Sondeo } from './sondeo';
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
/** Los eventos de Realtime que llegan juntos (un reporte cambia de estado varias veces seguidas) se recargan una vez. */
export const AGRUPAR_EVENTOS_MS = 1_500;
/** Con un flujo continuo de eventos, una recarga como mucho cada tanto. */
export const AGRUPAR_EVENTOS_MAX_MS = 5_000;

/**
 * Cambios en vivo sobre `public.reportes` del usuario, con respaldo por polling.
 * La RLS filtra en el servidor; el filtro `autor_id=eq.<uid>` solo reduce el tráfico.
 * - Los eventos se agrupan (`AGRUPAR_EVENTOS_MS`, como mucho `AGRUPAR_EVENTOS_MAX_MS`): una ráfaga recarga una vez.
 * - Si el canal no llega a SUBSCRIBED (o se cae), `recargar` corre cada `pollingMs` con ±20 % de azar, nunca con la
 *   pestaña oculta (al volver a ella recarga de inmediato). `documento` solo lo pasan las pruebas.
 */
@Injectable({ providedIn: 'root' })
export class RealtimeService {
  private readonly supabase = inject(SupabaseService);
  private readonly aleatorio = inject(ALEATORIO_RED);

  observarMisReportes(uid: string, recargar: () => void | Promise<void>, documento?: DocumentoVisible | null): Suscripcion {
    const modo = signal<ModoActualizacion>('conectando');
    let canal: RealtimeChannel | null = null;
    let sondeo: Sondeo | null = null;
    let espera: ReturnType<typeof setTimeout> | null = null;
    const agrupador = crearAgrupador(() => void recargar(), AGRUPAR_EVENTOS_MS, AGRUPAR_EVENTOS_MAX_MS);

    const iniciarPolling = () => {
      if (sondeo || modo() === 'detenido') return;
      modo.set('polling');
      sondeo = crearSondeo({ tarea: () => recargar(), baseMs: environment.pollingMs, aleatorio: this.aleatorio, documento });
      sondeo.iniciar();
    };
    const pararPolling = () => {
      sondeo?.detener();
      sondeo = null;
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
          () => {
            if (modo() !== 'detenido') agrupador.disparar();
          },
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
        agrupador.cancelar();
        pararPolling();
        if (canal) void this.supabase.cliente.removeChannel(canal);
        canal = null;
      },
    };
  }
}
