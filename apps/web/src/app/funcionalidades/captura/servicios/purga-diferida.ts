import type { Injector } from '@angular/core';

/** Carga del módulo de la purga; inyectable en las pruebas. */
export type CargadorPurga = () => Promise<typeof import('./purga-arranque.service')>;

export const cargarPurga: CargadorPurga = () => import('./purga-arranque.service');

/**
 * Purga de la cola al arrancar (N-05 / DA-32) sin pesar en el bundle inicial: `PurgaColaArranqueService`, la cola
 * offline, sus tokens e IndexedDB (`idb`) llegan con `import()` y la instancia es la misma de la raíz que después
 * inyecta `qx-cola-pendientes`. `app.config.ts` la dispara sin esperarla. Devuelve las entradas borradas.
 */
export async function purgarColaDiferida(inyector: Injector, cargar: CargadorPurga = cargarPurga): Promise<number> {
  const { PurgaColaArranqueService } = await cargar();
  return inyector.get(PurgaColaArranqueService).ejecutar();
}
