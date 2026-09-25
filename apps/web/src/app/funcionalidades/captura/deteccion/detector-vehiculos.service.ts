import { DestroyRef, Injectable, InjectionToken, inject, signal } from '@angular/core';

import { CLASES_VEHICULO, normalizarDetecciones, suavizarCajas, type Deteccion, type EstadoDetector, type ResultadoCrudo } from './deteccion';

/** Rutas propias (mismo origen): el wasm se copia de node_modules en el build y el modelo lo baja descargar-detector.mjs. */
export const RUTA_WASM = '/mediapipe/wasm';
export const RUTA_MODELO = '/modelos/detector/efficientdet_lite0.tflite';
export const RUTA_ESTADO_MODELO = '/modelos/detector/estado.json';

/** Pasadas por segundo del detector: suficiente para seguir un vehículo sin quemar batería. */
export const FPS_DETECTOR = 9;
/**
 * Fracción máxima del hilo principal que puede ocupar la inferencia: si una pasada tarda `d` ms, la siguiente espera
 * al menos `d / CARGA_MAXIMA`. En un teléfono sin GPU (CPU, ~60-100 ms por pasada) baja solo a 3-5 fps y la
 * interfaz sigue respondiendo; con GPU (~28 ms) se queda en `FPS_DETECTOR`.
 */
export const CARGA_MAXIMA = 0.4;
export const UMBRAL_CONFIANZA = 0.4;
export const MAXIMO_DETECCIONES = 6;

/** `VIDEO` para el visor en vivo; `IMAGE` para una foto fija (galería de la captura, modo demo). */
export type ModoDetector = 'VIDEO' | 'IMAGE';

/** Imagen fija sobre la que corre una detección única. */
export type ImagenDetectable = HTMLImageElement | HTMLCanvasElement | ImageBitmap;

/** Lo que el servicio usa del `ObjectDetector` de MediaPipe (`detect` solo existe en modo `IMAGE`). */
export interface DetectorVideo {
  detectForVideo(video: HTMLVideoElement, marcaMs: number): ResultadoCrudo;
  detect?(imagen: ImagenDetectable): ResultadoCrudo;
  close(): void;
}

/** Crea el detector en el modo pedido (MediaPipe real o un doble en las pruebas). Lanza si no se puede. */
export type CrearDetector = (modo?: ModoDetector) => Promise<DetectorVideo>;

/**
 * Carga diferida de MediaPipe Tasks Vision: el `import()` dinámico deja el paquete (≈150 kB) en su propio chunk, fuera
 * del bundle inicial y del chunk de la captura; el wasm (≈11 MB) y el modelo (≈7 MB) se piden solo al abrir la captura
 * y solo si `estado.json` dice que el modelo está. Delegado GPU con WebGL por hardware y CPU con WebGL por software o sin WebGL (`delegadoPreferido`); si el elegido falla, el otro. Nada sale a la red externa: el
 * registrador de uso de MediaPipe se desactiva (`silenciarTelemetria`) y la CSP lo bloquearía igual.
 */
export const crearDetectorMediapipe: CrearDetector = async (modo: ModoDetector = 'VIDEO') => {
  const estado = await fetch(RUTA_ESTADO_MODELO, { cache: 'no-cache' }).then((r) => (r.ok ? (r.json() as Promise<{ disponible?: boolean }>) : null));
  if (!estado?.disponible) throw new Error('modelo_no_instalado');
  const { FilesetResolver, ObjectDetector } = await import('./mediapipe');
  const archivos = await FilesetResolver.forVisionTasks(RUTA_WASM);
  const crear = (delegate: 'GPU' | 'CPU') =>
    ObjectDetector.createFromOptions(archivos, {
      baseOptions: { modelAssetPath: RUTA_MODELO, delegate },
      runningMode: modo,
      categoryAllowlist: [...CLASES_VEHICULO],
      scoreThreshold: UMBRAL_CONFIANZA,
      maxResults: MAXIMO_DETECCIONES,
    });
  const preferido = delegadoPreferido();
  let detector: Awaited<ReturnType<typeof crear>>;
  try {
    detector = await crear(preferido);
  } catch {
    detector = await crear(preferido === 'GPU' ? 'CPU' : 'GPU');
  }
  silenciarTelemetria(detector);
  return detector;
};

