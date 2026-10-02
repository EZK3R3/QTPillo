import type { Routes } from '@angular/router';

import { proveedoresGraficas } from '../../../compartido/graficas/proveedores-graficas';

/** `/backoffice/mapa` (V/A por el `canMatch` del padre): el mapa territorial. ECharts entra aquí, en el chunk del mapa (DA-15). */
export const MAPA_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Mapa de reportes — QTPillo',
    providers: proveedoresGraficas(),
    loadComponent: () => import('./mapa-vistas.component').then((m) => m.MapaVistasComponent),
  },
];
