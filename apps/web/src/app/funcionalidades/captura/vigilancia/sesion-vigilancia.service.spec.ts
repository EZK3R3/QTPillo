import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type AlmacenVigilancia, claveSesiones } from './limites-vigilancia';
import { ALMACEN_VIGILANCIA_KEY, DURACION_SESION_MS, SesionVigilanciaService } from './sesion-vigilancia.service';

/** Almacén en memoria para fijar los contadores sin tocar el navegador. */
function almacenFalso(sesionesHoy = 0): AlmacenVigilancia {
  const datos = new Map<string, string>([[claveSesiones(), String(sesionesHoy)]]);
  return {
    getItem: (clave) => datos.get(clave) ?? null,
    setItem: (clave, valor) => {
      datos.set(clave, valor);
    },
  };
}

function crear(almacen: AlmacenVigilancia = almacenFalso()): SesionVigilanciaService {
  TestBed.configureTestingModule({
    providers: [SesionVigilanciaService, { provide: ALMACEN_VIGILANCIA_KEY, useValue: almacen }],
  });
  return TestBed.inject(SesionVigilanciaService);
}

function visibilidad(valor: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: valor });
}

describe('SesionVigilanciaService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibilidad('visible');
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    visibilidad('visible');
  });

  it('inicia en inactiva y arranca una sesión de vigilancia', () => {
    const sesion = crear();
    expect(sesion.estado()).toBe('inactiva');
    expect(sesion.restanteMs()).toBe(DURACION_SESION_MS);
    sesion.iniciar();
    expect(sesion.estado()).toBe('vigilando');
    expect(sesion.clipsSesion()).toBe(0);
  });

  it('al tercer clip termina la sesión con motivo tres_clips', () => {
    const sesion = crear();
    sesion.iniciar();
    sesion.registrarClip();
    sesion.registrarClip();
    expect(sesion.estado()).toBe('vigilando');
    sesion.registrarClip();
    expect(sesion.clipsSesion()).toBe(3);
    expect(sesion.estado()).toBe('finalizada');
    expect(sesion.motivoFin()).toBe('tres_clips');
  });

  it('a los 15 minutos termina con motivo tiempo y permite abrir otra sesión', () => {
    const sesion = crear();
    sesion.iniciar();
    vi.advanceTimersByTime(DURACION_SESION_MS + 1000);
    expect(sesion.estado()).toBe('finalizada');
    expect(sesion.motivoFin()).toBe('tiempo');
    expect(sesion.restanteMs()).toBe(0);
    sesion.iniciar();
    expect(sesion.estado()).toBe('vigilando');
    expect(sesion.restanteMs()).toBe(DURACION_SESION_MS);
  });

  it('al ocultarse la app pausa con aviso y reanuda sin perder el conteo', () => {
    const sesion = crear();
    sesion.iniciar();
    sesion.registrarClip();
    vi.advanceTimersByTime(5000);
    const restanteAntes = sesion.restanteMs();
    visibilidad('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sesion.estado()).toBe('pausada');
    expect(sesion.aviso()).toBeTruthy();
    // Estando en pausa el tiempo no corre.
    vi.advanceTimersByTime(30_000);
    expect(sesion.restanteMs()).toBe(restanteAntes);
    visibilidad('visible');
    sesion.reanudar();
    expect(sesion.estado()).toBe('vigilando');
    expect(sesion.clipsSesion()).toBe(1);
    expect(sesion.aviso()).toBeNull();
  });

  it('al volver a primer plano reanuda la sesión pausada sin pedir otra acción', () => {
    const sesion = crear();
    sesion.iniciar();
    sesion.registrarClip();
    visibilidad('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sesion.estado()).toBe('pausada');
    visibilidad('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(sesion.estado()).toBe('vigilando');
    expect(sesion.aviso()).toBeNull();
    expect(sesion.clipsSesion()).toBe(1);
  });

  it('no inicia una cuarta sesión del día y expone el mensaje del límite', () => {
    const sesion = crear(almacenFalso(3));
    sesion.iniciar();
    expect(sesion.estado()).toBe('inactiva');
    expect(sesion.limiteDiario()).toBe(true);
    expect(sesion.mensajeLimite()).toContain('3 sesiones');
  });

  it('iniciar y abandonar sin clips no consume sesiones del día', () => {
    const almacen = almacenFalso();
    const sesion = crear(almacen);
    for (let i = 0; i < 3; i += 1) {
      sesion.iniciar();
      sesion.finalizar('abandono');
    }
    expect(Number(almacen.getItem(claveSesiones()))).toBe(0);
    // La cuarta apertura sin clips sigue permitida.
    sesion.iniciar();
    expect(sesion.estado()).toBe('vigilando');
  });

  it('la sesión consume cupo recién con su primer clip: la cuarta con capturas bloquea', () => {
    const almacen = almacenFalso();
    const sesion = crear(almacen);
    for (let i = 0; i < 3; i += 1) {
      sesion.iniciar();
      sesion.registrarClip();
      sesion.finalizar('manual');
    }
    expect(Number(almacen.getItem(claveSesiones()))).toBe(3);
    sesion.iniciar();
    expect(sesion.estado()).toBe('inactiva');
    expect(sesion.limiteDiario()).toBe(true);
  });

  it('finalizar("manual") cierra la sesión y es idempotente', () => {
    const sesion = crear();
    sesion.iniciar();
    sesion.finalizar('manual');
    expect(sesion.estado()).toBe('finalizada');
    expect(sesion.motivoFin()).toBe('manual');
    // Un segundo cierre no pisa el motivo original.
    sesion.finalizar('tiempo');
    expect(sesion.motivoFin()).toBe('manual');
  });

  it('funciona sin Screen Wake Lock y libera la señal al terminar', async () => {
    const liberar = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ liberar }));
    Object.defineProperty(globalThis.navigator, 'wakeLock', { configurable: true, value: { request } });
    const sesion = crear();
    sesion.iniciar();
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledWith('screen');
    sesion.finalizar('abandono');
    await vi.advanceTimersByTimeAsync(0);
    expect(liberar).toHaveBeenCalled();
    Object.defineProperty(globalThis.navigator, 'wakeLock', { configurable: true, value: undefined });
  });

  it('sin Screen Wake Lock la sesión sigue funcionando', () => {
    Object.defineProperty(globalThis.navigator, 'wakeLock', { configurable: true, value: undefined });
    const sesion = crear();
    expect(() => sesion.iniciar()).not.toThrow();
    expect(sesion.estado()).toBe('vigilando');
  });
});
