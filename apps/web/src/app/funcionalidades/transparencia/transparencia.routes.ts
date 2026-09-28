import type { Routes } from '@angular/router';

/**
 * Cifras públicas del piloto. Ruta pública del portal y de `todo` (nunca del backoffice): sin guardas ni sesión.
 */
export const TRANSPARENCIA_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Transparencia — QTPillo',
    loadComponent: () => import('./transparencia.component').then((m) => m.TransparenciaPublicaComponent),
  },
];
