import { Injector, inject } from '@angular/core';
import { Router, type CanMatchFn } from '@angular/router';

import { urlIntentada } from './rol.guard';

/**
 * `canMatch` del portal (DA-54) para `/backoffice/**` y `/entrar`: sustituye la navegación por el origen del backoffice
 * con la misma ruta como `volver` (`/entrar?volver=x` conserva `x`, validada con `destinoSeguro`) y con el traspaso de
 * sesión cuando lo hay (`NavegacionBackofficeService.irAlBackoffice`). Devuelve siempre `false`: el portal no tiene
 * chunks del backoffice que cargar.
 */
export const salidaAlBackoffice: CanMatchFn = async (_ruta, segmentos) => {
  const router = inject(Router);
  const injector = inject(Injector);
  const url = urlIntentada(router, segmentos);
  const { salirAlBackoffice } = await import('./salida-backoffice');
  await salirAlBackoffice(injector, router, url);
  return false;
};
