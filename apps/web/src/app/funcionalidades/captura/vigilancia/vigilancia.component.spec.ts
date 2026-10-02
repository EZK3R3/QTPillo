import { signal, type WritableSignal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import type { Deteccion, EstadoDetector } from '../deteccion/deteccion';
import { DetectorVehiculosService } from '../deteccion/detector-vehiculos.service';
import { CamaraService, type EstadoCamara } from '../servicios/camara.service';
import { GrabadorClipService, type ClipLocal, type ResultadoClip } from './grabador-clip.service';
import { SesionVigilanciaService, type EstadoVigilancia } from './sesion-vigilancia.service';
import { VigilanciaComponent } from './vigilancia.component';

const CARRO: Deteccion = { bbox: [0.1, 0.4, 0.3, 0.3], clase: 'car', confianza: 0.87 };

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

interface Dobles {
  readonly camara: { estado: WritableSignal<EstadoCamara>; iniciar: Mock; detener: Mock };
  readonly detector: {
    estado: WritableSignal<EstadoDetector>;
    detecciones: WritableSignal<readonly Deteccion[]>;
    iniciar: Mock;
    pausar: Mock;
    reanudar: Mock;
  };
  readonly sesion: {
    estado: WritableSignal<EstadoVigilancia>;
    aviso: WritableSignal<string | null>;
    limiteDiario: WritableSignal<boolean>;
    mensajeLimite: WritableSignal<string>;
    iniciar: Mock;
    registrarClip: Mock;
    finalizar: Mock;
  };
  readonly grabador: { iniciarAnillo: Mock; dispararClip: Mock; detenerAnillo: Mock; cortarClip: Mock };
}

function dobles(): Dobles {
  const camaraEstado = signal<EstadoCamara>('activa');
  const detectorEstado = signal<EstadoDetector>('listo');
  const sesionEstado = signal<EstadoVigilancia>('inactiva');
  const aviso = signal<string | null>(null);
  const restanteMs = signal(15 * 60 * 1000);
  const clipsSesion = signal(0);
  const limiteDiario = signal(false);

  const camara = {
    estado: camaraEstado,
    iniciar: vi.fn(async (video: HTMLVideoElement) => {
      Object.defineProperty(video, 'srcObject', { configurable: true, value: {} });
    }),
    detener: vi.fn(),
  };
  const detector = {
    estado: detectorEstado,
    detecciones: signal<readonly Deteccion[]>([CARRO]),
    iniciar: vi.fn(async () => undefined),
    pausar: vi.fn(),
    reanudar: vi.fn(),
  };
  const sesion = {
    estado: sesionEstado,
    aviso,
    restanteMs,
    clipsSesion,
    motivoFin: signal(null),
    limiteDiario,
    mensajeLimite: signal('Ya hiciste 3 sesiones hoy. Volvé mañana.'),
    iniciar: vi.fn(() => sesionEstado.set('vigilando')),
    pausar: vi.fn(),
    reanudar: vi.fn(),
    finalizar: vi.fn(() => sesionEstado.set('finalizada')),
    registrarClip: vi.fn(() => clipsSesion.update((n) => n + 1)),
  };
  const grabador = {
    iniciarAnillo: vi.fn(() => true),
    dispararClip: vi.fn(async () => clipFalso()),
    detenerAnillo: vi.fn(),
    cortarClip: vi.fn(),
    mimeElegido: vi.fn(() => 'video/webm'),
  };
  return { camara, detector, sesion, grabador };
}

let fixture: ComponentFixture<VigilanciaComponent>;

const q = <T extends Element = HTMLElement>(id: string): T | null => fixture.nativeElement.querySelector(`[data-testid="${id}"]`) as T | null;

async function montar(): Promise<Dobles> {
  const d = dobles();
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

async function tocar(x = 100, y = 165): Promise<void> {
  q('zona-tap')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: x, clientY: y }));
  await fixture.whenStable();
}