/**
 * MediaPipe Tasks 1.0.1 crea con cada tarea un registrador de uso que cada 60 s y al cerrar envía estadísticas a
 * `odml.pa.googleapis.com` (verificado en el bundle y en Chromium). La CSP ya lo bloquea (ese origen no está en
 * `connect-src`), pero el bloqueo deja una violación en la consola. Aquí se desactiva en origen: se busca en la tarea
 * el registrador (objeto con `flush()`, cola `h` y emisor `m.send`) y se marca como fallido, que es el estado en que
 * el propio MediaPipe deja de encolar y de enviar. Devuelve cuántos desactivó (0 si otra versión cambia la forma: la
 * CSP sigue siendo la garantía). La versión del paquete está fijada con `--save-exact`.
 */
export function silenciarTelemetria(tarea: object, profundidad = 3): number {
  const vistos = new Set<object>();
  let desactivados = 0;
  const visitar = (valor: unknown, nivel: number): void => {
    if (!valor || typeof valor !== 'object' || vistos.has(valor) || nivel > profundidad) return;
    if (ArrayBuffer.isView(valor) || valor instanceof ArrayBuffer || (typeof Node !== 'undefined' && valor instanceof Node)) return;
    vistos.add(valor);
    const o = valor as Record<string, unknown>;
    const emisor = o['m'] as { send?: unknown } | null | undefined;
    if (typeof o['flush'] === 'function' && Array.isArray(o['h']) && typeof emisor?.send === 'function') {
      o['error'] = new Error('telemetria_desactivada');
      o['h'] = [];
      clearInterval(o['g'] as ReturnType<typeof setInterval>);
      o['g'] = undefined;
      desactivados++;
      return;
    }
    if (Array.isArray(valor)) return;
    for (const clave of Object.keys(o)) visitar(o[clave], nivel + 1);
  };
  visitar(tarea, 0);
  return desactivados;
}

/**
 * GPU si el navegador tiene WebGL por hardware; CPU (XNNPACK en wasm) si no hay WebGL o el renderizador es por
 * software (SwiftShader, llvmpipe): ahí el delegado GPU tarda segundos por fotograma y bloquea el hilo principal.
 */
export function delegadoPreferido(crearLienzo: () => HTMLCanvasElement = () => document.createElement('canvas')): 'GPU' | 'CPU' {
  try {
    const gl = crearLienzo().getContext('webgl2') ?? crearLienzo().getContext('webgl');
    if (!gl) return 'CPU';
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderizador = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(renderizador) ? 'CPU' : 'GPU';
  } catch {
    return 'CPU';
  }
}

export const CREAR_DETECTOR = new InjectionToken<CrearDetector>('CREAR_DETECTOR', { factory: () => crearDetectorMediapipe });

/**
 * Detector de vehículos en el dispositivo sobre el `<video>` del visor. Estado en una señal (`inactivo` → `cargando`
 * → `listo` | `no_disponible`), detecciones normalizadas 0..1 en coordenadas del FOTOGRAMA y suavizadas entre pasadas.
 * El bucle usa `requestVideoFrameCallback` (respaldo `requestAnimationFrame`) limitado a `FPS_DETECTOR`, se detiene con
 * la pestaña oculta y con `pausar()` (el visor lo pausa al disparar) y libera el detector al destruirse. Se provee por
 * componente, como la cámara. Sobre una foto fija (galería) `detectarImagen` crea el detector en modo `IMAGE` y hace
 * una sola pasada: la instancia de la galería nunca corre el bucle de vídeo.
 */
@Injectable()
export class DetectorVehiculosService {
  private readonly crear = inject(CREAR_DETECTOR);
  private readonly _estado = signal<EstadoDetector>('inactivo');
  private readonly _detecciones = signal<readonly Deteccion[]>([]);
  readonly estado = this._estado.asReadonly();
  readonly detecciones = this._detecciones.asReadonly();

  private detector: DetectorVideo | null = null;
  private carga: Promise<void> | null = null;
  private modo: ModoDetector = 'VIDEO';
  private video: HTMLVideoElement | null = null;
  private corriendo = false;
  private pausado = false;
  private turno: { tipo: 'cuadro' | 'animacion'; id: number } | null = null;
  private ultimaPasada = -Infinity;
  private intervaloMs = 1000 / FPS_DETECTOR;
  private ultimaMarca = 0;
  private destruido = false;
  private readonly alCambiarVisibilidad = () => this.programar();

  constructor() {
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    inject(DestroyRef).onDestroy(() => this.destruir());
  }

