import { inject, provideAppInitializer, type EnvironmentProviders, type Provider } from '@angular/core';

import type { Superficie } from '../superficie/superficie';
import { MedicionService } from './medicion.service';
import { PUERTO_MEDICION } from './puerto-medicion';

/**
 * Superficie fijada en compilación por la configuración `portal` o `backoffice` (`define` de scripts/construir.mjs). Sin
 * ella (`todo`, `ng serve`, `ng test`) no existe.
 */
declare const QX_SUPERFICIE: Superficie | undefined;

/**
 * Proveedores de la medición de uso (contrato I7), que `app.config.ts` añade al arranque: `PUERTO_MEDICION` apunta a
 * `MedicionService` y un inicializador lo crea para que siga el permiso desde la primera pantalla. En el build de la
 * superficie `backoffice` no hay medición: la condición en línea se pliega con el `define` y el puerto queda con el
 * adaptador nulo. El servicio solo pesa lo imprescindible en el bundle inicial; el recolector llega con `import()`
 * cuando hay permiso.
 */
export function proveedoresMedicion(): (Provider | EnvironmentProviders)[] {
  if (typeof QX_SUPERFICIE !== 'undefined' && QX_SUPERFICIE === 'backoffice') return [];
  return [
    { provide: PUERTO_MEDICION, useExisting: MedicionService },
    provideAppInitializer(() => {
      inject(MedicionService);
    }),
  ];
}
