import { DestroyRef, Injectable, InjectionToken, inject } from '@angular/core';

/**
 * Grabador de clips sobre el `MediaStream` vivo de la cámara. Mantiene un anillo continuo de trozos
 * (`MediaRecorder` con `timeslice` de 500 ms) con los últimos ~3.5 s; al disparar congela ese prefijo
 * (hasta 3 s) y sigue grabando hasta 20 s después del toque, cortando antes si el objetivo deja de
 * verse. El clip se ensambla como `Blob` y solo se entrega si pasa el gate de reproducibilidad
 * (`loadedmetadata` + `duration > 0` + `videoWidth > 0`); si no, devuelve un fallo humano y no cuenta.
 */

/** Un clip reproducible guardado solo en el dispositivo. `url` es un Object URL a revocar. */
export interface ClipLocal {
  readonly id: string;
  readonly blob: Blob;
  readonly url: string;
  readonly mime: string;
  readonly duracionS: number;
  readonly preRollS: number;
  readonly creadoEn: string;
}

export type CodigoFalloClip = 'no_reproducible' | 'sin_mime' | 'sin_stream';

/** Fallo al producir un clip: código y mensaje humano (nunca se presenta como éxito). */
export interface FalloClip {
  readonly codigo: CodigoFalloClip;
  readonly mensaje: string;
}

export type ResultadoClip = ClipLocal | FalloClip;

/** true si `resultado` es un fallo. */
export function esFalloClip(resultado: ResultadoClip): resultado is FalloClip {
  return 'codigo' in resultado;
}

/** Orden de preferencia de MIME para el contenedor del clip. */
export const MIMES_CLIP: readonly string[] = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];

export const MENSAJE_NO_REPRODUCIBLE = 'No pudimos completar la captura. Inténtalo de nuevo.';
export const MENSAJE_SIN_MIME = 'Este dispositivo no puede grabar clips. Probá con otro.';
export const MENSAJE_SIN_STREAM = 'Activá la cámara para grabar clips.';

/** Cadencia del anillo/trozos: 500 ms (`MediaRecorder` no garantiza cortes exactos). */
export const TROZO_MS = 500;
/** Ventana de pre-roll que se conserva en el anillo (7 trozos ≈ 3.5 s). */
export const CHUNKS_ANILLO = 7;
/** Tope de grabación posterior al toque. */
export const MAX_POST_S = 20;
/** Chequeos consecutivos sin objetivo visible antes de detener (~10 × 110 ms ≈ 1.1 s a 9 fps). */
export const PASADAS_SIN_VISION = 10;
export const INTERVALO_VISIBILIDAD_MS = 110;

export interface OpcionesClip {
  readonly preS?: number;
  readonly maxPostS?: number;
  /** Debe devolver false cuando el objetivo ya no está visible (se detiene tras N pasadas). */
  readonly seguirVisible?: () => boolean;
}

/** Elige el primer MIME soportado, o null si ninguno lo está. */
export function elegirMime(soporta: (mime: string) => boolean): string | null {
  return MIMES_CLIP.find((mime) => soporta(mime)) ?? null;
}

export type MedirReproducible = (blob: Blob) => Promise<boolean>;

/**
 * Gate de reproducibilidad: crea un `<video>` con `preload="metadata"`, espera `loadedmetadata` y exige
 * `duration > 0` y `videoWidth > 0`. Nunca lanza: cualquier error o falta de evento resuelve false.
 */
export function esReproducible(blob: Blob): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      resolve(false);
      return;
    }
    const video = document.createElement('video');
    let url: string | null = null;
    const terminar = (valor: boolean): void => {
      clearTimeout(temporizador);
      if (url) URL.revokeObjectURL(url);
      resolve(valor);
    };
    const temporizador = setTimeout(() => terminar(false), 4000);
    video.addEventListener('loadedmetadata', () => terminar(video.duration > 0 && video.videoWidth > 0));
    video.addEventListener('error', () => terminar(false));
    try {
      url = URL.createObjectURL(blob);
      video.preload = 'metadata';
      video.src = url;
    } catch {
      terminar(false);
    }
  });
}

export type CrearGrabador = (stream: MediaStream, opciones: MediaRecorderOptions) => MediaRecorder;
export type SoportaMime = (mime: string) => boolean;

/** Se doblan en las pruebas: `jsdom` no trae `MediaRecorder` ni el gate real de video. */
export const CREAR_MEDIARECORDER = new InjectionToken<CrearGrabador>('CREAR_MEDIARECORDER', {
  factory: () => (stream, opciones) => new MediaRecorder(stream, opciones),
});
export const SOPORTA_MIME = new InjectionToken<SoportaMime>('SOPORTA_MIME', {
  factory: () => (mime) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime),
});
export const MEDIR_REPRODUCIBLE = new InjectionToken<MedirReproducible>('MEDIR_REPRODUCIBLE', {
  factory: () => esReproducible,
});

