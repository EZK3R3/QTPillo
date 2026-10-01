import type { Routes } from '@angular/router';

import { rolGuard } from '../../../compartido/guards/rol.guard';
import { ClaveApiService } from './clave-api.service';

const titulo = (seccion: string): string => `Integración · ${seccion} — QTPillo`;

/**
 * `/backoffice/integracion/**` (validador y administrador; el `rolGuard` de la ruta padre ya filtró).
 * Salud y auditoría las ve todo el backoffice; clientes, playground y escenarios son de administración y
 * repiten `rolGuard(['administrador'])` con una ruta hermana que pinta «sin acceso» en la misma URL.
 *
 * `ClaveApiService` se provee aquí: su inyector —y con él la api key en memoria— se destruye al salir de la
 * consola. Todo carga con `loadComponent`, así el bundle inicial no crece.
 */
export const INTEGRACION_ROUTES: Routes = [
  {
    path: '',
    providers: [ClaveApiService],
    loadComponent: () => import('./integracion-shell.component').then((m) => m.IntegracionShellComponent),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: titulo('Salud'),
        loadComponent: () => import('./salud.component').then((m) => m.SaludComponent),
      },
      {
        path: 'auditoria',
        title: titulo('Auditoría'),
        loadComponent: () => import('./auditoria-integracion.component').then((m) => m.AuditoriaIntegracionComponent),
      },
      {
        path: 'envios',
        title: titulo('Envíos'),
        loadComponent: () => import('./envios.component').then((m) => m.EnviosComponent),
      },
      {
        path: 'clientes',
        canMatch: [rolGuard(['administrador'])],
        title: titulo('Clientes'),
        loadComponent: () => import('../admin/admin-clientes.component').then((m) => m.AdminClientesComponent),
      },
      {
        path: 'playground',
        canMatch: [rolGuard(['administrador'])],
        title: titulo('Playground'),
        loadComponent: () => import('./playground.component').then((m) => m.PlaygroundComponent),
      },
      {
        path: 'escenarios',
        canMatch: [rolGuard(['administrador'])],
        title: titulo('Escenarios'),
        loadComponent: () => import('./escenarios.component').then((m) => m.EscenariosComponent),
      },
      {
        path: '**',
        title: 'Sin acceso — QTPillo',
        loadComponent: () => import('../../acceso/sin-acceso.component').then((m) => m.SinAccesoComponent),
      },
    ],
  },
];
