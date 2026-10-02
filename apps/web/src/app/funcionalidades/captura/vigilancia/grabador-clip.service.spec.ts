import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CREAR_MEDIARECORDER,
  GrabadorClipService,
  MEDIR_REPRODUCIBLE,
  MENSAJE_NO_REPRODUCIBLE,
  MENSAJE_SIN_MIME,
  MENSAJE_SIN_STREAM,
  MENSAJE_SIN_TROZOS,
  MIMES_CLIP,
  PASADAS_SIN_VISION,
  SOPORTA_MIME,
  TROZO_MS,
  elegirMime,
  esFalloClip,
  esReproducible,
  type MedirReproducible,
} from './grabador-clip.service';

/**
 * P1 — Spike del buffer de vigilancia (CA-captura-local-clip, tarea 1).
 *
 * Informe de viabilidad (matriz cubierta [DEFAULT: Chrome Android 14 + Safari iOS 17]):
 * - Qué se probó aquí: la lógica del anillo de `MediaRecorder` (timeslice 500 ms, anillo de 7 trozos),
 *   el ensamblado de prefijo (últimos ~3 s) + grabación posterior, la elección de MIME con respaldo
 *   ordenado (`MediaRecorder.isTypeSupported`) y el gate de reproducibilidad (`loadedmetadata`,
 *   `duration > 0`, `videoWidth > 0`).
 * - Veredicto: VIABLE en la lógica. El ensamblado produce un `Blob` tipado con el MIME elegido y tamaño
 *   igual a la suma de sus trozos; el gate rechaza correctamente lo que no carga metadatos.
 * - Falta para cerrar el spike en dispositivo real: correr la misma secuencia con `MediaRecorder` real
 *   en Chrome Android 14 (webm/vp9) y Safari iOS 17 (mp4), con cámara trasera, y confirmar que el clip
 *   resultante se reproduce en el propio dispositivo. `MediaRecorder` no garantiza cortes exactos por
 *   `timeslice` (Engram #7679), por eso los asserts del pre-roll toleran ±1 trozo.
 * - Este spec no simula éxito: la reproducción productiva real es manual en dispositivo.
 */

/** Doble de `MediaRecorder`: cola programable de trozos y `state`/`start`/`stop`/`pause`/`resume` mínimos. */
class GrabadorFalso {
  ondataavailable: ((evento: { data: Blob }) => void) | null = null;
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  timeslice: number | undefined;
  /** Sin definir por defecto: `volcar()` resuelve al instante. Se asigna en las pruebas de cierre asíncrono. */
  requestData?: () => void;

  constructor(
    readonly stream: unknown,
    readonly opciones: MediaRecorderOptions,
  ) {}

  start(timeslice?: number): void {
    this.timeslice = timeslice;
    this.state = 'recording';
  }

  stop(): void {
    this.state = 'inactive';
  }

  pause(): void {
    if (this.state === 'recording') this.state = 'paused';
  }

  resume(): void {
    if (this.state === 'paused') this.state = 'recording';
  }

  emitir(blob: Blob): void {
    this.ondataavailable?.({ data: blob });
  }
}

interface Dobles {
  readonly servicio: GrabadorClipService;
  readonly grabadores: GrabadorFalso[];
}

const BLOBS: string[] = [];
let crearOriginal: typeof URL.createObjectURL;
let revocarOriginal: typeof URL.revokeObjectURL;

function montar(opciones: { mimes?: readonly string[]; reproducible?: MedirReproducible } = {}): Dobles {
  const grabadores: GrabadorFalso[] = [];
  const soporta = (mime: string) => (opciones.mimes ?? MIMES_CLIP).includes(mime);
  TestBed.configureTestingModule({
    providers: [
      GrabadorClipService,
      { provide: SOPORTA_MIME, useValue: soporta },
      {
        provide: CREAR_MEDIARECORDER,
        useValue: (stream: MediaStream, o: MediaRecorderOptions) => {
          const grabador = new GrabadorFalso(stream, o);
          grabadores.push(grabador);
          return grabador as unknown as MediaRecorder;
        },
      },
      { provide: MEDIR_REPRODUCIBLE, useValue: opciones.reproducible ?? (async () => true) },
    ],
  });
  return { servicio: TestBed.inject(GrabadorClipService), grabadores };
}

/** Trozo de 100 bytes con el MIME dado, como los produce `MediaRecorder` en producción. */
function trozo(mime: string, marca: string): Blob {
  return new Blob([marca.padEnd(100, '.')], { type: mime });
}

function streamFalso(): MediaStream {
  return {} as MediaStream;
}

