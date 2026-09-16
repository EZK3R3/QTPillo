import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { PatronConvergenciaComponent, prefiereMovimientoReducido } from './patron-convergencia.component';

function simularMatchMedia(reducido: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((consulta: string) => ({
      matches: reducido && consulta.includes('reduce'),
      media: consulta,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

async function crear(activo: number | null = null) {
  const fixture = TestBed.createComponent(PatronConvergenciaComponent);
  fixture.componentRef.setInput('activo', activo);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, host: fixture.nativeElement as HTMLElement, patron: fixture.componentInstance };
}

describe('prefiereMovimientoReducido', () => {
  it('lee la preferencia del sistema y tolera la ausencia de matchMedia', () => {
    expect(prefiereMovimientoReducido({ matchMedia: (() => ({ matches: true })) as unknown as Window['matchMedia'] })).toBe(true);
    expect(prefiereMovimientoReducido({ matchMedia: (() => ({ matches: false })) as unknown as Window['matchMedia'] })).toBe(false);
    expect(prefiereMovimientoReducido({})).toBe(false);
    expect(prefiereMovimientoReducido(undefined)).toBe(false);
  });
});

describe('PatronConvergenciaComponent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('es decorativo: aria-hidden, sin elementos enfocables y con cuatro ramas y un centro', async () => {
    simularMatchMedia(false);
    const { host } = await crear();
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('svg')?.getAttribute('focusable')).toBe('false');
    expect(host.querySelectorAll('.rama')).toHaveLength(4);
    expect(host.querySelector('.centro')).not.toBeNull();
    expect(host.querySelector('a, button, [tabindex]')).toBeNull();
  });

  it('con movimiento reducido no anima, traza las líneas completas y no sigue al puntero', async () => {
    simularMatchMedia(true);
    const { host, patron } = await crear();
    expect(patron.movimientoReducido()).toBe(true);
    expect(patron.animado()).toBe(false);
    expect(host.classList.contains('reducido')).toBe(true);
    expect(host.classList.contains('animado')).toBe(false);
    expect(patron.progreso()).toBe(1);

    patron.alMoverPuntero({ clientX: 900, clientY: 900, pointerType: 'mouse' });
    expect(patron.desplazamiento()).toEqual({ x: 0, y: 0 });
  });

  it('sin movimiento reducido anima y el puntero desplaza el patrón dentro de ±1', async () => {
    simularMatchMedia(false);
    const { host, patron } = await crear();
    expect(host.classList.contains('animado')).toBe(true);
    vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });

    // El cuadro se captura y se ejecuta DESPUÉS de restaurar requestAnimationFrame: el planificador
    // zoneless de Angular también lo usa y ejecutarlo en línea correría la detección de cambios
    // dentro de la fase de notificación de signals.
    let cuadro: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      cuadro = fn;
      return 1;
    });
    patron.alMoverPuntero({ clientX: 5000, clientY: 100, pointerType: 'mouse' });
    vi.unstubAllGlobals();
    expect(cuadro).not.toBeNull();
    (cuadro as unknown as FrameRequestCallback)(0);
    expect(patron.desplazamiento()).toEqual({ x: 1, y: 0 });

    patron.desplazamiento.set({ x: 0, y: 0 });
    patron.alMoverPuntero({ clientX: 5000, clientY: 5000, pointerType: 'touch' });
    expect(patron.desplazamiento()).toEqual({ x: 0, y: 0 });
  });

  it('fuera de vista no sigue al puntero', async () => {
    simularMatchMedia(false);
    const { patron } = await crear();
    patron.visible.set(false);
    patron.alMoverPuntero({ clientX: 5000, clientY: 5000, pointerType: 'mouse' });
    expect(patron.desplazamiento()).toEqual({ x: 0, y: 0 });
  });

  it('resalta el nodo activo y, con el paso 3, también el centro', async () => {
    simularMatchMedia(false);
    const { fixture, host } = await crear(1);
    expect(host.querySelector('.n1')?.classList.contains('activa')).toBe(true);
    expect(host.querySelectorAll('.rama.activa')).toHaveLength(1);
    expect(host.querySelector('.centro')?.classList.contains('activa')).toBe(false);

    fixture.componentRef.setInput('activo', 3);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(host.querySelector('.n3')?.classList.contains('activa')).toBe(true);
    expect(host.querySelector('.centro')?.classList.contains('activa')).toBe(true);
  });
});
