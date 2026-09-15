import type { Routes } from '@angular/router';

import { rolGuard } from '../../compartido/guards/rol.guard';

/**
 * Rutas hijas del backoffice (validador y administrador; `canMatch` en app.routes.ts).
 * `admin` tiene su propio `rolGuard(['administrador'])`; si no coincide, la ruta hermana pinta
 * «sin acceso» antes de que `:id` pueda capturar la palabra «admin». La RLS es la barrera real.
 */
export const BACKOFFICE_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Bandeja de validación — QTPillo',
    loadComponent: () => import('./bandeja.component').then((m) => m.BandejaComponent),
  },
  {
    path: 'admin',
    canMatch: [rolGuard(['administrador'])],
    title: 'Administración — QTPillo',
    loadComponent: () => import('./admin.component').then((m) => m.AdminComponent),
  },
  {
    path: 'admin',
    title: 'Sin acceso — QTPillo',
    loadComponent: () => import('../acceso/sin-acceso.component').then((m) => m.SinAccesoComponent),
  },
  {
    path: ':id',
    title: 'Expediente — QTPillo',
    loadComponent: () => import('./expediente.component').then((m) => m.ExpedienteComponent),
  },
];