describe('P1 buffer', () => {
  beforeEach(() => {
    BLOBS.length = 0;
    crearOriginal = URL.createObjectURL;
    revocarOriginal = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => {
        const url = `blob:clip-${BLOBS.length}`;
        BLOBS.push(url);
        return url;
      }),
    });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: crearOriginal });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocarOriginal });
  });

  it('ensambla los últimos 3 s de pre-roll más lo posterior al toque', async () => {
    vi.useFakeTimers();
    const { servicio, grabadores } = montar();
    expect(servicio.iniciarAnillo(streamFalso())).toBe(true);
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    expect(mime).toBe(MIMES_CLIP[0]);
    expect(grabador.timeslice).toBe(TROZO_MS);

    // 5 s de anillo (10 trozos de 500 ms): el anillo conserva solo los últimos.
    for (let i = 0; i < 10; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));

    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    // 10 s posteriores al toque (20 trozos), luego vence el tope de 20 s.
    for (let i = 0; i < 20; i += 1) grabador.emitir(trozo(mime, `post-${i}`));
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    vi.useRealTimers();

    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    expect(resultado.mime).toBe(mime);
    expect(resultado.preRollS).toBeCloseTo(3, 1);
    // Duración por reloj de pared: pre-roll (3 s) + lo que corrió el clip hasta el tope (≈20 s), no por trozos.
    expect(resultado.duracionS).toBeCloseTo(23, 0);
    expect(resultado.url.startsWith('blob:')).toBe(true);
  });

  it('la costura productiva conserva el tipo y el tamaño reales del Blob', async () => {
    vi.useFakeTimers();
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    for (let i = 0; i < 8; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    for (let i = 0; i < 4; i += 1) grabador.emitir(trozo(mime, `post-${i}`));
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    vi.useRealTimers();
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    expect(resultado.blob.type).toBe(mime);
    // 6 trozos de pre-roll + 4 de post + el init de `pre-0` (ya evictado del anillo), 100 bytes cada uno.
    expect(resultado.blob.size).toBe(11 * 100);
  });

  it('preserva el trozo de inicialización del contenedor aunque el anillo lo haya evictado', async () => {
    vi.useFakeTimers();
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    // El primer dataavailable trae la cabecera; luego el anillo (7 trozos) lo descarta.
    grabador.emitir(trozo(mime, 'INIT'));
    for (let i = 0; i < 7; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    grabador.emitir(trozo(mime, 'post-0'));
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    vi.useRealTimers();
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    const texto = await resultado.blob.text();
    expect(texto.startsWith('INIT')).toBe(true);
    // El init no cuenta para el pre-roll: 6 trozos de pre-roll (3 s), sin sumar el trozo de cabecera.
    expect(resultado.preRollS).toBeCloseTo(3, 1);
  });

  it('elige el siguiente MIME de la lista cuando el preferido no está soportado', () => {
    expect(elegirMime((mime) => mime === MIMES_CLIP[0])).toBe(MIMES_CLIP[0]);
    expect(elegirMime((mime) => mime === 'video/webm')).toBe('video/webm');
    expect(elegirMime((mime) => mime === 'video/mp4')).toBe('video/mp4');
    expect(elegirMime(() => false)).toBeNull();
  });

  it('sin ningún MIME soportado no arranca el anillo y avisa en humano', () => {
    const { servicio } = montar({ mimes: [] });
    expect(servicio.iniciarAnillo(streamFalso())).toBe(false);
    expect(servicio.mimeElegido()).toBeNull();
    expect(MENSAJE_SIN_MIME).toContain('no puede grabar clips');
  });

  it('el gate exige duración y ancho > 0 (simulación del evento en jsdom)', async () => {
    const video = document.createElement('video');
    const crear = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => (tag === 'video' ? video : crear(tag)));
    Object.defineProperty(video, 'duration', { configurable: true, value: 3.2 });
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 });
    const promesa = esReproducible(new Blob(['x'], { type: 'video/webm' }));
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(await promesa).toBe(true);
    spy.mockRestore();
  });

  it('el gate rechaza un Blob con duración cero', async () => {
    const video = document.createElement('video');
    const crear = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => (tag === 'video' ? video : crear(tag)));
    Object.defineProperty(video, 'duration', { configurable: true, value: 0 });
    Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 });
    const promesa = esReproducible(new Blob(['x'], { type: 'video/webm' }));
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(await promesa).toBe(false);
    spy.mockRestore();
  });
});

