import type { Routes } from '@angular/router';

/** Datos de ruta que el layout raíz lee para no pintar cabecera, navegación ni pie. */
export const LAYOUT_DOCUMENTO = 'documento';

/**
 * Verificación pública, sin sesión ni guardas. `/verificar` es una pantalla de la app;
 * `/verificar/:expediente` es un documento (§8.3) con sus propias franjas.
 */
export const VERIFICACION_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Verificar un expediente — QTPillo',
    loadComponent: () => import('./buscar.component').then((m) => m.BuscarComponent),
  },
  {
    path: ':expediente',
    title: 'Verificación pública de expediente — QTPillo',
    data: { layout: LAYOUT_DOCUMENTO },
    loadComponent: () => import('./expediente-publico.component').then((m) => m.ExpedientePublicoComponent),
  },
];
