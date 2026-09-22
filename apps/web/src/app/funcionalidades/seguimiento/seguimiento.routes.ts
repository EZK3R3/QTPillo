import type { Routes } from '@angular/router';

import { proveedoresCaptura } from '../captura/proveedores';
import { DetalleReporteComponent } from './detalle-reporte.component';
import { MisReportesComponent } from './mis-reportes.component';

/**
 * `/mis-reportes`, `/mis-reportes/:id` y `/mis-reportes/:id/comprobante` (hoja de documento: sin cabecera ni
 * navegación, DA-47). Comparten la cola del dispositivo con `/reportar`.
 */
export const SEGUIMIENTO_ROUTES: Routes = [
  {
    path: '',
    providers: proveedoresCaptura(),
    children: [
      { path: '', title: 'Mis reportes — QTPillo', component: MisReportesComponent },
      { path: ':id', title: 'Detalle del reporte — QTPillo', component: DetalleReporteComponent },
      {
        path: ':id/comprobante',
        title: 'Comprobante del reporte — QTPillo',
        data: { layout: 'documento' },
        loadComponent: () => import('./comprobante-reporte.component').then((m) => m.ComprobanteReporteComponent),
      },
    ],
  },
];