describe('qx-vigilancia', () => {
  beforeEach(() => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: vi.fn(() => 'blob:test') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('antes de iniciar, el toque solo selecciona: no dispara y la instrucción pide iniciar', async () => {
    const d = await montar();
    await tocar();
    expect(d.grabador.dispararClip).not.toHaveBeenCalled();
    expect(q('instruccion-vigilancia')!.textContent).toContain('Iniciá la vigilancia');
  });

  it('al tocar el vehículo durante la vigilancia emite un clip y suma el contador', async () => {
    const d = await montar();
    await iniciarSesion();
    const clips: ClipLocal[] = [];
    fixture.componentInstance.clipListo.subscribe((c) => clips.push(c));
    await tocar();
    expect(d.grabador.dispararClip).toHaveBeenCalledTimes(1);
    expect(d.sesion.registrarClip).toHaveBeenCalledTimes(1);
    expect(clips).toHaveLength(1);
    expect(q('contador-clips')!.textContent).toContain('1 de 3');
    expect(q('instruccion-vigilancia')!.textContent).toContain('Toca el vehículo para iniciar un clip');
  });

  it('un fallo no reproducible no cuenta como captura y se informa', async () => {
    const d = await montar();
    d.grabador.dispararClip.mockResolvedValue({
      codigo: 'no_reproducible',
      mensaje: 'No pudimos completar la captura. Inténtalo de nuevo.',
    } as ResultadoClip);
    await iniciarSesion();
    await tocar();
    expect(q('fallo-clip')!.textContent).toContain('No pudimos completar la captura');
    expect(d.sesion.registrarClip).not.toHaveBeenCalled();
    expect(q('contador-clips')!.textContent).toContain('0 de 3');
  });

  it('al tercer clip emite sesionCompleta y pasa a la revisión', async () => {
    const d = await montar();
    await iniciarSesion();
    let completas = 0;
    fixture.componentInstance.sesionCompleta.subscribe(() => (completas += 1));
    for (let i = 0; i < 3; i += 1) {
      await tocar();
    }
    expect(completas).toBe(1);
    expect(d.sesion.registrarClip).toHaveBeenCalledTimes(3);
    expect(q('revision-clips')).not.toBeNull();
  });

  it('con la sesión pausada muestra el aviso, apaga Grabando y no dispara', async () => {
    const d = await montar();
    await iniciarSesion();
    d.sesion.estado.set('pausada');
    d.sesion.aviso.set('La captura se pausó porque saliste de la app. Volvé para continuar.');
    await fixture.whenStable();
    expect(q('aviso-pausa')!.textContent).toContain('saliste de la app');
    expect(q('indicador-grabando')).toBeNull();
    await tocar();
    expect(d.grabador.dispararClip).not.toHaveBeenCalled();
  });

  it('Terminar vigilancia cierra la sesión con motivo manual y abre la revisión', async () => {
    const d = await montar();
    await iniciarSesion();
    expect(q('btn-terminar-vigilancia')).not.toBeNull();
    q<HTMLButtonElement>('btn-terminar-vigilancia')!.click();
    await fixture.whenStable();
    expect(d.sesion.finalizar).toHaveBeenCalledWith('manual');
    expect(q('revision-clips')).not.toBeNull();
  });

  it('sin cámara disponible no inicia la sesión y avisa el motivo', async () => {
    const d = await montar();
    d.camara.estado.set('denegada');
    await fixture.whenStable();
    await iniciarSesion();
    expect(d.sesion.iniciar).not.toHaveBeenCalled();
    expect(q('fallo-clip')!.textContent).toContain('bloqueada');
  });

  it('con el límite diario alcanzado no habilita capturas y avisa', async () => {
    const d = await montar();
    d.sesion.limiteDiario.set(true);
    await iniciarSesion();
    expect(q('limite-diario')).not.toBeNull();
    expect(q('limite-diario')!.textContent).toContain('3 sesiones');
    await tocar();
    expect(d.grabador.dispararClip).not.toHaveBeenCalled();
  });

  it('el aviso de tope diario aparece una sola vez en pantalla', async () => {
    const d = await montar();
    d.sesion.limiteDiario.set(true);
    await iniciarSesion();
    const texto = fixture.nativeElement.textContent as string;
    const ocurrencias = texto.split('Ya hiciste 3 sesiones hoy').length - 1;
    expect(ocurrencias).toBe(1);
    expect(q('instruccion-vigilancia')!.textContent).not.toContain('Ya hiciste 3 sesiones hoy');
  });
});
