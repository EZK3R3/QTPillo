import { vi } from 'vitest';

import {
  LIMITE_PETICION_MS,
  LIMITE_TRANSFERENCIA_MS,
  esTransferenciaStorage,
  esperaConJitter,
  fetchConLimite,
  intervaloConJitter,
  senalConLimite,
  urlDeEntrada,
} from './red';

/** Límites de tiempo de la red del navegador y esperas con azar (lógica pura, sin red). */

describe('red — esperas con azar', () => {
  it('esperaConJitter: uniforme entre 0 y el techo, entera y acotada aunque el azar se salga de [0, 1)', () => {
    expect(esperaConJitter(10_000, () => 0)).toBe(0);
    expect(esperaConJitter(10_000, () => 0.25)).toBe(2_500);
    expect(esperaConJitter(10_000, () => 0.99999)).toBe(9_999);
    expect(esperaConJitter(10_000, () => 7)).toBe(10_000);
    expect(esperaConJitter(10_000, () => -1)).toBe(0);
    expect(esperaConJitter(-5, () => 0.5)).toBe(0);
    for (let i = 0; i < 100; i++) {
      const v = esperaConJitter(1_000);
      expect(Number.isInteger(v) && v >= 0 && v <= 1_000).toBe(true);
    }
  });

  it('intervaloConJitter: base ± 20 % (por defecto)', () => {
    expect(intervaloConJitter(30_000, () => 0)).toBe(24_000);
    expect(intervaloConJitter(30_000, () => 0.5)).toBe(30_000);
    expect(intervaloConJitter(30_000, () => 1)).toBe(36_000);
    expect(intervaloConJitter(30_000, () => 1, 0.5)).toBe(45_000);
  });
});

describe('red — límites de tiempo', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('senalConLimite vence a los ms pedidos con TimeoutError', async () => {
    const senal = senalConLimite(1_000);
    expect(senal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(senal.aborted).toBe(true);
    expect((senal.reason as DOMException).name).toBe('TimeoutError');
  });

  it('senalConLimite también se aborta con la señal que traía la petición («Detener»)', () => {
    const externa = new AbortController();
    const senal = senalConLimite(60_000, externa.signal);
    externa.abort(new DOMException('detenida', 'AbortError'));
    expect(senal.aborted).toBe(true);
  });

  it('sin AbortSignal.any une las señales con un AbortController equivalente', async () => {
    const any = AbortSignal.any;
    Object.defineProperty(AbortSignal, 'any', { configurable: true, value: undefined });
    try {
      const sola = senalConLimite(500);
      await vi.advanceTimersByTimeAsync(500);
      expect(sola.aborted).toBe(true);
      expect((sola.reason as DOMException).name).toBe('TimeoutError');

      const externa = new AbortController();
      const combinada = senalConLimite(500, externa.signal);
      externa.abort();
      expect(combinada.aborted).toBe(true);

      const yaAbortada = new AbortController();
      yaAbortada.abort();
      expect(senalConLimite(500, yaAbortada.signal).aborted).toBe(true);

      const porTiempo = senalConLimite(200, new AbortController().signal);
      await vi.advanceTimersByTimeAsync(200);
      expect(porTiempo.aborted).toBe(true);
    } finally {
      Object.defineProperty(AbortSignal, 'any', { configurable: true, value: any });
    }
  });

  it('urlDeEntrada y esTransferenciaStorage aceptan texto, URL y Request', () => {
    const url = 'https://abcdefgh.supabase.co/storage/v1/object/evidencias-originales/u/r/e.jpg';
    expect(urlDeEntrada(url)).toBe(url);
    expect(urlDeEntrada(new URL(url))).toBe(url);
    expect(urlDeEntrada(new Request(url))).toBe(url);
    expect(esTransferenciaStorage(url)).toBe(true);
    expect(esTransferenciaStorage('https://abcdefgh.supabase.co/rest/v1/v_mis_reportes?select=*')).toBe(false);
    expect(esTransferenciaStorage('https://abcdefgh.supabase.co/auth/v1/token?grant_type=refresh_token')).toBe(false);
  });

  it('fetchConLimite: cada petición lleva una señal; PostgREST/Auth vencen a los 30 s y Storage a los 120 s', async () => {
    const senales: AbortSignal[] = [];
    const base = vi.fn((_entrada: RequestInfo | URL, init?: RequestInit) => {
      senales.push(init?.signal as AbortSignal);
      return new Promise<Response>(() => undefined);
    });
    const limitado = fetchConLimite(() => base as unknown as typeof fetch);
    void limitado('https://abcdefgh.supabase.co/rest/v1/rpc/crear_reporte', { method: 'POST' });
    void limitado('https://abcdefgh.supabase.co/storage/v1/object/evidencias-originales/u/r/e.jpg', { method: 'POST' });
    expect(base.mock.calls[0]?.[1]).toMatchObject({ method: 'POST' });

    await vi.advanceTimersByTimeAsync(LIMITE_PETICION_MS);
    expect(senales[0]?.aborted).toBe(true);
    expect(senales[1]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(LIMITE_TRANSFERENCIA_MS - LIMITE_PETICION_MS);
    expect(senales[1]?.aborted).toBe(true);
  });

  it('fetchConLimite respeta la señal propia de la petición y los límites a medida', async () => {
    const senales: AbortSignal[] = [];
    const base = vi.fn((_e: RequestInfo | URL, init?: RequestInit) => {
      senales.push(init?.signal as AbortSignal);
      return Promise.resolve(new Response('{}'));
    });
    const limitado = fetchConLimite(() => base as unknown as typeof fetch, { peticionMs: 100, transferenciaMs: 200 });
    const propia = new AbortController();
    await limitado(new Request('https://abcdefgh.supabase.co/rest/v1/x', { signal: propia.signal }));
    propia.abort();
    expect(senales[0]?.aborted).toBe(true);
    await limitado('https://abcdefgh.supabase.co/rest/v1/y');
    await vi.advanceTimersByTimeAsync(100);
    expect(senales[1]?.aborted).toBe(true);
  });

  it('fetchConLimite lee el fetch base en cada llamada (un fetch sustituido después también se usa)', async () => {
    let actual = vi.fn(async () => new Response('a'));
    const limitado = fetchConLimite(() => actual as unknown as typeof fetch);
    await limitado('https://x.test/a');
    const anterior = actual;
    actual = vi.fn(async () => new Response('b'));
    await limitado('https://x.test/b');
    expect(anterior).toHaveBeenCalledTimes(1);
    expect(actual).toHaveBeenCalledTimes(1);
  });
});
