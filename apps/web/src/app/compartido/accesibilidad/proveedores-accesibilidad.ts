import { DOCUMENT } from '@angular/common';
import { DestroyRef, inject, provideAppInitializer, type EnvironmentProviders, type Provider } from '@angular/core';

import { iniciarAplicador } from './aplicador-accesibilidad';

/**
 * Proveedores de las preferencias de accesibilidad (contrato I3), que `app.config.ts` añade al arranque en las tres
 * superficies: un inicializador que lee `qtpillo.accesibilidad` y aplica los atributos `data-*` en `<html>` antes del
 * primer render de las rutas, y los vuelve a aplicar si otra pestaña cambia los ajustes. Solo este aplicador y la
 * lógica pura van en el bundle inicial: `PreferenciasAccesibilidadService`, el panel, el lector y las páginas llegan
 * diferidos con quien los usa.
 */
export function proveedoresAccesibilidad(): (Provider | EnvironmentProviders)[] {
  return [
    provideAppInitializer(() => {
      inject(DestroyRef).onDestroy(iniciarAplicador(inject(DOCUMENT)));
    }),
  ];
}
