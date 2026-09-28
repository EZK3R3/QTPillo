import type { Routes } from '@angular/router';

/**
 * Términos y condiciones de uso. Ruta pública del portal y de `todo` (nunca del backoffice): sin guardas ni sesión.
 */
export const TERMINOS_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Términos y condiciones — QTPillo',
    loadComponent: () => import('./terminos.component').then((m) => m.TerminosComponent),
  },
];
