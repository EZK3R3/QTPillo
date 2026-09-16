import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CLAVE_TEMA, TemaService } from './tema.service';

/** E1 — modo oscuro (§12) con conmutador: sistema → claro → oscuro, `data-theme` en <html> y preferencia persistida. */
describe('TemaService', () => {
  const ventana = () => document.defaultView as Window;
  const raiz = () => document.documentElement;

  function limpiar(): void {
    ventana().localStorage.clear();
    raiz().removeAttribute('data-theme');
  }

  beforeEach(limpiar);
  afterEach(() => {
    limpiar();
    delete (ventana() as unknown as Record<string, unknown>)['matchMedia'];
  });

  function crear(): TemaService {
    const tema = TestBed.inject(TemaService);
    TestBed.tick();
    return tema;
  }

  it('sin preferencia guardada sigue al sistema: sin data-theme ni clave en localStorage', () => {
    const tema = crear();
    expect(tema.preferencia()).toBe('sistema');
    expect(raiz().hasAttribute('data-theme')).toBe(false);
    expect(ventana().localStorage.getItem(CLAVE_TEMA)).toBeNull();
  });

  it('alternar rota sistema → claro → oscuro → sistema, aplica data-theme y persiste la elección', () => {
    const tema = crear();

    tema.alternar();
    TestBed.tick();
    expect(raiz().getAttribute('data-theme')).toBe('light');
    expect(ventana().localStorage.getItem(CLAVE_TEMA)).toBe('claro');

    tema.alternar();
    TestBed.tick();
    expect(raiz().getAttribute('data-theme')).toBe('dark');
    expect(ventana().localStorage.getItem(CLAVE_TEMA)).toBe('oscuro');
    expect(tema.efectivo()).toBe('oscuro');

    tema.alternar();
    TestBed.tick();
    expect(raiz().hasAttribute('data-theme')).toBe(false);
    expect(ventana().localStorage.getItem(CLAVE_TEMA)).toBeNull();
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

  it('en modo sistema el tema efectivo lo decide prefers-color-scheme', () => {
    Object.defineProperty(ventana(), 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((consulta: string) => ({ matches: consulta === '(prefers-color-scheme: dark)' })),
    });
    const tema = crear();
    expect(tema.preferencia()).toBe('sistema');
    expect(tema.efectivo()).toBe('oscuro');
  });
});
