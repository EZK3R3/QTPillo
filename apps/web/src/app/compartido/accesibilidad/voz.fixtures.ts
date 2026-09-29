/**
 * Dobles de prueba de la lectura en voz alta (sin red ni audio reales): `speechSynthesis`, `SpeechSynthesisUtterance`,
 * `AudioContext` y `fetch` de la API de voz. Solo los importan los `*.spec.ts`.
 */
import { vi } from 'vitest';

export interface VozFalsa {
  name: string;
  lang: string;
  localService: boolean;
}

export const VOZ_COLOMBIA: VozFalsa = { name: 'Local Colombia', lang: 'es-CO', localService: true };
export const AGENTE_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36';

export class EnunciadoFalso {
  voice: VozFalsa | null = null;
  lang = '';
  rate = 1;
  volume = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}

/** `speechSynthesis` falso: registra lo que se dice (sin el enunciado mudo de desbloqueo) y deja empezar y terminar a mano. */
export function sintesisFalsa(voces: VozFalsa[]) {
  const todos: EnunciadoFalso[] = [];
  const oyentes = new Set<() => void>();
  const sintesis = {
    speaking: false,
    pending: false,
    getVoices: vi.fn(() => voces),
    speak: vi.fn((e: EnunciadoFalso) => todos.push(e)),
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    addEventListener: (_t: string, f: () => void) => oyentes.add(f),
    removeEventListener: (_t: string, f: () => void) => oyentes.delete(f),
  };
  const dichos = (): EnunciadoFalso[] => todos.filter((e) => e.text !== '');
  const ultimo = (): EnunciadoFalso => dichos().at(-1)!;
  return {
    sintesis,
    dichos,
    anunciarVoces: () => [...oyentes].forEach((f) => f()),
    /** El último enunciado empieza a sonar. */
    empezar: () => ultimo().onstart?.(),
    /** El último enunciado empieza (si no lo había hecho) y termina. */
    terminar: () => {
      const e = ultimo();
      e.onstart?.();
      e.onend?.();
    },
  };
}

export class FuenteFalsa {
  buffer: unknown = null;
  onended: (() => void) | null = null;
  readonly start = vi.fn();
  readonly stop = vi.fn();
  readonly connect = vi.fn();
  readonly disconnect = vi.fn();
  terminar(): void {
    this.onended?.();
  }
}

export class ContextoFalso {
  static creados: ContextoFalso[] = [];
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  readonly sampleRate = 44_100;
  readonly destination = {};
  readonly fuentes: FuenteFalsa[] = [];
  readonly resume = vi.fn(async () => {
    this.state = 'running';
  });
  readonly suspend = vi.fn(async () => {
    this.state = 'suspended';
  });
  readonly createBuffer = vi.fn(() => ({ silencio: true }));
  readonly createBufferSource = vi.fn(() => {
    const fuente = new FuenteFalsa();
    this.fuentes.push(fuente);
    return fuente;
  });
  readonly decodeAudioData = vi.fn(async (datos: ArrayBuffer & { texto?: string }) => ({ texto: datos.texto }));
  constructor() {
    ContextoFalso.creados.push(this);
  }
  /** Fuentes con audio (sin el silencio del desbloqueo). */
  audios(): FuenteFalsa[] {
    return this.fuentes.filter((f) => !(f.buffer as { silencio?: boolean } | null)?.silencio);
  }
}

export interface LlamadaVoz {
  readonly url: string;
  readonly init: RequestInit;
  readonly texto: string | null;
}

/** Respuesta mínima de `fetch` (el cuerpo binario lleva el texto pedido para rastrearlo). */
export function respuestaVoz(status: number, cuerpo: unknown = null, cabeceras: Record<string, string> = {}, texto = '') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => cabeceras[k.toLowerCase()] ?? null },
    json: async () => {
      if (cuerpo === null) throw new SyntaxError('sin cuerpo');
      return cuerpo;
    },
    arrayBuffer: async () => Object.assign(new ArrayBuffer(8), { texto }),
  };
}

export const ESTADO_VOZ = { version: 1, disponible: true, voz: 'es_ES-carlfm-x_low', idioma: 'es-ES', max_caracteres: 300, velocidades: [0.75, 1, 1.25] };

/**
 * `fetch` falso de la API de voz: `GET /v1/voz` responde `ESTADO_VOZ`; cada `POST /v1/voz/audio` responde lo que diga
 * `audio` (por defecto, un WAV con el texto). Las peticiones pendientes se rechazan al abortarse.
 */
export function apiVozFalsa(audio: (llamada: LlamadaVoz) => unknown = (l) => respuestaVoz(200, null, {}, l.texto ?? '')) {
  const llamadas: LlamadaVoz[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const texto = init.body ? (JSON.parse(String(init.body)) as { texto: string }).texto : null;
    const llamada = { url, init, texto };
    llamadas.push(llamada);
    if (!url.includes('/v1/voz/audio')) return respuestaVoz(200, ESTADO_VOZ);
    const resultado = audio(llamada);
    if (resultado !== 'pendiente') return resultado;
    return new Promise((_, rechazar) => init.signal?.addEventListener('abort', () => rechazar(new DOMException('abortada', 'AbortError'))));
  });
  return { fetch, llamadas, audios: () => llamadas.filter((l) => l.texto !== null) };
}

/** Deja correr las promesas y temporizadores de 0 ms pendientes. */
export const vaciar = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
