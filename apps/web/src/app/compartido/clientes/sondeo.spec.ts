import { vi } from 'vitest';

import { crearAgrupador, crearSondeo, type DocumentoVisible } from './sondeo';

/** Sondeo periódico con azar, pausa con la pestaña oculta y backoff sin cambios; agrupador de eventos. */

function documentoFalso(inicial: DocumentVisibilityState = 'visible') {
  let visibilidad = inicial;
  const oyentes = new Set<() => void>();
  const documento = {
    get visibilityState() {
      return visibilidad;
    },
    addEventListener: (_t: string, o: () => void) => oyentes.add(o),
    removeEventListener: (_t: string, o: () => void) => oyentes.delete(o),
  } as unknown as DocumentoVisible;
  return {
    documento,
    oyentes,
    cambiar(v: DocumentVisibilityState) {
      visibilidad = v;
      for (const o of [...oyentes]) o();
    },
  };
}

describe('crearSondeo', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('corre la tarea cada base (± azar) y no antes; detener corta el ciclo y deja de escuchar', async () => {
    const d = documentoFalso();
    const tarea = vi.fn();
    const s = crearSondeo({ tarea, baseMs: 10_000, aleatorio: () => 0.5, documento: d.documento });
    s.iniciar();
    s.iniciar();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(tarea).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tarea).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tarea).toHaveBeenCalledTimes(2);
    s.detener();
    expect(d.oyentes.size).toBe(0);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(tarea).toHaveBeenCalledTimes(2);
  });

  it('el azar reparte las vueltas entre 80 % y 120 % de la base', async () => {
    const tarea = vi.fn();
    const s = crearSondeo({ tarea, baseMs: 10_000, aleatorio: () => 1, documento: null });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(11_999);
    expect(tarea).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(tarea).toHaveBeenCalledTimes(1);
    s.detener();
  });

  it('con la pestaña oculta no corre; al volver refresca de inmediato y retoma la base', async () => {
    const d = documentoFalso();
    const tarea = vi.fn();
    const s = crearSondeo({ tarea, baseMs: 10_000, aleatorio: () => 0.5, documento: d.documento });
    s.iniciar();
    d.cambiar('hidden');
    await vi.advanceTimersByTimeAsync(100_000);
    expect(tarea).not.toHaveBeenCalled();
    d.cambiar('visible');
    expect(tarea).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tarea).toHaveBeenCalledTimes(2);
    s.detener();
  });

  it('volver a la pestaña antes de que venza también refresca de inmediato (sin esperar la vuelta)', async () => {
    const d = documentoFalso();
    const tarea = vi.fn();
    const s = crearSondeo({ tarea, baseMs: 10_000, aleatorio: () => 0.5, documento: d.documento });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(3_000);
    d.cambiar('hidden');
    d.cambiar('visible');
    expect(tarea).toHaveBeenCalledTimes(1);
    s.detener();
  });

  it('sin cambios duplica la espera hasta el techo; con cambios vuelve a la base', async () => {
    let cambio = false;
    const tarea = vi.fn(() => cambio);
    const s = crearSondeo({ tarea, baseMs: 10_000, maximoMs: 40_000, aleatorio: () => 0.5, documento: null });
    s.iniciar();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.esperaActual()).toBe(20_000);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.esperaActual()).toBe(40_000);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(s.esperaActual()).toBe(40_000);
    expect(tarea).toHaveBeenCalledTimes(3);
    cambio = true;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(s.esperaActual()).toBe(10_000);
    s.detener();
  });

  it('forzar corre ya, vuelve a la base y reprograma; una tarea que falla no detiene el sondeo', async () => {
    const tarea = vi.fn(async () => {
      throw new Error('sin red (sintético)');
    });
    const s = crearSondeo({ tarea, baseMs: 10_000, maximoMs: 40_000, aleatorio: () => 0.5, documento: null });
    s.iniciar();
    await s.forzar();
    expect(tarea).toHaveBeenCalledTimes(1);
    expect(s.esperaActual()).toBe(10_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tarea).toHaveBeenCalledTimes(2);
    s.detener();
  });

  it('una vuelta pedida mientras otra corre se descarta', async () => {
    let terminar: () => void = () => undefined;
    const tarea = vi.fn(() => new Promise<void>((r) => (terminar = r)));
    const s = crearSondeo({ tarea, baseMs: 10_000, aleatorio: () => 0.5, documento: null });
    const primera = s.forzar();
    void s.forzar();
    expect(tarea).toHaveBeenCalledTimes(1);
    terminar();
    await primera;
    s.detener();
  });
});

describe('crearAgrupador', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('una ráfaga corre una vez tras la espera; un flujo continuo, como mucho cada máximo; cancelar descarta', () => {
    const tarea = vi.fn();
    const a = crearAgrupador(tarea, 1_000, 3_000);
    a.disparar();
    a.disparar();
    vi.advanceTimersByTime(999);
    expect(tarea).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(tarea).toHaveBeenCalledTimes(1);

    for (let t = 0; t < 3_000; t += 500) {
      a.disparar();
      vi.advanceTimersByTime(500);
    }
    expect(tarea).toHaveBeenCalledTimes(2);

    a.disparar();
    a.cancelar();
    vi.advanceTimersByTime(5_000);
    expect(tarea).toHaveBeenCalledTimes(2);
  });
});
