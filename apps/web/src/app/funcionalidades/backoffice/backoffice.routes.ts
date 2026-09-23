import type { Routes } from '@angular/router';

import { rolGuard } from '../../compartido/guards/rol.guard';
import { CONTEXTO_VERIFICACION, type ContextoVerificacion } from '../verificacion/contexto-verificacion';

/** La verificación dentro del backoffice: busca y muestra en `/backoffice/verificar/**` y la salida es la bandeja. */
export const CONTEXTO_VERIFICACION_BACKOFFICE: ContextoVerificacion = {
  base: '/backoffice/verificar',
  salida: { ruta: '/backoffice', etiqueta: 'Ir a la bandeja' },
  incrustado: true,
};

/**
 * Rutas hijas del backoffice (validador y administrador; `canMatch` en app.routes.ts). Orden: bandeja,
 * `metricas`, `mapa`, `integracion`, `verificar`, `admin` (con `rolGuard(['administrador'])`), `admin` «sin acceso» y
 * `:id`; toda palabra fija va antes de `:id`, que si no la tomaría por un expediente. `verificar` reutiliza las
 * pantallas de la verificación pública dentro del cascarón del personal (sin `layout: 'documento'`) con
 * `CONTEXTO_VERIFICACION_BACKOFFICE`, así buscar y «Verificar otro» no salen del backoffice.
 * Si el rol no coincide, la ruta hermana pinta «sin acceso» en la misma URL antes de que `:id` pueda
 * capturar la palabra «admin». `integracion` es la consola de la integración con Innti y SSDD/Dei, y filtra
 * sus propias secciones de administración. `metricas` y `mapa` traen sus propios `providers` con ECharts en
 * `metricas.routes.ts` y `mapa.routes.ts`, así la bandeja no carga las gráficas. La RLS es la barrera real.
 */
export const BACKOFFICE_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Bandeja de validación — QTPillo',
    loadComponent: () => import('./bandeja.component').then((m) => m.BandejaComponent),
  },
  {
    path: 'metricas',
    loadChildren: () => import('./metricas/metricas.routes').then((m) => m.METRICAS_ROUTES),
  },
  {
    path: 'mapa',
    loadChildren: () => import('./mapa/mapa.routes').then((m) => m.MAPA_ROUTES),
  },
  {
    path: 'integracion',
    loadChildren: () => import('./integracion/integracion.routes').then((m) => m.INTEGRACION_ROUTES),
  },
  {
    path: 'verificar',
    providers: [{ provide: CONTEXTO_VERIFICACION, useValue: CONTEXTO_VERIFICACION_BACKOFFICE }],
    loadComponent: () => import('./verificar-shell.component').then((m) => m.VerificarShellComponent),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'Verificar un expediente — Backoffice QTPillo',
        loadComponent: () => import('../verificacion/buscar.component').then((m) => m.BuscarComponent),
      },
      {
        path: ':expediente',
        title: 'Verificación de expediente — Backoffice QTPillo',
        loadComponent: () => import('../verificacion/expediente-publico.component').then((m) => m.ExpedientePublicoComponent),
      },
    ],
  },
  {
    path: 'admin',
    canMatch: [rolGuard(['administrador'])],
    loadChildren: () => import('./admin/admin.routes').then((m) => m.ADMIN_ROUTES),
  },
  {
    path: 'admin',
    children: [
      {
        path: '**',
        title: 'Sin acceso — QTPillo',
        loadComponent: () => import('../acceso/sin-acceso.component').then((m) => m.SinAccesoComponent),
      },
    ],
  },
  {
    path: ':id',
    title: 'Expediente — QTPillo',
    loadComponent: () => import('./expediente.component').then((m) => m.ExpedienteComponent),
  },
];
