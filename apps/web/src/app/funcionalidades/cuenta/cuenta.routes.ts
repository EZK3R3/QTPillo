import type { Routes } from '@angular/router';

/**
 * `/mi-cuenta` (DA-18): sin guard y sin `proveedoresCaptura()`. Abrir la pantalla nunca crea una sesión;
 * solo la lee.
 */
export const CUENTA_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Mi cuenta — QTPillo',
    loadComponent: () => import('./mi-cuenta.component').then((m) => m.MiCuentaComponent),
  },
];
