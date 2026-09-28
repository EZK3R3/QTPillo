import type { Routes } from '@angular/router';

/**
 * Derechos de autor y licencias. Ruta pública del portal y de `todo` (nunca del backoffice): sin guardas ni sesión.
 */
export const DERECHOS_AUTOR_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Derechos de autor — QTPillo',
    loadComponent: () => import('./derechos-autor.component').then((m) => m.DerechosAutorComponent),
  },
];
