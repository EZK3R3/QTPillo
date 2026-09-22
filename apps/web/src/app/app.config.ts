import {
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
import { TRASPASO_SESION } from './compartido/clientes/traspaso-sesion';
import { TraspasoSesionService } from './compartido/clientes/traspaso-sesion.service';
import { ActualizacionPwaService } from './compartido/pwa/actualizacion-pwa.service';
import { InstalacionPwaService } from './compartido/pwa/instalacion-pwa.service';
import { PurgaColaArranqueService } from './funcionalidades/captura/servicios/purga-arranque.service';

export const appConfig: ApplicationConfig = {
  providers: [
    // DA-39: el primer inicializador captura el fragmento de traspaso y lo quita del historial antes de que arranquen
    // el router y el cliente Supabase (auth-js además lo ignora: `detectSessionInUrl` excluye `type=traspaso`).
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
    // Contrato 2↔3 (DA-38/DA-39): con el backoffice en otro origen, «Ir al backoffice» lleva la sesión del personal
    // en un fragmento efímero; en el mismo origen `NavegacionBackofficeService` navega sin pedirlo.
    { provide: TRASPASO_SESION, useExisting: TraspasoSesionService },
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    // N-05 / DA-32: purga de la cola al arrancar, sin crear sesión y sin bloquear el arranque.
    provideAppInitializer(() => {
      void inject(PurgaColaArranqueService).ejecutar();
    }),
    // DA-44 / DA-45: el evento de instalación se guarda desde el arranque (antes de que el navegador
    // muestre su mini-infobar) y las versiones nuevas del service worker se ofrecen con confirmación.
    provideAppInitializer(() => {
      inject(InstalacionPwaService).iniciar();
      inject(ActualizacionPwaService).iniciar();
    }),
  ],
};
