import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { AGRUPAR_EVENTOS_MAX_MS, AGRUPAR_EVENTOS_MS, RealtimeService } from './realtime.service';
import { ALEATORIO_RED, type DocumentoVisible } from './sondeo';
import { SupabaseService } from './supabase.service';

/** E7 — «Mis reportes» se actualiza por Realtime sobre public.reportes y cae a sondeo cada 30 s si el canal falla. */

const UID = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';

/** Documento falso: visibilidad controlable y su evento. */
function documentoFalso() {
  let visibilidad: DocumentVisibilityState = 'visible';
  const oyentes = new Set<() => void>();
  const documento = {
    get visibilityState() {
      return visibilidad;
    },
    addEventListener: (_tipo: string, oyente: () => void) => oyentes.add(oyente),
    removeEventListener: (_tipo: string, oyente: () => void) => oyentes.delete(oyente),
  } as unknown as DocumentoVisible;
  return {
    documento,
    cambiar(v: DocumentVisibilityState) {
      visibilidad = v;
      for (const oyente of [...oyentes]) oyente();
    },
  };
}

function montar(configurado = true, aleatorio = 0.5) {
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
  TestBed.configureTestingModule({
    providers: [
      { provide: SupabaseService, useValue: { configurado, cliente } },
      { provide: ALEATORIO_RED, useValue: () => aleatorio },
    ],
  });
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

  it('el sondeo de respaldo está configurado cada 30 s', async () => {
    expect(environment.pollingMs).toBe(30_000);
  });

  it('se suscribe a public.reportes filtrando por autor; en SUBSCRIBED pasa a «realtime», recarga y no sondea', async () => {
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
    expect(recargar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(AGRUPAR_EVENTOS_MS);
    expect(recargar).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(environment.pollingMs * 3);
    expect(recargar).toHaveBeenCalledTimes(2);
  });

  it('una ráfaga de eventos recarga una sola vez; un flujo continuo, como mucho cada AGRUPAR_EVENTOS_MAX_MS', async () => {
    const f = montar();
    const recargar = vi.fn();
    f.servicio.observarMisReportes(UID, recargar);
    f.estado('SUBSCRIBED');
    recargar.mockClear();

    for (let i = 0; i < 20; i++) f.cambio();
    await vi.advanceTimersByTimeAsync(AGRUPAR_EVENTOS_MS);
    expect(recargar).toHaveBeenCalledTimes(1);

    recargar.mockClear();
    for (let t = 0; t < AGRUPAR_EVENTOS_MAX_MS; t += 1_000) {
      f.cambio();
      await vi.advanceTimersByTimeAsync(1_000);
    }
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('el sondeo de respaldo lleva azar (±20 %) para que las pestañas no se sincronicen', async () => {
    const f = montar(false, 0);
    const recargar = vi.fn();
    f.servicio.observarMisReportes(UID, recargar);
    await vi.advanceTimersByTimeAsync(environment.pollingMs * 0.8 - 1);
    expect(recargar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('con la pestaña oculta el sondeo no corre; al volver a ella recarga de inmediato', async () => {
    const f = montar(false);
    const visible = documentoFalso();
    const recargar = vi.fn();
    f.servicio.observarMisReportes(UID, recargar, visible.documento);

    visible.cambiar('hidden');
    await vi.advanceTimersByTimeAsync(environment.pollingMs * 5);
    expect(recargar).not.toHaveBeenCalled();

    visible.cambiar('visible');
    expect(recargar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(2);
  });

  it('detener descarta la recarga agrupada pendiente', async () => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    f.estado('SUBSCRIBED');
    f.cambio();
    s.detener();
    await vi.advanceTimersByTimeAsync(AGRUPAR_EVENTOS_MAX_MS);
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('si no llega a SUBSCRIBED en 8 s sondea cada pollingMs; si se suscribe después, deja de sondear', async () => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);

    await vi.advanceTimersByTimeAsync(7_999);
    expect(s.modo()).toBe('conectando');
    await vi.advanceTimersByTimeAsync(1);
    expect(s.modo()).toBe('polling');
    expect(recargar).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(2);

    f.estado('SUBSCRIBED');
    expect(s.modo()).toBe('realtime');
    expect(recargar).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(environment.pollingMs * 2);
    expect(recargar).toHaveBeenCalledTimes(3);
  });

  it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('%s activa el sondeo de inmediato', async (estado) => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    f.estado(estado);
    expect(s.modo()).toBe('polling');
    await vi.advanceTimersByTimeAsync(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(1);
  });

  it('detener cierra el canal, para el sondeo y ya no reacciona a estados tardíos', async () => {
    const f = montar();
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    f.estado('CHANNEL_ERROR');
    s.detener();
    expect(s.modo()).toBe('detenido');
    expect(f.cliente.removeChannel).toHaveBeenCalledWith(f.canal);
    await vi.advanceTimersByTimeAsync(environment.pollingMs * 3);
    f.estado('SUBSCRIBED');
    expect(s.modo()).toBe('detenido');
    expect(recargar).not.toHaveBeenCalled();
  });

  it('sin Supabase configurado sondea sin abrir canal', async () => {
    const f = montar(false);
    const recargar = vi.fn();
    const s = f.servicio.observarMisReportes(UID, recargar);
    expect(s.modo()).toBe('polling');
    expect(f.cliente.channel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(environment.pollingMs);
    expect(recargar).toHaveBeenCalledTimes(1);
  });
});
