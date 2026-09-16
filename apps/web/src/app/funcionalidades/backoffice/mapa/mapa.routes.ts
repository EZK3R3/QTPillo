import type { Routes } from '@angular/router';

import { proveedoresGraficas } from '../../../compartido/graficas/proveedores-graficas';

/** `/backoffice/mapa` (V/A por el `canMatch` del padre). ECharts entra aquí, en el chunk del mapa (DA-15). */
export const MAPA_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Mapa de calor — QTPillo',
    providers: proveedoresGraficas(),
    loadComponent: () => import('./mapa-calor.component').then((m) => m.MapaCalorComponent),
  },
];
