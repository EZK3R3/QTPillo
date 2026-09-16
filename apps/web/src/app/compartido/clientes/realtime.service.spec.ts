import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { RealtimeService } from './realtime.service';
import { SupabaseService } from './supabase.service';

/** E7 — «Mis reportes» se actualiza por Realtime sobre public.reportes y cae a sondeo cada 30 s si el canal falla. */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';

function montar(configurado = true) {
  let alSuscribir: ((estado: string) => void) | null = null;
  let alCambio: (() => void) | null = null;
  const canal = {
    on: vi.fn((_tipo: string, _filtro: Record<string, string>, cb: () => void) => {
      alCambio = cb;
      return canal;
    }),
    subscribe: vi.fn((cb: (estado: string) => void) => {
      alSuscribir = cb;
      return canal;
    }),
  };
  const cliente = { channel: vi.fn(() => canal), removeChannel: vi.fn(async () => 'ok') };
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: { configurado, cliente } }] });
  return {
    servicio: TestBed.inject(RealtimeService),
    canal,
    cliente,
    estado: (e: string) => alSuscribir?.(e),
    cambio: () => alCambio?.(),
  };
}

describe('RealtimeService', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('el sondeo de respaldo está configurado cada 30 s', () => {
    expect(environment.pollingMs).toBe(30_000);
  });

  it('se suscribe a public.reportes filtrando por autor; en SUBSCRIBED pasa a «realtime», recarga y no sondea', () => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    expect(s.modo()).toBe('conectando');
    expect(f.cliente.channel).toHaveBeenCalledWith(`reportes:${UID}`);
    expect(f.canal.on).toHaveBeenCalledWith(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'reportes', filter: `autor_id=eq.${UID}` },
      expect.any(Function),
    );

    f.estado('SUBSCRIBED');
    expect(s.modo()).toBe('realtime');
    expect(recargar).toHaveBeenCalledTimes(1);

    f.cambio();
    expect(recargar).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(environment.pollingMs * 3);
    expect(recargar).toHaveBeenCalledTimes(2);
  });

  it('si no llega a SUBSCRIBED en 8 s sondea cada pollingMs; si se suscribe después, deja de sondear', () => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);

    vi.advanceTimersByTime(7_999);
    expect(s.modo()).toBe('conectando');
    vi.advanceTimersByTime(1);
    expect(s.modo()).toBe('polling');
    expect(recargar).not.toHaveBeenCalled();

    vi.advanceTimersByTime(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(2);

    f.estado('SUBSCRIBED');
    expect(s.modo()).toBe('realtime');
    expect(recargar).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(environment.pollingMs * 2);
    expect(recargar).toHaveBeenCalledTimes(3);
  });

  it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('%s activa el sondeo de inmediato', (estado) => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    f.estado(estado);
    expect(s.modo()).toBe('polling');
    vi.advanceTimersByTime(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('detener cierra el canal, para el sondeo y ya no reacciona a estados tardíos', () => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    f.estado('CHANNEL_ERROR');
    s.detener();
    expect(s.modo()).toBe('detenido');
    expect(f.cliente.removeChannel).toHaveBeenCalledWith(f.canal);
    vi.advanceTimersByTime(environment.pollingMs * 3);
    f.estado('SUBSCRIBED');
    expect(s.modo()).toBe('detenido');
    expect(recargar).not.toHaveBeenCalled();
  });

  it('sin Supabase configurado sondea sin abrir canal', () => {
    const f = montar(false);
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    expect(s.modo()).toBe('polling');
    expect(f.cliente.channel).not.toHaveBeenCalled();
    vi.advanceTimersByTime(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(1);
  });
});
