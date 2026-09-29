import { vi } from 'vitest';

import { ESPERA_INICIO_MS, MotorDispositivo, type VentanaVoz } from './motor-dispositivo';
import type { OyentesFrase } from './motor-voz.logica';

class EnunciadoFalso {
  voice: unknown = null;
  lang = '';
  rate = 1;
  volume = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}

interface VozFalsa {
  name: string;
  lang: string;
  localService: boolean;
}

function sintesisFalsa(voces: VozFalsa[]) {
  const dichos: EnunciadoFalso[] = [];
  const oyentes = new Set<() => void>();
  const sintesis = {
    speaking: false,
    pending: false,
    getVoices: vi.fn(() => voces),
    speak: vi.fn((e: EnunciadoFalso) => dichos.push(e)),
    cancel: vi.fn(),
    resume: vi.fn(),
    addEventListener: vi.fn((_t: string, f: () => void) => oyentes.add(f)),
    removeEventListener: vi.fn((_t: string, f: () => void) => oyentes.delete(f)),
  };
  return { sintesis, dichos, oyentes, anunciar: () => [...oyentes].forEach((f) => f()) };
}

const ESCRITORIO = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile';

function ventana(sintesis: unknown, agente = ESCRITORIO): VentanaVoz {
  return {
    speechSynthesis: sintesis,
    SpeechSynthesisUtterance: EnunciadoFalso,
    navigator: { userAgent: agente },
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (id: number) => clearTimeout(id),
  } as unknown as VentanaVoz;
}

function oyentes() {
  const registro: string[] = [];
  const o: OyentesFrase = {
    alEmpezar: () => registro.push('empezar'),
    alTerminar: () => registro.push('terminar'),
    alFallar: (aviso) => registro.push(`fallar:${aviso}`),
  };
  return { o, registro };
}

const COLOMBIA = { name: 'Local Colombia', lang: 'es-CO', localService: true };

