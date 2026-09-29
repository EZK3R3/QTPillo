import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injector, inject, provideAppInitializer, type EnvironmentProviders, type Provider } from '@angular/core';

import { iniciarAplicador } from './aplicador-accesibilidad';

/**
 * Proveedores de las preferencias de accesibilidad (contrato I3), que `app.config.ts` añade al arranque en las tres
 * superficies: un inicializador que lee `qtpillo.accesibilidad` y aplica los atributos `data-*` en `<html>` antes del
 * primer render de las rutas, y los vuelve a aplicar si otra pestaña cambia los ajustes. Si lo guardado tiene
 * `voz.leer_seleccion` activa (ahora o cuando otra pestaña la activa), con la aplicación ociosa carga con `import()`
 * el activador del lector de la selección. Solo este aplicador va en el bundle inicial: `PreferenciasAccesibilidadService`,
 * el panel, el lector y las páginas llegan diferidos con quien los usa.
 */
export function proveedoresAccesibilidad(): (Provider | EnvironmentProviders)[] {
  return [
    provideAppInitializer(() => {
      const documento = inject(DOCUMENT);
      const injector = inject(Injector);
      let pedido = false;
      const alLeer = (guardadas: Readonly<Record<string, unknown>>): void => {
        if (pedido || (guardadas['voz'] as { leer_seleccion?: unknown } | null | undefined)?.leer_seleccion !== true) return;
        pedido = true;
        const cargar = (): void => {
          import('./activador-lector-seleccion').then(
            (m) => m.activarLectorSeleccion(injector),
            () => (pedido = false),
          );
        };
        const ventana = documento.defaultView;
        if (ventana?.requestIdleCallback) ventana.requestIdleCallback(cargar, { timeout: 4000 });
        else setTimeout(cargar, 1500);
      };
      inject(DestroyRef).onDestroy(iniciarAplicador(documento, alLeer));
    }),
  ];
}
