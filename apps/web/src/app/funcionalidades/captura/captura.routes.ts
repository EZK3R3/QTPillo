import type { Routes } from '@angular/router';

import { proveedoresCaptura } from './proveedores';
import { ReportarComponent } from './reportar.component';
import { VigilanciaComponent } from './vigilancia/vigilancia.component';

/**
 * `/reportar`. Los proveedores eligen el adaptador de ingesta según `environment.ingestaAdaptador`.
 * `vigilancia` cuelga sin esos proveedores: captura y revisa clips locales sin ingesta, cola ni sesión.
 */
export const CAPTURA_ROUTES: Routes = [
  {
    path: '',
    title: 'Reportar — QTPillo',
    providers: proveedoresCaptura(),
    component: ReportarComponent,
  },
  {
    path: 'vigilancia',
    title: 'Vigilancia — QTPillo',
    component: VigilanciaComponent,
  },
];
