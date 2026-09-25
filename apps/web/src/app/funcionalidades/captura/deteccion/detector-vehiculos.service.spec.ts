import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import type { ResultadoCrudo } from './deteccion';
import { CREAR_DETECTOR, DetectorVehiculosService, crearDetectorMediapipe, delegadoPreferido, silenciarTelemetria, type DetectorVideo } from './detector-vehiculos.service';

/** T11 — detector en el dispositivo: carga diferida, respaldo sin modelo, bucle limitado y liberación. */

const RESULTADO: ResultadoCrudo = {
  detections: [{ categories: [{ categoryName: 'car', score: 0.87 }], boundingBox: { originX: 320, originY: 180, width: 640, height: 360 } }],
};

function detectorFalso(resultado: ResultadoCrudo = RESULTADO) {
  return { detectForVideo: vi.fn(() => resultado), close: vi.fn() } satisfies DetectorVideo;
}

/** Vídeo con requestVideoFrameCallback manual: `cuadro()` entrega el siguiente fotograma. */
function videoFalso() {
  let pendiente: (() => void) | null = null;
  const video = document.createElement('video');
  Object.defineProperties(video, {
    readyState: { value: 4 },
    videoWidth: { value: 1280 },
    videoHeight: { value: 720 },
    requestVideoFrameCallback: {
      value: vi.fn((cb: () => void) => {
        pendiente = cb;
        return 7;
      }),
    },
    cancelVideoFrameCallback: { value: vi.fn(() => (pendiente = null)) },
  });
  return {
    video,
    cuadro: () => {
      const cb = pendiente;
      pendiente = null;
      cb?.();
    },
    pendiente: () => pendiente !== null,
  };
}

function crear(fabrica: () => Promise<DetectorVideo>) {
  TestBed.configureTestingModule({ providers: [DetectorVehiculosService, { provide: CREAR_DETECTOR, useValue: fabrica }] });
  return TestBed.inject(DetectorVehiculosService);
}

