import type { Routes } from '@angular/router';

import { ROLES_BACKOFFICE } from './compartido/clientes/sesion.service';
import { rolGuard } from './compartido/guards/rol.guard';

/**
 * Rutas de la única app (lazy por pantalla). El backoffice se oculta por `canMatch` con el rol de
 * `perfiles.rol`; la RLS es la barrera real. Cada pantalla expone `data-testid="pantalla-<ruta>"`
 * para las pruebas. `/mi-cuenta` no lleva guard y abrirla no crea sesión.
 */
export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'QTPillo — Foto-detección ciudadana',
    loadComponent: () => import('./inicio/inicio.component').then((m) => m.InicioComponent),
  },
  {
    path: 'reportar',
    loadChildren: () => import('./funcionalidades/captura/captura.routes').then((m) => m.CAPTURA_ROUTES),
  },
  {
    path: 'mis-reportes',
    loadChildren: () =>
      import('./funcionalidades/seguimiento/seguimiento.routes').then((m) => m.SEGUIMIENTO_ROUTES),
  },
  {
    path: 'mi-cuenta',
    loadChildren: () => import('./funcionalidades/cuenta/cuenta.routes').then((m) => m.CUENTA_ROUTES),
  },
  {
    path: 'infracciones',
    loadChildren: () =>
      import('./funcionalidades/infracciones/infracciones.routes').then((m) => m.INFRACCIONES_ROUTES),
  },
  {
    path: 'backoffice',
    children: [
      {
        path: '',
        canMatch: [rolGuard(ROLES_BACKOFFICE)],
        loadChildren: () => import('./funcionalidades/backoffice/backoffice.routes').then((m) => m.BACKOFFICE_ROUTES),
      },
      {
        path: '**',
        title: 'Sin acceso — QTPillo',
        loadComponent: () => import('./funcionalidades/acceso/sin-acceso.component').then((m) => m.SinAccesoComponent),
      },
    ],
  },
  {
    path: 'entrar',
    title: 'Entrar al backoffice — QTPillo',
    loadComponent: () => import('./funcionalidades/acceso/entrar.component').then((m) => m.EntrarComponent),
  },
  {
    path: 'verificar',
    loadChildren: () =>
      import('./funcionalidades/verificacion/verificacion.routes').then((m) => m.VERIFICACION_ROUTES),
  },
  { path: '**', redirectTo: '' },
];
