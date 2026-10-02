import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { CicloSesionService } from './ciclo-sesion';

describe('CicloSesionService', () => {
  it('avisa a cada oyente; uno que falla no impide los demás; retirar deja de avisar', () => {
    const ciclo = TestBed.inject(CicloSesionService);
    const primero = vi.fn(() => {
      throw new Error('fallo sintético');
    });
    const segundo = vi.fn();
    const retirar = ciclo.alCambiarDeUsuario(primero);
    ciclo.alCambiarDeUsuario(segundo);
    ciclo.notificarCambioDeUsuario();
    expect(primero).toHaveBeenCalledTimes(1);
    expect(segundo).toHaveBeenCalledTimes(1);
    retirar();
    ciclo.notificarCambioDeUsuario();
    expect(primero).toHaveBeenCalledTimes(1);
    expect(segundo).toHaveBeenCalledTimes(2);
  });
});
