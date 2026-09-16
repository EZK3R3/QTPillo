import type { Routes } from '@angular/router';

import { proveedoresCaptura } from '../captura/proveedores';
import { DetalleReporteComponent } from './detalle-reporte.component';
import { MisReportesComponent } from './mis-reportes.component';

/** `/mis-reportes` y `/mis-reportes/:id`. Comparten la cola del dispositivo con `/reportar`. */
export const SEGUIMIENTO_ROUTES: Routes = [
  {
    path: '',
    providers: proveedoresCaptura(),
    children: [
      { path: '', title: 'Mis reportes — QTPillo', component: MisReportesComponent },
      { path: ':id', title: 'Detalle del reporte — QTPillo', component: DetalleReporteComponent },
    ],
  },
];