describe('MotorDispositivo (Web Speech)', () => {
  afterEach(() => vi.useRealTimers());

  it('carga las voces al crearse y las actualiza con voiceschanged', () => {
    const voces: VozFalsa[] = [];
    const falsa = sintesisFalsa(voces);
    const motor = new MotorDispositivo(ventana(falsa.sintesis));
    expect(motor.soportado).toBe(true);
    expect(falsa.sintesis.getVoices).toHaveBeenCalled();
    expect(motor.vocesCargadas).toBe(false);
    voces.push(COLOMBIA, { name: 'Remota', lang: 'es-ES', localService: false });
    falsa.anunciar();
    expect(motor.vocesCargadas).toBe(true);
    expect(motor.voz()?.name).toBe('Local Colombia');
    expect(motor.fiable()).toBe(true);
    motor.destruir();
    expect(falsa.oyentes.size).toBe(0);
  });

  it('en Android la voz local no es fiable aunque la lista diga es_US', () => {
    const falsa = sintesisFalsa([{ name: 'es_US', lang: 'es_US', localService: true }]);
    const motor = new MotorDispositivo(ventana(falsa.sintesis, ANDROID));
    expect(motor.esAndroid).toBe(true);
    expect(motor.voz()).not.toBeNull();
    expect(motor.fiable()).toBe(false);
  });

  it('sin síntesis: no soportado y decir falla con sin_sintesis; sin voz en español, con sin_voz_dispositivo', () => {
    const sinSintesis = new MotorDispositivo(ventana(undefined));
    expect(sinSintesis.soportado).toBe(false);
    const a = oyentes();
    sinSintesis.decir('Hola', 1, a.o);
    expect(a.registro).toEqual(['fallar:sin_sintesis']);
    expect(new MotorDispositivo(null).soportado).toBe(false);

    const falsa = sintesisFalsa([{ name: 'Inglés', lang: 'en-US', localService: true }]);
    const b = oyentes();
    new MotorDispositivo(ventana(falsa.sintesis)).decir('Hola', 1, b.o);
    expect(b.registro).toEqual(['fallar:sin_voz_dispositivo']);
    expect(falsa.sintesis.speak).not.toHaveBeenCalled();
  });

  it('habla en el acto con la voz, el idioma y la velocidad; cancela lo pendiente y reanuda antes', () => {
    const falsa = sintesisFalsa([COLOMBIA]);
    falsa.sintesis.pending = true;
    const motor = new MotorDispositivo(ventana(falsa.sintesis));
    const { o, registro } = oyentes();
    motor.decir('Primera frase.', 1.25, o);
    expect(falsa.sintesis.cancel).toHaveBeenCalledTimes(1);
    expect(falsa.sintesis.resume).toHaveBeenCalled();
    expect(falsa.dichos[0]).toMatchObject({ text: 'Primera frase.', lang: 'es-CO', rate: 1.25 });
    falsa.dichos[0]!.onstart?.();
    falsa.dichos[0]!.onstart?.();
    falsa.dichos[0]!.onend?.();
    expect(registro).toEqual(['empezar', 'terminar']);
  });

  it('vigila el inicio: sin start en 4 s la da por fallida y cancela', () => {
    vi.useFakeTimers();
    const falsa = sintesisFalsa([COLOMBIA]);
    const motor = new MotorDispositivo(ventana(falsa.sintesis));
    const { o, registro } = oyentes();
    motor.decir('Frase muda.', 1, o);
    vi.advanceTimersByTime(ESPERA_INICIO_MS - 1);
    expect(registro).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(registro).toEqual(['fallar:fallo_voz']);
    expect(falsa.sintesis.cancel).toHaveBeenCalled();
    // Lo que llegue después de esa frase se ignora.
    falsa.dichos[0]!.onstart?.();
    falsa.dichos[0]!.onend?.();
    expect(registro).toEqual(['fallar:fallo_voz']);
  });

  it('con start a tiempo la vigilancia se apaga; un error o un fin sin inicio son fallas', () => {
    vi.useFakeTimers();
    const falsa = sintesisFalsa([COLOMBIA]);
    const motor = new MotorDispositivo(ventana(falsa.sintesis), 100);
    const a = oyentes();
    motor.decir('Uno.', 1, a.o);
    falsa.dichos[0]!.onstart?.();
    vi.advanceTimersByTime(500);
    expect(a.registro).toEqual(['empezar']);
    falsa.dichos[0]!.onerror?.({ error: 'synthesis-failed' });
    expect(a.registro).toEqual(['empezar', 'fallar:fallo_voz']);

    const b = oyentes();
    motor.decir('Dos.', 1, b.o);
    falsa.dichos[1]!.onend?.();
    expect(b.registro).toEqual(['fallar:fallo_voz']);
  });

  it('cortar ignora los eventos de la frase cortada (interrupted al cancelar)', () => {
    const falsa = sintesisFalsa([COLOMBIA]);
    const motor = new MotorDispositivo(ventana(falsa.sintesis));
    const { o, registro } = oyentes();
    motor.decir('Uno.', 1, o);
    motor.cortar();
    expect(falsa.sintesis.cancel).toHaveBeenCalled();
    falsa.dichos[0]!.onerror?.({ error: 'interrupted' });
    falsa.dichos[0]!.onend?.();
    motor.detener();
    expect(registro).toEqual([]);
  });

  it('preparar relee las voces y, la primera vez, dice un enunciado vacío y mudo (desbloqueo de iOS)', () => {
    const falsa = sintesisFalsa([COLOMBIA]);
    const motor = new MotorDispositivo(ventana(falsa.sintesis));
    motor.preparar();
    motor.preparar();
    expect(falsa.dichos).toHaveLength(1);
    expect(falsa.dichos[0]).toMatchObject({ text: '', volume: 0 });
    new MotorDispositivo(ventana(undefined)).preparar();
    const fallida = sintesisFalsa([COLOMBIA]);
    fallida.sintesis.speak.mockImplementation(() => {
      throw new Error('no permitido');
    });
    expect(() => new MotorDispositivo(ventana(fallida.sintesis)).preparar()).not.toThrow();
  });

  it('esperarVoces resuelve con voiceschanged o al vencer el plazo; en el acto si ya están', async () => {
    vi.useFakeTimers();
    const voces: VozFalsa[] = [];
    const falsa = sintesisFalsa(voces);
    const motor = new MotorDispositivo(ventana(falsa.sintesis));
    const porEvento = motor.esperarVoces(1500);
    voces.push(COLOMBIA);
    falsa.anunciar();
    await porEvento;
    expect(motor.voz()?.lang).toBe('es-CO');
    await motor.esperarVoces(1500);

    const vacia = sintesisFalsa([]);
    const otro = new MotorDispositivo(ventana(vacia.sintesis));
    let listo = false;
    void otro.esperarVoces(1500).then(() => (listo = true));
    await vi.advanceTimersByTimeAsync(1500);
    expect(listo).toBe(true);
    await new MotorDispositivo(ventana(undefined)).esperarVoces(10);
  });

  it('getVoices que lanza deja la lista vacía; precargar, pausar y continuar no hacen nada', () => {
    const falsa = sintesisFalsa([]);
    falsa.sintesis.getVoices.mockImplementation(() => {
      throw new Error('roto');
    });
    const motor = new MotorDispositivo(ventana(falsa.sintesis));
    expect(motor.vocesCargadas).toBe(false);
    expect(motor.pausaReal).toBe(false);
    motor.precargar();
    motor.pausar();
    motor.continuar();
    expect(falsa.sintesis.cancel).not.toHaveBeenCalled();
  });
});