describe('DetectorVehiculosService', () => {
  afterEach(() => vi.restoreAllMocks());

  it('empieza inactivo y una carga fallida lo deja no_disponible sin lanzar', async () => {
    const servicio = crear(async () => {
      throw new Error('wasm bloqueado');
    });
    expect(servicio.estado()).toBe('inactivo');
    const { video } = videoFalso();
    await expect(servicio.iniciar(video)).resolves.toBeUndefined();
    expect(servicio.estado()).toBe('no_disponible');
    expect(servicio.detecciones()).toEqual([]);
  });

  it('carga una sola vez aunque se llame varias veces', async () => {
    const fabrica = vi.fn(async () => detectorFalso());
    const servicio = crear(fabrica);
    await Promise.all([servicio.cargar(), servicio.cargar()]);
    expect(fabrica).toHaveBeenCalledTimes(1);
    expect(servicio.estado()).toBe('listo');
  });

  it('detecta en cada fotograma del vídeo, normaliza al fotograma y respeta el límite de fps', async () => {
    const detector = detectorFalso();
    const servicio = crear(async () => detector);
    const v = videoFalso();
    let ahora = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => ahora);
    await servicio.iniciar(v.video);
    v.cuadro();
    expect(detector.detectForVideo).toHaveBeenCalledTimes(1);
    expect(servicio.detecciones()).toEqual([{ bbox: [0.25, 0.25, 0.5, 0.5], clase: 'car', confianza: 0.87 }]);
    ahora += 30; // antes de 1/9 s: no detecta, pero sigue programado
    v.cuadro();
    expect(detector.detectForVideo).toHaveBeenCalledTimes(1);
    expect(v.pendiente()).toBe(true);
    ahora += 100;
    v.cuadro();
    expect(detector.detectForVideo).toHaveBeenCalledTimes(2);
    const [, marca1] = detector.detectForVideo.mock.calls[0] as unknown as [HTMLVideoElement, number];
    const [, marca2] = detector.detectForVideo.mock.calls[1] as unknown as [HTMLVideoElement, number];
    expect(marca2).toBeGreaterThan(marca1);
  });

  it('se adapta a un dispositivo lento: si una pasada tarda 200 ms, la siguiente espera 500 ms (40 % del hilo)', async () => {
    let ahora = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => ahora);
    const detector = detectorFalso();
    detector.detectForVideo.mockImplementation(() => {
      ahora += 200;
      return RESULTADO;
    });
    const servicio = crear(async () => detector);
    const v = videoFalso();
    await servicio.iniciar(v.video);
    v.cuadro(); // pasada en t=1000, termina en 1200
    ahora = 1000 + 400;
    v.cuadro();
    expect(detector.detectForVideo).toHaveBeenCalledTimes(1);
    ahora = 1000 + 500;
    v.cuadro();
    expect(detector.detectForVideo).toHaveBeenCalledTimes(2);
  });

  it('pausar detiene el bucle y vacía las cajas; reanudar lo retoma', async () => {
    const detector = detectorFalso();
    const servicio = crear(async () => detector);
    const v = videoFalso();
    await servicio.iniciar(v.video);
    v.cuadro();
    servicio.pausar();
    expect(servicio.detecciones()).toEqual([]);
    expect(v.pendiente()).toBe(false);
    servicio.reanudar();
    expect(v.pendiente()).toBe(true);
  });

  it('con la pestaña oculta no programa fotogramas', async () => {
    const servicio = crear(async () => detectorFalso());
    const v = videoFalso();
    let estado: DocumentVisibilityState = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
    try {
      await servicio.iniciar(v.video);
      expect(v.pendiente()).toBe(false);
      estado = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(v.pendiente()).toBe(true);
    } finally {
      delete (document as unknown as Record<string, unknown>)['visibilityState'];
    }
  });

  it('un fotograma que falla no apaga el detector', async () => {
    const detector = detectorFalso();
    detector.detectForVideo.mockImplementationOnce(() => {
      throw new Error('contexto perdido');
    });
    const servicio = crear(async () => detector);
    const v = videoFalso();
    await servicio.iniciar(v.video);
    v.cuadro();
    expect(servicio.estado()).toBe('listo');
    expect(v.pendiente()).toBe(true);
  });

  it('sin requestVideoFrameCallback usa requestAnimationFrame', async () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 3);
    const servicio = crear(async () => detectorFalso());
    const video = document.createElement('video');
    Object.defineProperty(video, 'requestVideoFrameCallback', { value: undefined });
    await servicio.iniciar(video);
    expect(raf).toHaveBeenCalled();
  });

  it('al destruirse libera el detector (close) y deja de escuchar la visibilidad', async () => {
    const detector = detectorFalso();
    const servicio = crear(async () => detector);
    const quitar = vi.spyOn(document, 'removeEventListener');
    await servicio.cargar();
    TestBed.resetTestingModule();
    expect(detector.close).toHaveBeenCalledTimes(1);
    expect(quitar).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });

  it('imagen fija (galería): crea el detector en modo IMAGE, hace una sola pasada y normaliza al tamaño de la imagen', async () => {
    const detector = { ...detectorFalso(), detect: vi.fn(() => RESULTADO) } satisfies DetectorVideo;
    const fabrica = vi.fn(async (_modo?: string) => detector);
    const servicio = crear(fabrica);
    const imagen = document.createElement('img');
    const detecciones = await servicio.detectarImagen(imagen, { ancho: 1280, alto: 720 });
    expect(fabrica).toHaveBeenCalledWith('IMAGE');
    expect(detector.detect).toHaveBeenCalledTimes(1);
    expect(detector.detect).toHaveBeenCalledWith(imagen);
    expect(detector.detectForVideo).not.toHaveBeenCalled();
    expect(detecciones).toEqual([{ bbox: [0.25, 0.25, 0.5, 0.5], clase: 'car', confianza: 0.87 }]);
    expect(servicio.detecciones()).toEqual(detecciones);
    expect(servicio.estado()).toBe('listo');
  });

  it('imagen fija sin detector, con detector de vídeo o con un fallo: lista vacía, sin lanzar', async () => {
    const sinModelo = crear(async () => {
      throw new Error('modelo_no_instalado');
    });
    await expect(sinModelo.detectarImagen(document.createElement('img'), { ancho: 10, alto: 10 })).resolves.toEqual([]);
    expect(sinModelo.estado()).toBe('no_disponible');
    TestBed.resetTestingModule();

    const deVideo = crear(async () => detectorFalso());
    await deVideo.cargar();
    await expect(deVideo.detectarImagen(document.createElement('img'), { ancho: 10, alto: 10 })).resolves.toEqual([]);
    TestBed.resetTestingModule();

    const falla = crear(async () => ({
      ...detectorFalso(),
      detect: vi.fn(() => {
        throw new Error('contexto perdido');
      }),
    }));
    await expect(falla.detectarImagen(document.createElement('img'), { ancho: 10, alto: 10 })).resolves.toEqual([]);
    expect(falla.detecciones()).toEqual([]);
  });
});

