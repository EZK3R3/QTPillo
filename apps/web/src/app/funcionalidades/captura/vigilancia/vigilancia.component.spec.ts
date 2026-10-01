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
    registrarClip: Mock;
  };
  readonly grabador: { iniciarAnillo: Mock; dispararClip: Mock; detenerAnillo: Mock };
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
    finalizar: vi.fn(),
    registrarClip: vi.fn(() => clipsSesion.update((n) => n + 1)),
  };
  const grabador = {
    iniciarAnillo: vi.fn(() => true),
    dispararClip: vi.fn(async () => clipFalso()),
    detenerAnillo: vi.fn(),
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

async function tocar(x = 0.25, y = 0.55): Promise<void> {
  q('zona-tap')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: x * 400, clientY: y * 300 }));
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

  it('sin objetivo el disparo queda bloqueado con la instrucción', async () => {
    const d = await montar();
    await iniciarSesion();
    const boton = q<HTMLButtonElement>('btn-disparar-clip')!;
    expect(boton.disabled).toBe(true);
    expect(q('instruccion-vigilancia')!.textContent).toContain('Toca el vehículo antes de capturar');
    boton.click();
    expect(d.grabador.dispararClip).not.toHaveBeenCalled();
  });

  it('al tocar el vehículo y disparar emite un clip y suma el contador', async () => {
    const d = await montar();
    await iniciarSesion();
    await tocar();
    expect(q('instruccion-vigilancia')!.textContent).toContain('Listo. Toca el disparador');
    const clips: ClipLocal[] = [];
    fixture.componentInstance.clipListo.subscribe((c) => clips.push(c));
    q<HTMLButtonElement>('btn-disparar-clip')!.click();
    await fixture.whenStable();
    expect(d.grabador.dispararClip).toHaveBeenCalledTimes(1);
    expect(d.sesion.registrarClip).toHaveBeenCalledTimes(1);
    expect(clips).toHaveLength(1);
    expect(q('contador-clips')!.textContent).toContain('1 de 3');
  });

  it('un fallo no reproducible no cuenta como captura y se informa', async () => {
    const d = await montar();
    d.grabador.dispararClip.mockResolvedValue({
      codigo: 'no_reproducible',
      mensaje: 'No pudimos completar la captura. Inténtalo de nuevo.',
    } as ResultadoClip);
    await iniciarSesion();
    await tocar();
    q<HTMLButtonElement>('btn-disparar-clip')!.click();
    await fixture.whenStable();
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
      q<HTMLButtonElement>('btn-disparar-clip')!.click();
      await fixture.whenStable();
    }
    expect(completas).toBe(1);
    expect(d.sesion.registrarClip).toHaveBeenCalledTimes(3);
    expect(q('revision-clips')).not.toBeNull();
    expect(q('btn-disparar-clip')).toBeNull();
  });

  it('con la sesión pausada muestra el aviso y bloquea el disparo', async () => {
    const d = await montar();
    await iniciarSesion();
    d.sesion.estado.set('pausada');
    d.sesion.aviso.set('La captura se pausó porque saliste de la app. Volvé para continuar.');
    await fixture.whenStable();
    expect(q('aviso-pausa')!.textContent).toContain('saliste de la app');
    expect(q<HTMLButtonElement>('btn-disparar-clip')!.disabled).toBe(true);
  });

  it('con la cámara denegada muestra la ayuda de permiso y el disparo queda bloqueado', async () => {
    const d = await montar();
    await iniciarSesion();
    d.camara.estado.set('denegada');
    await fixture.whenStable();
    expect(q('camara-no-disponible')).not.toBeNull();
    expect(q<HTMLButtonElement>('btn-disparar-clip')!.disabled).toBe(true);
  });

  it('con el límite diario alcanzado no habilita capturas y avisa', async () => {
    const d = await montar();
    d.sesion.limiteDiario.set(true);
    await iniciarSesion();
    expect(q('limite-diario')).not.toBeNull();
    expect(q('limite-diario')!.textContent).toContain('3 sesiones');
    expect(q<HTMLButtonElement>('btn-disparar-clip')!.disabled).toBe(true);
  });
});
