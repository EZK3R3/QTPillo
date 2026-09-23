import { vi } from 'vitest';
import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ENTORNO_PWA } from './entorno-pwa';

describe('ENTORNO_PWA (fábrica por defecto)', () => {
  it('lee el navegador real: UA, toques, standalone, matchMedia, localStorage y reloj', () => {
    const entorno = TestBed.inject(ENTORNO_PWA);
    expect(entorno.ventana).toBe(window);
    expect(entorno.userAgent).toBe(navigator.userAgent);
    expect(entorno.maxTouchPoints).toBe(navigator.maxTouchPoints ?? 0);
    expect(entorno.almacen).toBe(window.localStorage);
    expect(Math.abs(entorno.ahora() - Date.now())).toBeLessThan(1000);
  });

  it('usa matchMedia de la ventana cuando existe', () => {
    const matchMedia = vi.fn(() => ({ matches: true }));
    const ventana = { navigator: { userAgent: 'UA', maxTouchPoints: 2, standalone: true }, matchMedia, location: { reload: vi.fn() } };
    TestBed.configureTestingModule({ providers: [{ provide: DOCUMENT, useValue: { defaultView: ventana } }] });
    const entorno = TestBed.inject(ENTORNO_PWA);
    expect(entorno.standalone).toBe(true);
    expect(entorno.maxTouchPoints).toBe(2);
    expect(entorno.matchMedia?.('(display-mode: standalone)').matches).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith('(display-mode: standalone)');
    expect(entorno.recargar()).toBe(true);
    expect(ventana.location.reload).toHaveBeenCalledTimes(1);
  });

  it('localStorage bloqueado → almacen null; sin ventana, valores neutros', () => {
    const ventana = {
      navigator: {},
      get localStorage(): Storage {
        throw new Error('SecurityError');
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: DOCUMENT, useValue: { defaultView: ventana } }] });
    expect(TestBed.inject(ENTORNO_PWA).almacen).toBeNull();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: DOCUMENT, useValue: { defaultView: null } }] });
    const vacio = TestBed.inject(ENTORNO_PWA);
    expect(vacio.ventana).toBeNull();
    expect(vacio.userAgent).toBe('');
    expect(vacio.maxTouchPoints).toBe(0);
    expect(vacio.matchMedia).toBeUndefined();
    expect(vacio.almacen).toBeNull();
    expect(vacio.recargar()).toBe(false);
  });
});
