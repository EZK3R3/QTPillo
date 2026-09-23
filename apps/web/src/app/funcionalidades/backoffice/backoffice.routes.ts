import type { Routes } from '@angular/router';

import { rolGuard } from '../../compartido/guards/rol.guard';

/**
 * Rutas hijas del backoffice (validador y administrador; `canMatch` en app.routes.ts). Orden: bandeja,
 * `metricas`, `mapa`, `integracion`, `admin` (con `rolGuard(['administrador'])`), `admin` «sin acceso» y `:id`.
 * Si el rol no coincide, la ruta hermana pinta «sin acceso» en la misma URL antes de que `:id` pueda
 * capturar la palabra «admin». `integracion` es la consola de la integración con Innti y SSDD/Dei, y filtra
 * sus propias secciones de administración. `metricas` y `mapa` traen sus propios `providers` con ECharts en
 * `metricas.routes.ts` y `mapa.routes.ts`, así la bandeja no carga las gráficas. La RLS es la barrera real.
 */
export const BACKOFFICE_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Bandeja de validación — QTPillo',
    loadComponent: () => import('./bandeja.component').then((m) => m.BandejaComponent),
  },
  {
    path: 'metricas',
    loadChildren: () => import('./metricas/metricas.routes').then((m) => m.METRICAS_ROUTES),
  },
  {
    path: 'mapa',
    loadChildren: () => import('./mapa/mapa.routes').then((m) => m.MAPA_ROUTES),
  },
  {
    path: 'integracion',
    loadChildren: () => import('./integracion/integracion.routes').then((m) => m.INTEGRACION_ROUTES),
  },
  {
    path: 'admin',
    canMatch: [rolGuard(['administrador'])],
    loadChildren: () => import('./admin/admin.routes').then((m) => m.ADMIN_ROUTES),
  },
  {
    path: 'admin',
    children: [
      {
        path: '**',
        title: 'Sin acceso — QTPillo',
        loadComponent: () => import('../acceso/sin-acceso.component').then((m) => m.SinAccesoComponent),
      },
    ],
  },
  {
    path: ':id',
    title: 'Expediente — QTPillo',
    loadComponent: () => import('./expediente.component').then((m) => m.ExpedienteComponent),
  },
];
