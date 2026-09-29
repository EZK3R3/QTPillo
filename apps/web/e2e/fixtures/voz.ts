import type { Page, Route } from '@playwright/test';

/**
 * Lectura en voz alta sin voces ni red reales (DA-74, DA-75): dobles de la Web Speech API que registran lo que se dice
 * y la voz de QTPillo (`GET /v1/voz`, `POST /v1/voz/audio`) atendida con `page.route` con un WAV generado aquí. Ningún
 * texto sale de la máquina y ningún audio es real. Los usan `e2e/accesibilidad.spec.ts` (contra `ng serve`) y
 * `e2e/lector-voz.spec.ts` (gate de producción).
 */

/** Voz como la anuncia `speechSynthesis.getVoices()`. */
export interface VozSintetica {
  readonly name: string;
  readonly lang: string;
  readonly localService: boolean;
  readonly default: boolean;
  readonly voiceURI: string;
}

/** Voz local en español: la que elige `elegirVoz`. */
export const VOZ_LOCAL_ES: VozSintetica = { name: 'Voz sintética es-CO', lang: 'es-CO', localService: true, default: true, voiceURI: 'sintetica-es-co' };
/** Solo voces remotas: la voz del dispositivo no sirve. */
export const SOLO_VOCES_REMOTAS: readonly VozSintetica[] = [
  { name: 'Voz remota en español', lang: 'es-CO', localService: false, default: true, voiceURI: 'remota-es' },
  { name: 'Remote English voice', lang: 'en-US', localService: false, default: false, voiceURI: 'remota-en' },
];

/**
 * Antes de cargar: `speechSynthesis` y `SpeechSynthesisUtterance` dobles. Cada `speak()` con texto se guarda en
 * `window.__qxDicho` y dispara `start` y, tras `duracionMs`, `end` (salvo que se cancele antes). El enunciado mudo con
 * que la voz se desbloquea en el gesto (texto vacío) no cuenta.
 */
export async function simularSintesis(page: Page, voces: readonly VozSintetica[] = [VOZ_LOCAL_ES], duracionMs = 40): Promise<void> {
  await page.addInitScript(
    ({ voces, duracion }) => {
      type Oyente = ((evento: Event) => void) | null;
      const w = window as unknown as { __qxDicho: string[]; __qxEnunciados: number };
      w.__qxDicho = [];
      w.__qxEnunciados = 0;
      class Enunciado extends EventTarget {
        text: string;
        voice: unknown = null;
        lang = '';
        rate = 1;
        pitch = 1;
        volume = 1;
        onstart: Oyente = null;
        onend: Oyente = null;
        onerror: Oyente = null;
        onboundary: Oyente = null;
        onpause: Oyente = null;
        onresume: Oyente = null;
        onmark: Oyente = null;
        constructor(texto = '') {
          super();
          this.text = texto;
        }
      }
      let generacion = 0;
      const sintesis = {
        speaking: false,
        pending: false,
        paused: false,
        onvoiceschanged: null,
        getVoices: () => voces,
        speak(enunciado: Enunciado) {
          w.__qxEnunciados += 1;
          if (!enunciado.text) return;
          w.__qxDicho.push(enunciado.text);
          const propia = generacion;
          setTimeout(() => {
            if (propia !== generacion) return;
            enunciado.onstart?.(new Event('start'));
            setTimeout(() => {
              if (propia === generacion) enunciado.onend?.(new Event('end'));
            }, duracion);
          }, 5);
        },
        cancel() {
          generacion += 1;
        },
        pause: () => undefined,
        resume: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => true,
      };
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => sintesis });
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, writable: true, value: Enunciado });
    },
    { voces, duracion: duracionMs },
  );
}

/** Lo que la voz del dispositivo dijo hasta ahora, frase a frase. */
export function dicho(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __qxDicho?: string[] }).__qxDicho ?? []);
}

/** Texto visible normalizado (espacios colapsados), como lo compara la prueba con lo dicho. */
export const normalizar = (texto: string): string => texto.replace(/\s+/g, ' ').trim();

