import type { Injector } from '@angular/core';

import { LectorSeleccionService } from './lector-seleccion.service';

/**
 * Llega con `import()` desde `proveedoresAccesibilidad()` cuando la preferencia `voz.leer_seleccion` está guardada
 * activa (al arrancar o porque otra pestaña la activó): crea `LectorSeleccionService`, que engancha sus oyentes y los
 * sigue según la preferencia. Así el lector, sus motores y el servicio de preferencias no pesan en el bundle inicial.
 */
export function activarLectorSeleccion(injector: Injector): void {
  injector.get(LectorSeleccionService);
}