describe('crearDetectorMediapipe', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sin modelo instalado (estado.json no disponible o ausente) falla antes de cargar el wasm', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ disponible: false }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await expect(crearDetectorMediapipe()).rejects.toThrow('modelo_no_instalado');
    expect(fetch).toHaveBeenCalledWith('/modelos/detector/estado.json', { cache: 'no-cache' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('No encontrado', { status: 404 })));
    await expect(crearDetectorMediapipe()).rejects.toThrow('modelo_no_instalado');
  });
});

describe('silenciarTelemetria', () => {
  /** Forma del registrador de uso de MediaPipe 1.0.1 (tarea.m = estadísticas, tarea.m.l = registrador). */
  function tareaConRegistrador() {
    const send = vi.fn();
    const g = setInterval(() => undefined, 60_000);
    const registrador: Record<string, unknown> = { h: [{}], m: { send }, j: 'clave', g, flush: vi.fn() };
    const tarea = { g: { finishProcessing: vi.fn() }, m: { l: registrador, h: new Map() }, lienzo: new Uint8Array(4) };
    return { tarea, registrador, send };
  }

  it('marca el registrador como fallido, vacía su cola y detiene su intervalo', () => {
    const { tarea, registrador } = tareaConRegistrador();
    const limpiar = vi.spyOn(globalThis, 'clearInterval');
    expect(silenciarTelemetria(tarea)).toBe(1);
    expect(registrador['error']).toBeInstanceOf(Error);
    expect(registrador['h']).toEqual([]);
    expect(registrador['g']).toBeUndefined();
    expect(limpiar).toHaveBeenCalled();
  });

  it('sin registrador reconocible no toca nada y devuelve 0; tolera ciclos', () => {
    const ciclo: Record<string, unknown> = { flush: () => undefined, h: 'no es cola' };
    ciclo['yo'] = ciclo;
    expect(silenciarTelemetria({ a: ciclo, b: [1, 2], c: null })).toBe(0);
    expect(ciclo['error']).toBeUndefined();
  });
});

describe('delegadoPreferido', () => {
  const lienzo = (renderizador: string | null) => () =>
    ({
      getContext: () =>
        renderizador === null
          ? null
          : { RENDERER: 1, getExtension: (n: string) => (n === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 2 } : null), getParameter: () => renderizador },
    }) as unknown as HTMLCanvasElement;

  it('GPU con WebGL por hardware; CPU sin WebGL o con renderizador por software', () => {
    expect(delegadoPreferido(lienzo('ANGLE (NVIDIA GeForce RTX 3060 Direct3D11)'))).toBe('GPU');
    expect(delegadoPreferido(lienzo('Adreno (TM) 740'))).toBe('GPU');
    expect(delegadoPreferido(lienzo('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'))).toBe('CPU');
    expect(delegadoPreferido(lienzo('llvmpipe (LLVM 15.0.7, 256 bits)'))).toBe('CPU');
    expect(delegadoPreferido(lienzo(null))).toBe('CPU');
    expect(delegadoPreferido(() => { throw new Error('sin DOM'); })).toBe('CPU');
  });
});
