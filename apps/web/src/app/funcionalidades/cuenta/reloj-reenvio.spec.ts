import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { crearRelojReenvio } from './reloj-reenvio';

/** DA-76 — «Reenviar código» espera 60 s desde el último envío; late cada segundo solo mientras hay espera. */

describe('crearRelojReenvio', () => {
  afterEach(() => vi.useRealTimers());

  function crear(ahora?: () => number) {
    return TestBed.runInInjectionContext(() => crearRelojReenvio(ahora));
  }

  it('sin envío se puede reenviar ya', () => {
    expect(crear().segundos()).toBe(0);
  });

  it('tras un envío cuenta 60 s hacia atrás y se detiene en 0', () => {
    vi.useFakeTimers();
    const reloj = crear();
    reloj.marcarEnvio();
    expect(reloj.segundos()).toBe(60);
    vi.advanceTimersByTime(30_000);
    expect(reloj.segundos()).toBe(30);
    vi.advanceTimersByTime(30_000);
    expect(reloj.segundos()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('un envío nuevo reinicia la espera; liberar la anula', () => {
    vi.useFakeTimers();
    const reloj = crear();
    reloj.marcarEnvio();
    vi.advanceTimersByTime(45_000);
    reloj.marcarEnvio();
    expect(reloj.segundos()).toBe(60);
    reloj.liberar();
    expect(reloj.segundos()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('un envío anterior (p. ej. `email_change_sent_at` al recargar) descuenta lo ya transcurrido', () => {
    const ahora = Date.parse('2026-09-29T10:01:00Z');
    const reloj = crear(() => ahora);
    reloj.marcarEnvio(Date.parse('2026-09-29T10:00:20Z'));
    expect(reloj.segundos()).toBe(20);
    reloj.marcarEnvio(Date.parse('2026-09-29T09:00:00Z'));
    expect(reloj.segundos()).toBe(0);
    reloj.marcarEnvio(Number.NaN);
    expect(reloj.segundos()).toBe(60);
  });

  it('al destruir la pantalla deja de latir', () => {
    vi.useFakeTimers();
    const reloj = crear();
    reloj.marcarEnvio();
    expect(vi.getTimerCount()).toBe(1);
    TestBed.resetTestingModule();
    expect(vi.getTimerCount()).toBe(0);
  });
});
