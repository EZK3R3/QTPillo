import type { Routes } from '@angular/router';

import { proveedoresCaptura } from './proveedores';
import { ReportarComponent } from './reportar.component';

/**
 * `/reportar`. Los proveedores eligen el adaptador de ingesta según `environment.ingestaAdaptador`.
 * El modo Vigilancia vive embebido dentro de Reportar (`qx-selector-modo-captura`), no como ruta propia:
 * la ruta legacy `/reportar/vigilancia` se eliminó (CA-vigilancia-captura-directa).
 */
export const CAPTURA_ROUTES: Routes = [
  {
    path: '',
    title: 'Reportar — QTPillo',
    providers: proveedoresCaptura(),
    component: ReportarComponent,
  },
];