  /** Carga el detector una sola vez; nunca lanza: un fallo deja el estado en `no_disponible`. */
  cargar(): Promise<void> {
    this.carga ??= (async () => {
      this._estado.set('cargando');
      try {
        const detector = await this.crear(this.modo);
        if (this.destruido) {
          detector.close();
          return;
        }
        this.detector = detector;
        this._estado.set('listo');
        this.programar();
      } catch {
        this._estado.set('no_disponible');
      }
    })();
    return this.carga;
  }

  /** Empieza a detectar sobre `video` (carga el detector si hace falta). */
  iniciar(video: HTMLVideoElement): Promise<void> {
    this.video = video;
    this.corriendo = true;
    this.pausado = false;
    this.programar();
    return this.cargar();
  }

  /**
   * Una sola detección sobre una imagen fija (galería): la primera vez crea el detector en modo `IMAGE` y publica las
   * detecciones normalizadas al tamaño de la imagen, sin suavizado (no hay pasada previa). Nunca lanza: sin detector,
   * con un detector de vídeo o con un fallo deja la lista vacía y la selección manual sigue disponible.
   */
  async detectarImagen(imagen: ImagenDetectable, fotograma: { ancho: number; alto: number }): Promise<readonly Deteccion[]> {
    if (!this.carga) this.modo = 'IMAGE';
    await this.cargar();
    const detector = this.detector;
    if (this.destruido || !detector || typeof detector.detect !== 'function') {
      this._detecciones.set([]);
      return [];
    }
    try {
      const nuevas = normalizarDetecciones(detector.detect(imagen), fotograma, MAXIMO_DETECCIONES);
      this._detecciones.set(nuevas);
      return nuevas;
    } catch {
      this._detecciones.set([]);
      return [];
    }
  }

  /** Detiene el bucle sin liberar el detector (tras disparar o con el cupo de fotos lleno). */
  pausar(): void {
    this.pausado = true;
    this.cancelar();
    this._detecciones.set([]);
  }

  reanudar(): void {
    if (!this.pausado) return;
    this.pausado = false;
    this.programar();
  }

  private activo(): boolean {
    return this.corriendo && !this.pausado && !this.destruido && !!this.detector && !!this.video && document.visibilityState !== 'hidden';
  }

  private programar(): void {
    if (this.turno || !this.activo()) {
      if (!this.activo()) this.cancelar();
      return;
    }
    const video = this.video!;
    if (typeof video.requestVideoFrameCallback === 'function') {
      this.turno = { tipo: 'cuadro', id: video.requestVideoFrameCallback(() => this.pasada()) };
    } else {
      this.turno = { tipo: 'animacion', id: requestAnimationFrame(() => this.pasada()) };
    }
  }

  private cancelar(): void {
    const turno = this.turno;
    this.turno = null;
    if (!turno) return;
    if (turno.tipo === 'cuadro') this.video?.cancelVideoFrameCallback(turno.id);
    else cancelAnimationFrame(turno.id);
  }

  /** Una pasada del bucle: detecta si toca (límite de fps y vídeo con datos) y vuelve a programarse. */
  private pasada(): void {
    this.turno = null;
    if (!this.activo()) return;
    const video = this.video!;
    const ahora = performance.now();
    if (ahora - this.ultimaPasada >= this.intervaloMs && video.readyState >= 2 && video.videoWidth > 0) {
      this.ultimaPasada = ahora;
      // MediaPipe exige marcas estrictamente crecientes en modo VIDEO.
      const marca = Math.max(Math.round(ahora), this.ultimaMarca + 1);
      this.ultimaMarca = marca;
      try {
        const crudo = this.detector!.detectForVideo(video, marca);
        const nuevas = normalizarDetecciones(crudo, { ancho: video.videoWidth, alto: video.videoHeight }, MAXIMO_DETECCIONES);
        this._detecciones.set(suavizarCajas(this._detecciones(), nuevas));
        this.intervaloMs = Math.max(1000 / FPS_DETECTOR, (performance.now() - ahora) / CARGA_MAXIMA);
      } catch {
        // Un fotograma fallido (contexto GPU perdido, vídeo sin datos) no apaga el detector.
      }
    }
    this.programar();
  }

  private destruir(): void {
    this.destruido = true;
    this.corriendo = false;
    this.cancelar();
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
    try {
      this.detector?.close();
    } catch {
      /* ya liberado */
    }
    this.detector = null;
    this._detecciones.set([]);
  }
}
