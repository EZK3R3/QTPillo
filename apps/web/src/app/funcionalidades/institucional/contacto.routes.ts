import type { Routes } from '@angular/router';

/**
 * Canales de contacto y PQRSD. Ruta pública del portal y de `todo` (nunca del backoffice): sin guardas ni sesión.
 */
export const CONTACTO_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Contacto y PQRSD — QTPillo',
    loadComponent: () => import('./contacto.component').then((m) => m.ContactoComponent),
  },
];
