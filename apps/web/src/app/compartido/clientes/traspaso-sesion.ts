import { InjectionToken } from '@angular/core';

/**
 * Contrato 2↔3 del traspaso de sesión al backoffice en otro dominio (DA-38, DA-39).
 *
 * `preparar()` devuelve el fragmento `#access_token=…&type=traspaso` que el backoffice consume en `/entrar`, o `null`
 * si no hay una sesión de validador o administrador que traspasar. `NavegacionBackofficeService` lo añade a la URL del
 * backoffice sin interpretarlo. Este change provee `TraspasoSesionNulo` (siempre `null`: el backoffice pide entrar);
 * `reto1-backoffice-separado` sustituye el provider de `TRASPASO_SESION` en `app.config.ts` por su servicio real sin
 * tocar la navegación.
 */
export interface TraspasoSesion {
  preparar(): Promise<string | null>;
}

/** Nunca traspasa: no hay tokens que salgan de esta pestaña. */
export class TraspasoSesionNulo implements TraspasoSesion {
  preparar(): Promise<string | null> {
    return Promise.resolve(null);
  }
}

/** Implementación vigente del traspaso. Por defecto la nula; `app.config.ts` declara el provider explícito. */
export const TRASPASO_SESION = new InjectionToken<TraspasoSesion>('TRASPASO_SESION', {
  providedIn: 'root',
  factory: () => new TraspasoSesionNulo(),
});
