import type { Routes } from '@angular/router';

/** Superficie ciudadana de información normativa. Pública: sin guardas ni sesión. */
export const INFRACCIONES_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Infracciones — QTPillo',
    loadComponent: () => import('./catalogo.component').then((m) => m.CatalogoComponent),
  },
  {
    path: 'pico-y-placa',
    title: 'Pico y placa — QTPillo',
    loadComponent: () => import('./pico-placa.component').then((m) => m.PicoPlacaComponent),
  },
  {
    path: 'transparencia',
    title: 'Qué pasa con tu foto — QTPillo',
    loadComponent: () => import('./transparencia.component').then((m) => m.TransparenciaComponent),
  },
];
