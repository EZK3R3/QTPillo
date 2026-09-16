import type { Routes } from '@angular/router';

import { proveedoresCaptura } from './proveedores';
import { ReportarComponent } from './reportar.component';

/** `/reportar`. Los proveedores eligen el adaptador de ingesta según `environment.ingestaAdaptador`. */
export const CAPTURA_ROUTES: Routes = [
  {
    path: '',
    title: 'Reportar — QTPillo',
    providers: proveedoresCaptura(),
    component: ReportarComponent,
  },
];