/** WAV PCM de 16 bits, mono, con `ms` de silencio: lo mínimo que `decodeAudioData` acepta como `audio/wav`. */
export function wavSilencio(ms = 200, frecuencia = 22_050): Buffer {
  const muestras = Math.max(1, Math.round((frecuencia * ms) / 1000));
  const datos = muestras * 2;
  const wav = Buffer.alloc(44 + datos);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + datos, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(frecuencia, 24);
  wav.writeUInt32LE(frecuencia * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(datos, 40);
  return wav;
}

/** `voz_estado.v1` de la API con la voz cargada. */
export const ESTADO_VOZ = { version: 1, disponible: true, voz: 'es_ES-carlfm-x_low', idioma: 'es-ES', max_caracteres: 300, velocidades: [0.75, 1, 1.25] };

const CORS = { 'Access-Control-Allow-Origin': '*' };

/** Lo que la web pidió a la voz de QTPillo. */
export interface RegistroVozQtpillo {
  estados: number;
  readonly audios: { readonly cuerpo: unknown; readonly tipo: string; readonly credenciales: boolean }[];
}

/**
 * Atiende la voz de QTPillo en cualquier origen (la API del build) con `page.route`, sin red: `GET /v1/voz` responde
 * `estado` y `POST /v1/voz/audio` un WAV de silencio con `Cache-Control: no-store` (o `problema` con su estado). Las
 * preflight CORS se contestan como la API.
 */
export async function simularVozQtpillo(
  page: Page,
  opciones: { readonly estado?: object; readonly problema?: { readonly status: number; readonly code: string } } = {},
): Promise<RegistroVozQtpillo> {
  const registro: RegistroVozQtpillo = { estados: 0, audios: [] };
  const wav = wavSilencio();
  await page.route(
    (url) => url.pathname === '/v1/voz' || url.pathname === '/v1/voz/audio',
    async (route: Route) => {
      const peticion = route.request();
      if (peticion.method() === 'OPTIONS') {
        return route.fulfill({
          status: 204,
          headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'accept, content-type' },
        });
      }
      if (new URL(peticion.url()).pathname === '/v1/voz') {
        registro.estados += 1;
        return route.fulfill({ status: 200, headers: { ...CORS, 'Cache-Control': 'no-store' }, contentType: 'application/json', body: JSON.stringify(opciones.estado ?? ESTADO_VOZ) });
      }
      const cabeceras = await peticion.allHeaders();
      registro.audios.push({
        cuerpo: JSON.parse(peticion.postData() ?? 'null') as unknown,
        tipo: cabeceras['content-type'] ?? '',
        credenciales: Boolean(cabeceras['authorization'] ?? cabeceras['cookie']),
      });
      if (opciones.problema) {
        return route.fulfill({
          status: opciones.problema.status,
          headers: CORS,
          contentType: 'application/problem+json',
          body: JSON.stringify({ type: 'about:blank', title: 'Voz', status: opciones.problema.status, code: opciones.problema.code }),
        });
      }
      return route.fulfill({ status: 200, headers: { ...CORS, 'Cache-Control': 'no-store' }, contentType: 'audio/wav', body: wav });
    },
  );
  return registro;
}

/**
 * Selecciona todo el texto de `selector` como lo haría la persona con el puntero: el foco sale del control que lo
 * tenía (pulsar sobre texto lo quita), se fija el rango y llega `pointerup`.
 */
export async function seleccionarTexto(page: Page, selector: string): Promise<string> {
  return page.evaluate((css) => {
    const elemento = document.querySelector(css);
    if (!elemento) throw new Error(`sin ${css}`);
    (document.activeElement as HTMLElement | null)?.blur?.();
    const seleccion = document.getSelection()!;
    seleccion.removeAllRanges();
    const rango = document.createRange();
    rango.selectNodeContents(elemento);
    seleccion.addRange(rango);
    elemento.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    return seleccion.toString();
  }, selector);
}
