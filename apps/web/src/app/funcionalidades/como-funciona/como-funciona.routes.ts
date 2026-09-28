import type { Routes } from '@angular/router';

/**
 * Guía de uso en lectura fácil. Ruta pública del portal y de `todo` (nunca del backoffice): sin guardas ni sesión.
 */
export const COMO_FUNCIONA_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Cómo funciona — QTPillo',
    loadComponent: () => import('./como-funciona.component').then((m) => m.ComoFuncionaComponent),
  },
];
