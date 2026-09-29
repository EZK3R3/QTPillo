import { InjectionToken } from '@angular/core';

import type { EstadoLector, ModoLectura } from './motor-voz.logica';

/** Lo que los atajos de teclado usan del lector. */
export interface LectorDeAtajos {
  estado(): EstadoLector;
  modo(): ModoLectura | null;
  leerSeleccionOPagina(): Promise<EstadoLector>;
  pausar(): void;
  continuar(): void;
  detener(): void;
}

/**
 * Dónde se anota `LectorPaginaService` al crearse. Los atajos llegan con el botón de accesibilidad y sin el lector
 * (que pesa más y solo se carga al usarlo): por aquí controlan también una lectura empezada desde el panel, el
 * asistente o la selección, sin importar el lector.
 */
export const REGISTRO_LECTOR = new InjectionToken<{ lector: LectorDeAtajos | null }>('REGISTRO_LECTOR', {
  providedIn: 'root',
  factory: () => ({ lector: null }),
});
