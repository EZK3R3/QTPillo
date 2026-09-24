import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { TemaToggleComponent } from '../ui/tema-toggle.component';
import { CLAVE_TEMA, TemaService } from './tema.service';

/**
 * E1 — modo oscuro (§12): sin preferencia guardada sigue al sistema; el conmutador invierte el tema efectivo
 * (claro ↔ oscuro) en cada clic, aplica `data-theme` en <html> y persiste la elección.
 */

/**
 * matchMedia simulado con `(prefers-color-scheme: dark)` controlable y oyentes de `change`. `legado` imita Safari < 14:
 * `MediaQueryList` sin `addEventListener`, solo `addListener`/`removeListener`.
 */
function simularSistema(oscuro: boolean, legado = false) {
  const oyentes = new Set<(e: { matches: boolean }) => void>();
  const estado = { oscuro };
  const consulta = {
    get matches() {
      return estado.oscuro;
    },
    ...(legado
      ? {
          addListener: vi.fn((fn: (e: { matches: boolean }) => void) => oyentes.add(fn)),
          removeListener: vi.fn((fn: (e: { matches: boolean }) => void) => oyentes.delete(fn)),
        }
      : {
          addEventListener: vi.fn((_: string, fn: (e: { matches: boolean }) => void) => oyentes.add(fn)),
          removeEventListener: vi.fn((_: string, fn: (e: { matches: boolean }) => void) => oyentes.delete(fn)),
        }),
  };
  Object.defineProperty(document.defaultView as Window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((q: string) => (q === '(prefers-color-scheme: dark)' ? consulta : { matches: false })),
  });
  return {
    oyentes,
    cambiar(valor: boolean) {
      estado.oscuro = valor;
      for (const fn of oyentes) fn({ matches: valor });
    },
  };
}

const ventana = () => document.defaultView as Window;
const raiz = () => document.documentElement;

function limpiar(): void {
  ventana().localStorage.clear();
  raiz().removeAttribute('data-theme');
  raiz().removeAttribute('data-cambiando-tema');
}

describe('TemaService', () => {
  beforeEach(limpiar);
  afterEach(() => {
    TestBed.resetTestingModule();
    limpiar();
    delete (ventana() as unknown as Record<string, unknown>)['matchMedia'];
    vi.useRealTimers();
  });

  function crear(): TemaService {
    const tema = TestBed.inject(TemaService);
    TestBed.tick();
    return tema;
  }

  /** Tema que ve la persona: el atributo forzado o, sin él, el del sistema. */
  const temaVisible = (sistemaOscuro: boolean) => {
    const atributo = raiz().getAttribute('data-theme');
    if (atributo === 'dark') return 'oscuro';
    if (atributo === 'light') return 'claro';
    return sistemaOscuro ? 'oscuro' : 'claro';
  };

  it('sin preferencia guardada sigue al sistema: sin data-theme ni clave en localStorage', () => {
    const tema = crear();
    expect(tema.preferencia()).toBe('sistema');
    expect(raiz().hasAttribute('data-theme')).toBe(false);
    expect(ventana().localStorage.getItem(CLAVE_TEMA)).toBeNull();
  });

  it('con el sistema en claro, un clic deja el documento en oscuro (sin clic «muerto»)', () => {
    simularSistema(false);
    const tema = crear();
    expect(tema.efectivo()).toBe('claro');
    tema.alternar();
    TestBed.tick();
    expect(raiz().getAttribute('data-theme')).toBe('dark');
    expect(temaVisible(false)).toBe('oscuro');
    expect(ventana().localStorage.getItem(CLAVE_TEMA)).toBe('oscuro');
  });

  it('con el sistema en oscuro, un clic deja el documento en claro', () => {
    simularSistema(true);
    const tema = crear();
    expect(tema.efectivo()).toBe('oscuro');
    tema.alternar();
    TestBed.tick();
    expect(raiz().getAttribute('data-theme')).toBe('light');
    expect(temaVisible(true)).toBe('claro');
    expect(ventana().localStorage.getItem(CLAVE_TEMA)).toBe('claro');
  });

  it('dos clics vuelven al tema inicial y el conmutador nunca regresa a «sistema»', () => {
    simularSistema(false);
    const tema = crear();
    const vistos: string[] = [];
    for (let i = 0; i < 4; i++) {
      tema.alternar();
      TestBed.tick();
      vistos.push(temaVisible(false));
      expect(tema.preferencia()).not.toBe('sistema');
    }
    expect(vistos).toEqual(['oscuro', 'claro', 'oscuro', 'claro']);
  });

  it('al arrancar aplica la preferencia guardada y descarta valores desconocidos', () => {
    ventana().localStorage.setItem(CLAVE_TEMA, 'oscuro');
    const tema = crear();
    expect(tema.preferencia()).toBe('oscuro');
    expect(raiz().getAttribute('data-theme')).toBe('dark');

    TestBed.resetTestingModule();
    limpiar();
    ventana().localStorage.setItem(CLAVE_TEMA, 'fucsia');
    expect(crear().preferencia()).toBe('sistema');
  });

  it('sin preferencia, el tema efectivo sigue los cambios del sistema operativo y el oyente se retira al destruir', () => {
    const sistema = simularSistema(false);
    const tema = crear();
    expect(tema.efectivo()).toBe('claro');
    sistema.cambiar(true);
    expect(tema.efectivo()).toBe('oscuro');
    // Con el sistema ya en oscuro, el primer clic fija el opuesto de lo que se ve.
    tema.alternar();
    TestBed.tick();
    expect(raiz().getAttribute('data-theme')).toBe('light');
    // Con preferencia guardada el sistema ya no manda.
    sistema.cambiar(true);
    expect(tema.efectivo()).toBe('claro');

    expect(sistema.oyentes.size).toBe(1);
    TestBed.resetTestingModule();
    expect(sistema.oyentes.size).toBe(0);
  });

  it('en Safari < 14 (sin addEventListener) escucha con addListener y lo retira con removeListener al destruir', () => {
    const sistema = simularSistema(false, true);
    const tema = crear();
    expect(sistema.oyentes.size).toBe(1);
    expect(tema.efectivo()).toBe('claro');
    sistema.cambiar(true);
    expect(tema.efectivo()).toBe('oscuro');
    TestBed.resetTestingModule();
    expect(sistema.oyentes.size).toBe(0);
  });

  it('suspende las transiciones mientras cambia el tema para que no haya parpadeo', () => {
    vi.useFakeTimers();
    simularSistema(false);
    const tema = crear();
    vi.runAllTimers();
    tema.alternar();
    TestBed.tick();
    expect(raiz().getAttribute('data-theme')).toBe('dark');
    expect(raiz().hasAttribute('data-cambiando-tema')).toBe(true);
    vi.runAllTimers();
    expect(raiz().hasAttribute('data-cambiando-tema')).toBe(false);
  });

  it('sin matchMedia (entorno sin ventana completa) el tema efectivo es claro y el clic fija oscuro', () => {
    const tema = crear();
    expect(tema.efectivo()).toBe('claro');
    tema.alternar();
    TestBed.tick();
    expect(raiz().getAttribute('data-theme')).toBe('dark');
  });
});

