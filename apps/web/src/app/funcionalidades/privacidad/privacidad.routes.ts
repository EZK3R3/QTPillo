import type { Routes } from '@angular/router';

/**
 * Centro de privacidad y política de privacidad. Ruta pública del portal y de `todo` (nunca del backoffice): sin
 * guardas ni sesión.
 */
export const PRIVACIDAD_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Centro de privacidad — QTPillo',
    loadComponent: () => import('./centro-privacidad.component').then((m) => m.CentroPrivacidadComponent),
  },
  {
    path: 'politica',
    title: 'Política de privacidad — QTPillo',
    loadComponent: () => import('./politica.component').then((m) => m.PoliticaComponent),
  },
];
