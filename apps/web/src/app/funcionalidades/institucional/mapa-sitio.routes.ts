import type { Routes } from '@angular/router';

/**
 * Mapa del sitio. Ruta pública del portal y de `todo` (nunca del backoffice): sin guardas ni sesión.
 */
export const MAPA_SITIO_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Mapa del sitio — QTPillo',
    loadComponent: () => import('./mapa-sitio.component').then((m) => m.MapaSitioComponent),
  },
];
