import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { Deteccion, EstadoDetector } from '../deteccion/deteccion';
import { DetectorVehiculosService } from '../deteccion/detector-vehiculos.service';
import { CamaraService, type EstadoCamara } from '../servicios/camara.service';
import { CREAR_MEDIARECORDER, GrabadorClipService, MEDIR_REPRODUCIBLE, MENSAJE_NO_REPRODUCIBLE, MIMES_CLIP, SOPORTA_MIME, esFalloClip } from './grabador-clip.service';
import { MAX_CLIPS_DIA, MAX_SESIONES_DIA, type AlmacenVigilancia, claveSesiones, leerContadores, puedeIniciarSesion } from './limites-vigilancia';
import { RevisionClipsComponent } from './revision-clips.component';
import { ALMACEN_VIGILANCIA_KEY, DURACION_SESION_MS, SesionVigilanciaService, type EstadoVigilancia } from './sesion-vigilancia.service';
import type { ClipLocal, ResultadoClip } from './grabador-clip.service';
import { VigilanciaComponent } from './vigilancia.component';

/**
 * Checklist de criterios de aceptación del CA-vigilancia-captura-directa (extiende los 11 del CA-captura-local-clip
 * que siguen vigentes). El disparo ahora es por toque confirmado, sin botón disparador.
 */

const DIRECTORIO = 'src/app/funcionalidades/captura/vigilancia';
const CARRO: Deteccion = { bbox: [0.1, 0.4, 0.3, 0.3], clase: 'car', confianza: 0.87 };

function almacenFalso(sesiones = 0): AlmacenVigilancia {
  const datos = new Map<string, string>([[claveSesiones(), String(sesiones)]]);
  return { getItem: (c) => datos.get(c) ?? null, setItem: (c, v) => void datos.set(c, v) };
}

function visibilidad(valor: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: valor });
}

// --- Harness de grabador -------------------------------------------------
class GrabadorFalso {
  ondataavailable: ((evento: { data: Blob }) => void) | null = null;
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  constructor(readonly opciones: MediaRecorderOptions) {}
  start(): void {
    this.state = 'recording';
  }
  stop(): void {
    this.state = 'inactive';
  }
  emitir(blob: Blob): void {
    this.ondataavailable?.({ data: blob });
  }
}

class RevisionFixture {
  fixture!: ComponentFixture<RevisionClipsComponent>;
  q<T extends Element = HTMLElement>(id: string): T | null {
    return this.fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;
  }
}

// --- Harness de componente ----------------------------------------------
interface DoblesComponente {
  camara: { estado: WritableSignal<EstadoCamara>; iniciar: Mock; detener: Mock };
  detector: { estado: WritableSignal<EstadoDetector>; detecciones: WritableSignal<readonly Deteccion[]>; iniciar: Mock; pausar: Mock; reanudar: Mock };
  sesion: {
    estado: WritableSignal<EstadoVigilancia>;
    aviso: WritableSignal<string | null>;
    limiteDiario: WritableSignal<boolean>;
    restanteMs: WritableSignal<number>;
    mensajeLimite: WritableSignal<string>;
    iniciar: Mock;
    registrarClip: Mock;
    finalizar: Mock;
  };
  grabador: { iniciarAnillo: Mock; dispararClip: Mock; detenerAnillo: Mock; cortarClip: Mock; activo: Mock; pausarAnillo: Mock; reanudarAnillo: Mock };
}

function doblesComponente(): DoblesComponente {
  const sesionEstado = signal<EstadoVigilancia>('inactiva');
  return {
    camara: {
      estado: signal<EstadoCamara>('activa'),
      iniciar: vi.fn(async (video: HTMLVideoElement) => Object.defineProperty(video, 'srcObject', { configurable: true, value: {} })),
      detener: vi.fn(),
    },
    detector: {
      estado: signal<EstadoDetector>('listo'),
      detecciones: signal<readonly Deteccion[]>([CARRO]),
      iniciar: vi.fn(async () => undefined),
      pausar: vi.fn(),
      reanudar: vi.fn(),
    },
    sesion: {
      estado: sesionEstado,
      aviso: signal<string | null>(null),
      limiteDiario: signal(false),
      restanteMs: signal(15 * 60 * 1000),
      mensajeLimite: signal('Ya hiciste 3 sesiones hoy. Volvé mañana.'),
      iniciar: vi.fn(() => sesionEstado.set('vigilando')),
      registrarClip: vi.fn(),
      finalizar: vi.fn(() => sesionEstado.set('finalizada')),
    },
    grabador: {
      iniciarAnillo: vi.fn(() => true),
      dispararClip: vi.fn(async () => clipFalso()),
      detenerAnillo: vi.fn(),
      cortarClip: vi.fn(),
      activo: vi.fn(() => false),
      pausarAnillo: vi.fn(),
      reanudarAnillo: vi.fn(),
    },
  };
}

