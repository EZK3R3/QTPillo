import {
  Injector,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
  isDevMode,
  type ApplicationConfig,
} from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';

import { routes } from './app.routes';
import { proveedoresAccesibilidad } from './compartido/accesibilidad/proveedores-accesibilidad';
import { TRASPASO_SESION } from './compartido/clientes/traspaso-sesion';
import { TraspasoSesionService } from './compartido/clientes/traspaso-sesion.service';
import { proveedoresMedicion } from './compartido/medicion/proveedores-medicion';
import { ActualizacionPwaService } from './compartido/pwa/actualizacion-pwa.service';
import { InstalacionPwaService } from './compartido/pwa/instalacion-pwa.service';
import type { Superficie } from './compartido/superficie/superficie';
import { purgarColaDiferida } from './funcionalidades/captura/servicios/purga-diferida';

/** Superficie fijada en compilación (como en `app.routes.ts`); sin ella (`todo`, `ng test`) no existe. */
declare const QX_SUPERFICIE: Superficie | undefined;

export const appConfig: ApplicationConfig = {
  providers: [
    // DA-40: el primer inicializador captura el fragmento de traspaso y lo quita del historial antes de que arranquen
    // el router y el cliente Supabase (auth-js nunca lee la URL: `detectSessionInUrl: false` en `OPCIONES_AUTH`).
    provideAppInitializer(() => {
      inject(TraspasoSesionService).capturar();
    }),
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withInMemoryScrolling({ scrollPositionRestoration: 'top', anchorScrolling: 'enabled' }),
    ),
    // Contrato 2↔3 (DA-54/DA-40): con el backoffice en otro origen, «Ir al backoffice» lleva la sesión del personal
    // en un fragmento efímero; en el mismo origen `NavegacionBackofficeService` navega sin pedirlo.
    { provide: TRASPASO_SESION, useExisting: TraspasoSesionService },
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    // N-05 / DA-32: purga de la cola al arrancar, sin crear sesión y sin bloquear el arranque; el servicio y
    // IndexedDB llegan con import() y no pesan en el bundle inicial.
    provideAppInitializer(() => {
      void purgarColaDiferida(inject(Injector));
    }),
    // DA-45 / DA-46: el evento de instalación se guarda desde el arranque (antes de que el navegador
    // muestre su mini-infobar) y las versiones nuevas del service worker se ofrecen con confirmación.
    provideAppInitializer(() => {
      inject(InstalacionPwaService).iniciar();
      inject(ActualizacionPwaService).iniciar();
    }),
    // Cierre por inactividad de la sesión del personal (30 min, aviso 1 min antes): fuera del portal ciudadano. Con el
    // `define` de la superficie, esbuild descarta el import() en el build del portal; el servicio y su aviso llegan en
    // un chunk diferido y deciden con la sesión (`aplicaCierrePorInactividad`).
    provideAppInitializer(() => {
      if (typeof QX_SUPERFICIE !== 'undefined' && QX_SUPERFICIE === 'portal') return;
      const injector = inject(Injector);
      void import('./compartido/inactividad/cierre-inactividad.service').then((m) => injector.get(m.CierreInactividadService).iniciar());
    }),
    // Preferencias de accesibilidad de la persona (contrato I3), aplicadas en <html> antes del primer render de rutas.
    ...proveedoresAccesibilidad(),
    // Medición de uso anónima y opcional (contrato I7): sin proveedores, `PUERTO_MEDICION` descarta todo evento.
    ...proveedoresMedicion(),
  ],
};