describe('GrabadorClipService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    crearOriginal = URL.createObjectURL;
    revocarOriginal = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:clip') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: crearOriginal });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revocarOriginal });
  });

  it('detiene el post al perder visibilidad y conserva el parcial si es reproducible', async () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    for (let i = 0; i < 8; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    let visible = true;
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => visible });
    grabador.emitir(trozo(mime, 'post-0'));
    vi.advanceTimersByTime(2000);
    visible = false;
    vi.advanceTimersByTime(PASADAS_SIN_VISION * 110 + 200);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    // Parcial corto: pre-roll (3 s) + lo poco posterior a la pérdida (muy por debajo del tope).
    expect(resultado.duracionS).toBeLessThan(8);
  });

  it('no emite ClipLocal y devuelve fallo humano si el Blob no es reproducible', async () => {
    const { servicio, grabadores } = montar({ reproducible: async () => false });
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    for (let i = 0; i < 8; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    const promesa = servicio.dispararClip({ maxPostS: 20, seguirVisible: () => true });
    grabador.emitir(trozo(mime, 'post-0'));
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(true);
    if (!esFalloClip(resultado)) return;
    expect(resultado.codigo).toBe('no_reproducible');
    expect(resultado.mensaje).toBe(MENSAJE_NO_REPRODUCIBLE);
  });

  it('sin anillo devuelve fallo sin_stream', async () => {
    const { servicio } = montar();
    const resultado = await servicio.dispararClip();
    expect(esFalloClip(resultado)).toBe(true);
    if (!esFalloClip(resultado)) return;
    expect(resultado.codigo).toBe('sin_stream');
    expect(resultado.mensaje).toBe(MENSAJE_SIN_STREAM);
  });

  it('sin trozos en el anillo devuelve un fallo «sin_trozos» distinto del gate', async () => {
    const { servicio } = montar();
    servicio.iniciarAnillo(streamFalso());
    const promesa = servicio.dispararClip({ maxPostS: 20, seguirVisible: () => true });
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(true);
    if (!esFalloClip(resultado)) return;
    expect(resultado.codigo).toBe('sin_trozos');
    expect(resultado.mensaje).toBe(MENSAJE_SIN_TROZOS);
    expect(resultado.mensaje).not.toBe(MENSAJE_NO_REPRODUCIBLE);
  });

  it('detenerAnillo apaga el MediaRecorder sin tocar el stream', () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    expect(grabador.state).toBe('recording');
    servicio.detenerAnillo();
    expect(grabador.state).toBe('inactive');
  });

  it('cortarClip cierra antes del tope de 20 s y conserva el clip reproducible', async () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    for (let i = 0; i < 8; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    grabador.emitir(trozo(mime, 'post-0'));
    vi.advanceTimersByTime(1000);
    servicio.cortarClip();
    vi.advanceTimersByTime(200);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    // Parcial corto: pre-roll (3 s) + 1 trozo posterior; muy por debajo del tope de 20 s.
    expect(resultado.duracionS).toBeLessThan(6);
  });

  it('cortarClip sin clip en curso no corta el clip siguiente', async () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    servicio.cortarClip();
    for (let i = 0; i < 8; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    for (let i = 0; i < 40; i += 1) grabador.emitir(trozo(mime, `post-${i}`));
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    expect(resultado.duracionS).toBeGreaterThan(20);
  });

  it('detenerAnillo durante el clip descarta el parcial sin agregarlo', async () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    for (let i = 0; i < 8; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    vi.advanceTimersByTime(1000);
    servicio.detenerAnillo();
    vi.advanceTimersByTime(200);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(true);
    if (!esFalloClip(resultado)) return;
    expect(resultado.codigo).toBe('sin_stream');
  });

  it('el toque antes del primer dataavailable no duplica el trozo de inicialización', async () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    // Sin trozos en el anillo: el primer `dataavailable` (el init) llega recién después del toque.
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    grabador.emitir(trozo(mime, 'INIT'));
    grabador.emitir(trozo(mime, 'post-0'));
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    const texto = await resultado.blob.text();
    expect((texto.match(/INIT/g) ?? []).length).toBe(1);
    expect(resultado.blob.size).toBe(2 * 100);
  });

  it('al cortar espera el dataavailable solicitado antes de ensamblar', async () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    const mime = servicio.mimeElegido()!;
    for (let i = 0; i < 8; i += 1) grabador.emitir(trozo(mime, `pre-${i}`));
    let volcado = false;
    grabador.requestData = () => {
      volcado = true;
      setTimeout(() => grabador.emitir(trozo(mime, 'final')), 50);
    };
    const promesa = servicio.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    await vi.advanceTimersByTimeAsync(1000);
    servicio.cortarClip();
    // El corte cierra `esperarFin` en el próximo chequeo y pide el volcado, que aún no llegó.
    await vi.advanceTimersByTimeAsync(110);
    expect(volcado).toBe(true);
    let resuelto = false;
    void promesa.then(() => {
      resuelto = true;
    });
    await Promise.resolve();
    expect(resuelto).toBe(false);
    // Llega el `dataavailable` del volcado: el tramo final entra en el clip.
    await vi.advanceTimersByTimeAsync(60);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    const texto = await resultado.blob.text();
    expect(texto.endsWith('final'.padEnd(100, '.'))).toBe(true);
  });

  it('pausarAnillo y reanudarAnillo pausan y reanudan el MediaRecorder sin tocar el anillo', () => {
    const { servicio, grabadores } = montar();
    servicio.iniciarAnillo(streamFalso());
    const grabador = grabadores[0]!;
    servicio.pausarAnillo();
    expect(grabador.state).toBe('paused');
    servicio.reanudarAnillo();
    expect(grabador.state).toBe('recording');
    // Sin anillo no lanza ni cambia nada.
    servicio.detenerAnillo();
    expect(() => servicio.pausarAnillo()).not.toThrow();
    expect(() => servicio.reanudarAnillo()).not.toThrow();
  });
});