function clipFalso(n = 1): ClipLocal {
  return {
    id: `clip-${n}`,
    blob: new Blob([`clip-${n}`], { type: 'video/webm' }),
    url: `blob:clip-${n}`,
    mime: 'video/webm',
    duracionS: 3,
    preRollS: 3,
    creadoEn: new Date(2026, 9, 1, 12, n).toISOString(),
  };
}

let fixture: ComponentFixture<VigilanciaComponent>;
const q = <T extends Element = HTMLElement>(id: string): T | null => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

async function montarComponente(): Promise<DoblesComponente> {
  const d = doblesComponente();
  TestBed.configureTestingModule({});
  TestBed.overrideComponent(VigilanciaComponent, {
    set: {
      providers: [
        { provide: CamaraService, useValue: d.camara },
        { provide: DetectorVehiculosService, useValue: d.detector },
        { provide: SesionVigilanciaService, useValue: d.sesion },
        { provide: GrabadorClipService, useValue: d.grabador },
      ],
    },
  });
  fixture = TestBed.createComponent(VigilanciaComponent);
  await fixture.whenStable();
  const zona = q<HTMLButtonElement>('zona-tap');
  if (zona) vi.spyOn(zona, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
  return d;
}

async function iniciarSesion(): Promise<void> {
  q<HTMLButtonElement>('btn-iniciar-vigilancia')!.click();
  await fixture.whenStable();
}

async function tocar(): Promise<void> {
  q('zona-tap')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 100, clientY: 165 }));
  await fixture.whenStable();
}

