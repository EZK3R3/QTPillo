import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { PurgaColaArranqueService } from './purga-arranque.service';
import { cargarPurga, purgarColaDiferida, type CargadorPurga } from './purga-diferida';

/** N-05 / DA-32: la purga al arrancar llega con `import()` y usa la instancia raíz del servicio. */
describe('purgarColaDiferida', () => {
  it('carga el módulo, ejecuta la purga de la instancia raíz y devuelve lo borrado', async () => {
    const ejecutar = vi.fn(async () => 3);
    TestBed.configureTestingModule({ providers: [{ provide: PurgaColaArranqueService, useValue: { ejecutar } }] });
    const cargar = vi.fn<CargadorPurga>(cargarPurga);

    expect(await purgarColaDiferida(TestBed.inject(EnvironmentInjector), cargar)).toBe(3);
    expect(cargar).toHaveBeenCalledTimes(1);
    expect(ejecutar).toHaveBeenCalledTimes(1);
  });

  it('propaga el fallo de carga del módulo sin ejecutar nada', async () => {
    const ejecutar = vi.fn(async () => 0);
    TestBed.configureTestingModule({ providers: [{ provide: PurgaColaArranqueService, useValue: { ejecutar } }] });
    const cargar: CargadorPurga = () => Promise.reject(new Error('chunk no disponible'));

    await expect(purgarColaDiferida(TestBed.inject(EnvironmentInjector), cargar)).rejects.toThrow('chunk no disponible');
    expect(ejecutar).not.toHaveBeenCalled();
  });
});
