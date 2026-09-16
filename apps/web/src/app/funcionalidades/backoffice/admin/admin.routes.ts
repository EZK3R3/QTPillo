import type { Routes } from '@angular/router';

export interface SeccionAdmin {
  readonly ruta: string;
  readonly etiqueta: string;
}

/** Las ocho secciones de administración, en el orden de la navegación del shell. */
export const SECCIONES_ADMIN: readonly SeccionAdmin[] = [
  { ruta: 'catalogos', etiqueta: 'Catálogos' },
  { ruta: 'roles', etiqueta: 'Roles' },
  { ruta: 'perfiles', etiqueta: 'Perfiles de ejecución' },
  { ruta: 'configuraciones', etiqueta: 'Configuraciones' },
  { ruta: 'clientes', etiqueta: 'Clientes de integración' },
  { ruta: 'claves', etiqueta: 'Claves de firma' },
  { ruta: 'simulacion', etiqueta: 'Simulación' },
  { ruta: 'auditoria', etiqueta: 'Auditoría' },
];

const titulo = (seccion: string): string => `Administración · ${seccion} — QTPillo`;

/**
 * `/backoffice/admin/**` (solo administrador: `rolGuard(['administrador'])` en `backoffice.routes.ts`).
 * `AdminShellComponent` pinta la navegación y un `<router-outlet>`; `''` redirige a `catalogos`.
 */
export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./admin-shell.component').then((m) => m.AdminShellComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'catalogos' },
      {
        path: 'catalogos',
        title: titulo('Catálogos'),
        loadComponent: () => import('./admin-catalogos.component').then((m) => m.AdminCatalogosComponent),
      },
      {
        path: 'roles',
        title: titulo('Roles'),
        loadComponent: () => import('./admin-roles.component').then((m) => m.AdminRolesComponent),
      },
      {
        path: 'perfiles',
        title: titulo('Perfiles de ejecución'),
        loadComponent: () => import('./admin-perfiles.component').then((m) => m.AdminPerfilesComponent),
      },
      {
        path: 'configuraciones',
        title: titulo('Configuraciones'),
        loadComponent: () => import('./admin-configuraciones.component').then((m) => m.AdminConfiguracionesComponent),
      },
      {
        path: 'clientes',
        title: titulo('Clientes de integración'),
        loadComponent: () => import('./admin-clientes.component').then((m) => m.AdminClientesComponent),
      },
      {
        path: 'claves',
        title: titulo('Claves de firma'),
        loadComponent: () => import('./admin-claves.component').then((m) => m.AdminClavesComponent),
      },
      {
        path: 'simulacion',
        title: titulo('Simulación'),
        loadComponent: () => import('./admin-simulacion.component').then((m) => m.AdminSimulacionComponent),
      },
      {
        path: 'auditoria',
        title: titulo('Auditoría'),
        loadComponent: () => import('./admin-auditoria.component').then((m) => m.AdminAuditoriaComponent),
      },
    ],
  },
];
