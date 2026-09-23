import { inject } from '@angular/core';
import { Router, type CanMatchFn, type UrlSegment } from '@angular/router';

import { SesionService, type RolUsuario } from '../clientes/sesion.service';

/** Pantalla de entrada del personal. */
export const RUTA_ENTRAR = '/entrar';

/**
 * `canMatch` por rol de `perfiles.rol`. Espera a que la sesión persistida termine de cargar y:
 * - sin sesión o con sesión anónima → `/entrar?volver=<url intentada>`;
 * - con cuenta y rol no permitido → `false`: el router sigue con la ruta hermana siguiente, que
 *   pinta «sin acceso» sin cambiar la URL;
 * - con rol permitido → `true`.
 * El front solo oculta: la RLS es la barrera real.
 */
export function rolGuard(permitidos: readonly RolUsuario[]): CanMatchFn {
  return async (_ruta, segmentos) => {
    const sesion = inject(SesionService);
    const router = inject(Router);
    await sesion.listo();
    if (!sesion.tieneSesion() || sesion.esAnonimo()) {
      return router.createUrlTree([RUTA_ENTRAR], { queryParams: { volver: urlIntentada(router, segmentos) } });
    }
    // Justo tras entrar, la lectura de `perfiles.rol` puede no haber llegado todavía (compite con el
    // `SIGNED_IN` de onAuthStateChange): con una cuenta real y rol nulo se relee antes de negar.
    const rol = sesion.rol() ?? (await sesion.refrescarRol());
    return rol !== null && permitidos.includes(rol);
  };
}

/** URL completa de la navegación en curso; sin navegación (pruebas), la reconstruye con los segmentos. */
export function urlIntentada(router: Router, segmentos: readonly UrlSegment[]): string {
  const navegacion = router.currentNavigation();
  if (navegacion) return router.serializeUrl(navegacion.extractedUrl);
  return `/${segmentos.map((s) => s.path).join('/')}`;
}