@Component({ imports: [TemaToggleComponent], template: '<qx-tema-toggle />' })
class AnfitrionComponent {}

describe('TemaToggleComponent', () => {
  beforeEach(limpiar);
  afterEach(() => {
    TestBed.resetTestingModule();
    limpiar();
    delete (ventana() as unknown as Record<string, unknown>)['matchMedia'];
  });

  async function montar(sistemaOscuro: boolean) {
    simularSistema(sistemaOscuro);
    const fixture = TestBed.createComponent(AnfitrionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const boton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-testid="tema-toggle"]');
    if (!boton) throw new Error('sin conmutador');
    const refrescar = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    return { boton, refrescar };
  }

  /** Ícono pintado: `data-icono` del botón y el SVG del ng-icon (no vacío). */
  const icono = (boton: HTMLElement) => {
    expect(boton.querySelector('ng-icon svg')).not.toBeNull();
    return boton.getAttribute('data-icono');
  };

  it('con el sistema en claro: sol y «Cambiar a tema oscuro»; un clic pinta luna y oscuro; nunca el monitor', async () => {
    const { boton, refrescar } = await montar(false);
    expect(boton.getAttribute('data-tema')).toBe('claro');
    expect(boton.getAttribute('aria-label')).toBe('Cambiar a tema oscuro');
    expect(boton.getAttribute('title')).toBe('Cambiar a tema oscuro');
    expect(icono(boton)).toBe('lucideSun');

    boton.click();
    await refrescar();
    expect(raiz().getAttribute('data-theme')).toBe('dark');
    expect(boton.getAttribute('data-tema')).toBe('oscuro');
    expect(boton.getAttribute('aria-label')).toBe('Cambiar a tema claro');
    expect(icono(boton)).toBe('lucideMoon');

    boton.click();
    await refrescar();
    expect(raiz().getAttribute('data-theme')).toBe('light');
    expect(icono(boton)).toBe('lucideSun');
    expect(boton.outerHTML).not.toContain('lucideMonitor');
  });

  it('con el sistema en oscuro: luna y «Cambiar a tema claro»; un clic deja claro', async () => {
    const { boton, refrescar } = await montar(true);
    expect(icono(boton)).toBe('lucideMoon');
    expect(boton.getAttribute('aria-label')).toBe('Cambiar a tema claro');
    boton.click();
    await refrescar();
    expect(raiz().getAttribute('data-theme')).toBe('light');
    expect(boton.getAttribute('data-tema')).toBe('claro');
  });
});