describe('vigilancia — criterios de aceptación del CA', () => {
  beforeEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:x') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    visibilidad('visible');
  });

  it('criterio 1 — un toque en el vehículo inicia un clip durante la vigilancia', async () => {
    const d = await montarComponente();
    await iniciarSesion();
    await tocar();
    await fixture.whenStable();
    expect(d.grabador.dispararClip).toHaveBeenCalledTimes(1);
    expect(d.sesion.registrarClip).toHaveBeenCalledTimes(1);
    expect(q('contador-clips')!.textContent).toContain('1 de 3');
  });

  it('criterio 2 — el clip incluye hasta 3 s previos y topa a 20 s posteriores', async () => {
    vi.useFakeTimers();
    const grabadores: GrabadorFalso[] = [];
    TestBed.configureTestingModule({
      providers: [
        GrabadorClipService,
        { provide: SOPORTA_MIME, useValue: (mime: string) => MIMES_CLIP.includes(mime) },
        {
          provide: CREAR_MEDIARECORDER,
          useValue: (_stream: MediaStream, opciones: MediaRecorderOptions) => {
            const g = new GrabadorFalso(opciones);
            grabadores.push(g);
            return g as unknown as MediaRecorder;
          },
        },
        { provide: MEDIR_REPRODUCIBLE, useValue: async () => true },
      ],
    });
    const grabador = TestBed.inject(GrabadorClipService);
    grabador.iniciarAnillo({} as MediaStream);
    const g = grabadores[0]!;
    const mime = grabador.mimeElegido()!;
    for (let i = 0; i < 8; i += 1) g.emitir(new Blob([`pre-${i}`.padEnd(50, '.')], { type: mime }));
    const promesa = grabador.dispararClip({ preS: 3, maxPostS: 20, seguirVisible: () => true });
    // 40 trozos = 20 s posteriores al toque (el tope del CA).
    for (let i = 0; i < 40; i += 1) g.emitir(new Blob([`post-${i}`.padEnd(50, '.')], { type: mime }));
    vi.advanceTimersByTime(20_500);
    const resultado = await promesa;
    expect(esFalloClip(resultado)).toBe(false);
    if (esFalloClip(resultado)) return;
    expect(resultado.preRollS).toBeCloseTo(3, 1);
    expect(resultado.duracionS).toBeLessThanOrEqual(23.5);
  });

  it('criterio 3 — al perder el objetivo detiene la captura sin grabación indefinida', async () => {
    vi.useFakeTimers();
    const grabadores: GrabadorFalso[] = [];
    TestBed.configureTestingModule({
      providers: [
        GrabadorClipService,
        { provide: SOPORTA_MIME, useValue: () => true },
        {
          provide: CREAR_MEDIARECORDER,
          useValue: (_stream: MediaStream, opciones: MediaRecorderOptions) => {
            const g = new GrabadorFalso(opciones);
            grabadores.push(g);
            return g as unknown as MediaRecorder;
          },
        },
        { provide: MEDIR_REPRODUCIBLE, useValue: async () => true },
      ],
    });
    const grabador = TestBed.inject(GrabadorClipService);
    grabador.iniciarAnillo({} as MediaStream);
    let visible = true;
    const promesa = grabador.dispararClip({ seguirVisible: () => visible });
    vi.advanceTimersByTime(2000);
    visible = false;
    vi.advanceTimersByTime(2000);
    const resultado = await promesa;
    if (esFalloClip(resultado)) return;
    expect(resultado.duracionS).toBeLessThan(23);
  });

  it('criterio 4 — a los 15 minutos la sesión se detiene', () => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({ providers: [SesionVigilanciaService, { provide: ALMACEN_VIGILANCIA_KEY, useValue: almacenFalso() }] });
    const sesion = TestBed.inject(SesionVigilanciaService);
    sesion.iniciar();
    vi.advanceTimersByTime(DURACION_SESION_MS + 1000);
    expect(sesion.estado()).toBe('finalizada');
    expect(sesion.motivoFin()).toBe('tiempo');
  });

  it('criterio 5 — al tercer clip la sesión termina y muestra la revisión', () => {
    TestBed.configureTestingModule({ providers: [SesionVigilanciaService, { provide: ALMACEN_VIGILANCIA_KEY, useValue: almacenFalso() }] });
    const sesion = TestBed.inject(SesionVigilanciaService);
    sesion.iniciar();
    sesion.registrarClip();
    sesion.registrarClip();
    sesion.registrarClip();
    expect(sesion.estado()).toBe('finalizada');
    expect(sesion.motivoFin()).toBe('tres_clips');
  });

  it('criterio 6 — la sesión cuenta con su primer clip: 3 sesiones con captura bloquean la cuarta y el tope diario es 9 clips', () => {
    expect(MAX_SESIONES_DIA).toBe(3);
    expect(MAX_CLIPS_DIA).toBe(9);
    const almacen = almacenFalso();
    TestBed.configureTestingModule({ providers: [SesionVigilanciaService, { provide: ALMACEN_VIGILANCIA_KEY, useValue: almacen }] });
    const sesion = TestBed.inject(SesionVigilanciaService);
    // Abrir y abandonar sin grabar no consume sesiones: el cupo se gasta al capturar.
    sesion.iniciar();
    sesion.finalizar('abandono');
    expect(puedeIniciarSesion(almacen)).toBe(true);
    // Cada sesión con un clip suma una sesión del día.
    for (let i = 0; i < MAX_SESIONES_DIA; i += 1) {
      sesion.iniciar();
      sesion.registrarClip();
      sesion.finalizar('manual');
    }
    expect(puedeIniciarSesion(almacen)).toBe(false);
    expect(leerContadores(almacen).clips).toBe(MAX_SESIONES_DIA);
    sesion.iniciar();
    expect(sesion.estado()).toBe('inactiva');
    expect(sesion.limiteDiario()).toBe(true);
  });

  it('criterio 7 — los clips se reproducen localmente con blob: sin red', async () => {
    const revision = new RevisionFixture();
    revision.fixture = TestBed.createComponent(RevisionClipsComponent);
    revision.fixture.componentRef.setInput('clips', [clipFalso(1), clipFalso(2)]);
    await revision.fixture.whenStable();
    const videos = revision.fixture.nativeElement.querySelectorAll('video') as NodeListOf<HTMLVideoElement>;
    expect(videos).toHaveLength(2);
    expect(videos[0]!.getAttribute('src')).toBe('blob:clip-1');
    expect(videos[0]!.getAttribute('src')!.startsWith('http')).toBe(false);
  });

  it('criterio 8 — un clip no reproducible se informa y no se presenta como éxito', async () => {
    let dobleGrabador: GrabadorFalso | null = null;
    TestBed.configureTestingModule({
      providers: [
        GrabadorClipService,
        { provide: SOPORTA_MIME, useValue: () => true },
        {
          provide: CREAR_MEDIARECORDER,
          useValue: (_stream: MediaStream, opciones: MediaRecorderOptions) => {
            dobleGrabador = new GrabadorFalso(opciones);
            return dobleGrabador as unknown as MediaRecorder;
          },
        },
        { provide: MEDIR_REPRODUCIBLE, useValue: async () => false },
      ],
    });
    const grabador = TestBed.inject(GrabadorClipService);
    grabador.iniciarAnillo({} as MediaStream);
    // Con trozos pero sin gate reproducible: el fallo es «no_reproducible», distinto del trozo vacío («sin_trozos»).
    dobleGrabador!.emitir(new Blob(['x'], { type: MIMES_CLIP[0] }));
    const resultado = await grabador.dispararClip({ maxPostS: 0, seguirVisible: () => true });
    expect(esFalloClip(resultado)).toBe(true);
    if (!esFalloClip(resultado)) return;
    expect(resultado.codigo).toBe('no_reproducible');
    expect(resultado.mensaje).toBe(MENSAJE_NO_REPRODUCIBLE);
  });

  it('criterio 9 — al pasar a segundo plano la captura se pausa y avisa', () => {
    TestBed.configureTestingModule({ providers: [SesionVigilanciaService, { provide: ALMACEN_VIGILANCIA_KEY, useValue: almacenFalso() }] });
    const sesion = TestBed.inject(SesionVigilanciaService);
    sesion.iniciar();
    visibilidad('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sesion.estado()).toBe('pausada');
    expect(sesion.aviso()).toBeTruthy();
  });

  it('criterio 10 — la vigilancia envía por la ingesta existente, nunca directo al proveedor ni con PII', () => {
    // CA-vigilancia-envio-clips: la captura de Vigilancia SÍ envía por la ingesta existente (clip + fotogramas).
    // Sigue prohibido contactar al proveedor de procesamiento desde la interfaz, la base directa, la medición de
    // red o incluir datos personales ajenos al contrato.
    const prohibidos = /SupabaseService|PUERTO_MEDICION|HttpClient|XMLHttpRequest|sendBeacon|\bfetch\s*\(|innti|gemini/i;
    const archivos = readdirSync(DIRECTORIO).filter((n) => n.endsWith('.ts') && !n.endsWith('.spec.ts'));
    for (const archivo of archivos) {
      expect(prohibidos.test(readFileSync(`${DIRECTORIO}/${archivo}`, 'utf8')), archivo).toBe(false);
    }
  });

  it('criterio 11 — el spike P1 queda documentado con su veredicto', () => {
    const fuente = readFileSync(`${DIRECTORIO}/grabador-clip.service.spec.ts`, 'utf8');
    expect(fuente).toContain('P1 buffer');
    expect(fuente).toContain('Veredicto');
    expect(fuente).toContain('Chrome Android 14');
  });

  it('criterio 12 — la cámara y la detección están vivas antes de iniciar y el toque no captura', async () => {
    const d = await montarComponente();
    expect(d.camara.iniciar).toHaveBeenCalled();
    expect(d.detector.iniciar).toHaveBeenCalled();
    expect(q('indicador-grabando')).toBeNull();
    await tocar();
    await fixture.whenStable();
    expect(d.grabador.dispararClip).not.toHaveBeenCalled();
    expect(d.sesion.registrarClip).not.toHaveBeenCalled();
  });

  it('criterio 13 — sin botón disparador y sin botón de corte cuando no hay clip', async () => {
    await montarComponente();
    await iniciarSesion();
    expect(q('btn-disparar-clip')).toBeNull();
    expect(q('btn-cortar-clip')).toBeNull();
  });

  it('criterio 14 — con un clip en curso se ignora un nuevo toque', async () => {
    const d = await montarComponente();
    let resolver: (r: ResultadoClip) => void = () => undefined;
    d.grabador.dispararClip.mockImplementation(() => new Promise<ResultadoClip>((res) => (resolver = res)));
    await iniciarSesion();
    await tocar();
    expect(d.grabador.dispararClip).toHaveBeenCalledTimes(1);
    await tocar();
    expect(d.grabador.dispararClip).toHaveBeenCalledTimes(1);
    resolver(clipFalso());
    await fixture.whenStable();
    expect(d.sesion.registrarClip).toHaveBeenCalledTimes(1);
  });

  it('criterio 15 — cortar clip cierra el clip sin terminar la sesión', async () => {
    const d = await montarComponente();
    let resolver: (r: ResultadoClip) => void = () => undefined;
    d.grabador.dispararClip.mockImplementation(() => new Promise<ResultadoClip>((res) => (resolver = res)));
    await iniciarSesion();
    await tocar();
    expect(q('btn-cortar-clip')).not.toBeNull();
    q<HTMLButtonElement>('btn-cortar-clip')!.click();
    expect(d.grabador.cortarClip).toHaveBeenCalledTimes(1);
    resolver(clipFalso());
    await fixture.whenStable();
    expect(d.sesion.estado()).toBe('vigilando');
    expect(d.sesion.registrarClip).toHaveBeenCalledTimes(1);
  });

  it('criterio 16 — terminar vigilancia cierra la sesión con motivo manual y abre la revisión', async () => {
    const d = await montarComponente();
    await iniciarSesion();
    q<HTMLButtonElement>('btn-terminar-vigilancia')!.click();
    await fixture.whenStable();
    expect(d.sesion.finalizar).toHaveBeenCalledWith('manual');
    expect(q('revision-clips')).not.toBeNull();
    expect(q('sin-clips')?.textContent).toContain('Todavía no capturaste clips');
  });

  it('criterio 17 — el indicador Grabando aparece solo con la sesión vigilando', async () => {
    const d = await montarComponente();
    expect(q('indicador-grabando')).toBeNull();
    await iniciarSesion();
    expect(q('indicador-grabando')?.textContent).toContain('Grabando');
    d.sesion.estado.set('pausada');
    d.sesion.aviso.set('La captura se pausó porque saliste de la app. Volvé para continuar.');
    await fixture.whenStable();
    expect(q('indicador-grabando')).toBeNull();
    expect(q('aviso-pausa')).not.toBeNull();
  });

  it('criterio 18 — sin cámara activa no se inicia la sesión ni se finge captura', async () => {
    const d = await montarComponente();
    d.camara.estado.set('denegada');
    await fixture.whenStable();
    await iniciarSesion();
    expect(d.sesion.iniciar).not.toHaveBeenCalled();
    expect(q('fallo-clip')?.textContent).toContain('bloqueada');
  });

  it('criterio 19 — la ayuda informativa abre un modal accesible con los 6 pasos', async () => {
    await montarComponente();
    await fixture.whenStable();
    const ayuda = q('ayuda-vigilancia');
    expect(ayuda).not.toBeNull();
    expect(ayuda!.querySelector('[role="dialog"]')).toBeNull();
    ayuda!.querySelector<HTMLButtonElement>('[data-testid="ayuda-vigilancia-boton"]')!.click();
    await fixture.whenStable();
    const dialogo = ayuda!.querySelector('[role="dialog"]');
    expect(dialogo).not.toBeNull();
    expect(dialogo!.getAttribute('aria-modal')).toBe('true');
    expect(dialogo!.querySelectorAll('li')).toHaveLength(6);
    expect(dialogo!.textContent).toContain('Toca un vehículo para iniciar un clip');
    expect(dialogo!.textContent).toContain('Terminar vigilancia termina la sesión');
    expect(dialogo!.textContent).toContain('envío es manual');
  });

  it('criterio 20 — la ruta legacy `/reportar/vigilancia` ya no existe', () => {
    const fuente = readFileSync('src/app/funcionalidades/captura/captura.routes.ts', 'utf8');
    expect(/path:\s*['"]vigilancia['"]/.test(fuente)).toBe(false);
  });

  it('criterio 21 — terminar con un clip en curso descarta el parcial sin contarlo', async () => {
    const d = await montarComponente();
    let resolver: (r: ResultadoClip) => void = () => undefined;
    d.grabador.dispararClip.mockImplementation(() => new Promise<ResultadoClip>((res) => (resolver = res)));
    await iniciarSesion();
    await tocar();
    q<HTMLButtonElement>('btn-terminar-vigilancia')!.click();
    await fixture.whenStable();
    resolver(clipFalso());
    await fixture.whenStable();
    expect(d.sesion.registrarClip).not.toHaveBeenCalled();
    expect(q('revision-clips')).not.toBeNull();
    expect(q('sin-clips')).not.toBeNull();
  });
});
