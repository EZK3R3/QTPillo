import type { Routes } from '@angular/router';

/**
 * Declaración de accesibilidad. Ruta pública del portal y de `todo` (nunca del backoffice): sin guardas ni sesión.
 */
export const ACCESIBILIDAD_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Accesibilidad — QTPillo',
    loadComponent: () => import('./accesibilidad.component').then((m) => m.AccesibilidadComponent),
  },
];
