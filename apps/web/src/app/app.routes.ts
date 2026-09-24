import type { Routes } from '@angular/router';

import { ROLES_BACKOFFICE } from './compartido/clientes/sesion.service';
import { rolGuard } from './compartido/guards/rol.guard';
import { salidaAlBackoffice } from './compartido/guards/salida-backoffice.guard';
import type { Superficie } from './compartido/superficie/superficie';
import { environment } from '../environments/environment';

/**
 * Superficie fijada en compilación por la configuración `portal` o `backoffice` de angular.json (`define`, la añade
 * scripts/construir.mjs). Sin ella (`todo`, `ng serve`, `ng test`) no existe y `typeof` la da por indefinida.
 */
declare const QX_SUPERFICIE: Superficie | undefined;

/** Carga de una superficie ajena: nunca se invoca (sus rutas no se registran) y no arrastra ningún chunk. */
const ajena = (): Promise<never> => Promise.reject(new Error('Ruta de otra superficie (DA-54)'));

/*
 * Cargas lazy. Cada condición repite `typeof QX_SUPERFICIE …` en línea a propósito: con el `define`, esbuild la
 * resuelve al analizar el archivo y descarta el `import()` de la otra superficie, de modo que su chunk ni siquiera
 * se emite (una constante intermedia o una función no se pliega). `verificar-chunks.mjs` lo comprueba en el build.
 */
const cargar = {
  inicio:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./inicio/inicio.component').then((m) => m.InicioComponent)
      : ajena,
  captura:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/captura/captura.routes').then((m) => m.CAPTURA_ROUTES)
      : ajena,
  seguimiento:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/seguimiento/seguimiento.routes').then((m) => m.SEGUIMIENTO_ROUTES)
      : ajena,
  cuenta:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/cuenta/cuenta.routes').then((m) => m.CUENTA_ROUTES)
      : ajena,
  infracciones:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/infracciones/infracciones.routes').then((m) => m.INFRACCIONES_ROUTES)
      : ajena,
  backoffice:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'portal'
      ? () => import('./funcionalidades/backoffice/backoffice.routes').then((m) => m.BACKOFFICE_ROUTES)
      : ajena,
  sinAcceso:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'portal'
      ? () => import('./funcionalidades/acceso/sin-acceso.component').then((m) => m.SinAccesoComponent)
      : ajena,
  entrar:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'portal'
      ? () => import('./funcionalidades/acceso/entrar.component').then((m) => m.EntrarComponent)
      : ajena,
  mcpOauth:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'portal'
      ? () => import('./funcionalidades/acceso/mcp-oauth.component').then((m) => m.McpOauthComponent)
      : ajena,
  verificacion: () => import('./funcionalidades/verificacion/verificacion.routes').then((m) => m.VERIFICACION_ROUTES),
};

const TITULO_INICIO = 'QTPillo — Foto-detección ciudadana';
const TITULO_ENTRAR = 'Entrar al backoffice — QTPillo';

function rutasCiudadanas(): Routes {
  return [
    { path: '', pathMatch: 'full', title: TITULO_INICIO, loadComponent: cargar.inicio },
    { path: 'reportar', loadChildren: cargar.captura },
    { path: 'mis-reportes', loadChildren: cargar.seguimiento },
    { path: 'mi-cuenta', loadChildren: cargar.cuenta },
    { path: 'infracciones', loadChildren: cargar.infracciones },
  ];
}

function rutasDelPersonal(): Routes {
  return [
    {
      path: 'backoffice',
      children: [
        { path: '', canMatch: [rolGuard(ROLES_BACKOFFICE)], loadChildren: cargar.backoffice },
        { path: '**', title: 'Sin acceso — QTPillo', loadComponent: cargar.sinAcceso },
      ],
    },
    { path: 'entrar', title: TITULO_ENTRAR, loadComponent: cargar.entrar },
    { path: 'autorizar-mcp', title: 'Conectar OpenCode — QTPillo', loadComponent: cargar.mcpOauth, data: { mode: 'autorizar' } },
    { path: 'confirmar-decision', title: 'Confirmar decisiones — QTPillo', loadComponent: cargar.mcpOauth, data: { mode: 'confirmar' } },
  ];
}

const verificar = { path: 'verificar', loadChildren: cargar.verificacion };

/**
 * Rutas de la única app según la superficie del despliegue (DA-54), lazy por pantalla. El backoffice se oculta por
 * `canMatch` con el rol de `perfiles.rol`; la RLS es la barrera real. Cada pantalla expone
 * `data-testid="pantalla-<ruta>"`. `/mi-cuenta` no lleva guard y abrirla no crea sesión. `/verificar/**` existe en
 * todas: el QR del expediente es compartible.
 * - `todo`: las tres superficies en el mismo origen.
 * - `portal`: rutas ciudadanas; `/backoffice/**` y `/entrar` salen al origen del backoffice (`salidaAlBackoffice`).
 * - `backoffice`: `/entrar`, `/backoffice/**` y `/verificar/**`; `/` y lo desconocido → `/entrar`.
 */
export function rutasPorSuperficie(superficie: Superficie): Routes {
  if (superficie === 'backoffice') {
    return [{ path: '', pathMatch: 'full', redirectTo: 'entrar' }, ...rutasDelPersonal(), verificar, { path: '**', redirectTo: 'entrar' }];
  }
  if (superficie === 'portal') {
    return [
      ...rutasCiudadanas(),
      { path: 'backoffice', canMatch: [salidaAlBackoffice], children: [{ path: '**', children: [] }] },
      { path: 'entrar', title: TITULO_ENTRAR, canMatch: [salidaAlBackoffice], children: [] },
      verificar,
      { path: '**', redirectTo: '' },
    ];
  }
  return [...rutasCiudadanas(), ...rutasDelPersonal(), verificar, { path: '**', redirectTo: '' }];
}

export const routes: Routes = rutasPorSuperficie(environment.superficie);