function idClip(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `clip-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  }
}

/**
 * Grabador con anillo de pre-roll. Se provee por componente; al destruirse detiene el grabador (nunca
 * el `MediaStream`, que apaga `CamaraService`).
 */
@Injectable()
export class GrabadorClipService {
  private readonly crear = inject(CREAR_MEDIARECORDER);
  private readonly soporta = inject(SOPORTA_MIME);
  private readonly medir = inject(MEDIR_REPRODUCIBLE);

  private grabador: MediaRecorder | null = null;
  private mime: string | null = null;
  private anillo: Blob[] = [];
  private post: Blob[] | null = null;
  /**
   * Primer trozo del anillo: con `MediaRecorder` + `timeslice` solo el primer `dataavailable` trae el
   * segmento de inicialización del contenedor (cabecera WebM/MP4). Se conserva aparte porque el anillo
   * lo evicta a los ~3.5 s y sin él el Blob arranca a mitad de stream y no se puede reproducir.
   */
  private inicial: Blob | null = null;
  /** El ciudadano pidió cortar antes de tiempo (o la sesión terminó): `esperarFin` cierra en el próximo chequeo. */
  private corteSolicitado = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.detenerAnillo());
  }

  /** MIME elegido para el anillo (null si no empezó). */
  mimeElegido(): string | null {
    return this.mime;
  }

  /** Arranca el anillo continuo sobre `stream`. Devuelve false si ningún MIME está soportado. */
  iniciarAnillo(stream: MediaStream): boolean {
    this.detenerAnillo();
    const mime = elegirMime(this.soporta);
    if (!mime) {
      this.mime = null;
      return false;
    }
    this.mime = mime;
    this.anillo = [];
    this.inicial = null;
    this.corteSolicitado = false;
    try {
      const grabador = this.crear(stream, { mimeType: mime });
      grabador.ondataavailable = (evento: BlobEvent) => {
        if (evento.data && evento.data.size > 0) this.recibir(evento.data);
      };
      grabador.start(TROZO_MS);
      this.grabador = grabador;
      return true;
    } catch {
      this.grabador = null;
      this.mime = null;
      return false;
    }
  }

  /**
   * Dispara un clip: congela el pre-roll del anillo, sigue grabando y corta por tope de 20 s o por pérdida
   * de visibilidad. Solo emite `ClipLocal` si el Blob pasa el gate de reproducibilidad.
   */
  async dispararClip(opciones: OpcionesClip = {}): Promise<ResultadoClip> {
    if (!this.grabador || !this.mime) return { codigo: 'sin_stream', mensaje: MENSAJE_SIN_STREAM };
    this.corteSolicitado = false;
    const pre = this.anillo.slice();
    this.post = [];
    const maxPostMs = (opciones.maxPostS ?? MAX_POST_S) * 1000;
    const seguirVisible = opciones.seguirVisible ?? (() => true);
    await this.esperarFin(maxPostMs, seguirVisible);
    this.corteSolicitado = false;
    // El anillo se detuvo mientras grababa (p. ej. «Terminar vigilancia»): se abandona sin ensamblar parcial.
    if (!this.grabador) return { codigo: 'sin_stream', mensaje: MENSAJE_SIN_STREAM };
    const post = this.post ?? [];
    this.post = null;
    const chunksPre = Math.max(0, Math.round((opciones.preS ?? 3) / (TROZO_MS / 1000)));
    const preRoll = pre.slice(-chunksPre);
    const contenido = [...preRoll, ...post];
    // El init (primer trozo) se antepone si el anillo ya lo evictó: sin él el contenedor no arranca.
    const partes = this.inicial && preRoll[0] !== this.inicial ? [this.inicial, ...contenido] : contenido;
    const mime = this.mime;
    if (!contenido.length) return { codigo: 'no_reproducible', mensaje: MENSAJE_NO_REPRODUCIBLE };
    const blob = new Blob(partes, { type: mime });
    const reproducible = await this.medir(blob);
    if (!reproducible) return { codigo: 'no_reproducible', mensaje: MENSAJE_NO_REPRODUCIBLE };
    return {
      id: idClip(),
      blob,
      url: URL.createObjectURL(blob),
      mime,
      duracionS: contenido.length * (TROZO_MS / 1000),
      preRollS: preRoll.length * (TROZO_MS / 1000),
      creadoEn: new Date().toISOString(),
    };
  }

  /**
   * Pide cortar el clip en curso de forma anticipada: `esperarFin` cierra en el próximo chequeo y el ensamblado
   * sigue su curso (pre-roll + lo posterior). Sin clip en curso no hace nada.
   */
  cortarClip(): void {
    if (this.grabador) {
      // Vuelca el buffer pendiente (todavía sin `dataavailable`) antes de cerrar, para no perder el último tramo.
      try {
        this.grabador.requestData?.();
      } catch {
        /* sin datos pendientes que volcar */
      }
      this.corteSolicitado = true;
    }
  }

  /** Detiene el grabador del anillo sin tocar el `MediaStream`. */
  detenerAnillo(): void {
    const grabador = this.grabador;
    this.grabador = null;
    this.post = null;
    this.anillo = [];
    this.inicial = null;
    this.corteSolicitado = false;
    try {
      if (grabador && grabador.state !== 'inactive') grabador.stop();
    } catch {
      /* ya detenido */
    }
  }

  private recibir(trozo: Blob): void {
    if (this.inicial === null) this.inicial = trozo;
    this.anillo.push(trozo);
    while (this.anillo.length > CHUNKS_ANILLO) this.anillo.shift();
    if (this.post) this.post.push(trozo);
  }

  private esperarFin(maxPostMs: number, seguirVisible: () => boolean): Promise<void> {
    return new Promise<void>((resolve) => {
      const inicio = Date.now();
      let sinVision = 0;
      const terminar = (): void => {
        clearInterval(intervalo);
        resolve();
      };
      const intervalo = setInterval(() => {
        if (this.corteSolicitado || !this.grabador) {
          terminar();
          return;
        }
        if (Date.now() - inicio >= maxPostMs) {
          terminar();
          return;
        }
        if (seguirVisible()) {
          sinVision = 0;
          return;
        }
        sinVision += 1;
        if (sinVision >= PASADAS_SIN_VISION) terminar();
      }, INTERVALO_VISIBILIDAD_MS);
    });
  }
}
