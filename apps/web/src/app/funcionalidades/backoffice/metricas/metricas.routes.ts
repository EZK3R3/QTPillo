import type { Routes } from '@angular/router';

import { proveedoresGraficas } from '../../../compartido/graficas/proveedores-graficas';

/** `/backoffice/metricas` (V/A por el `canMatch` del padre). ECharts entra aquí, en el chunk de métricas (DA-15). */
export const METRICAS_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Métricas de la aplicación — QTPillo',
    providers: proveedoresGraficas(),
    loadComponent: () => import('./metricas.component').then((m) => m.MetricasComponent),
  },
];
