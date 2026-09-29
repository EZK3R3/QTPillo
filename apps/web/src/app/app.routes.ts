import type { Routes } from '@angular/router';

import { ROLES_BACKOFFICE } from './compartido/clientes/sesion.service';
import { rolGuard } from './compartido/guards/rol.guard';
import { salidaAlBackoffice } from './compartido/guards/salida-backoffice.guard';
import type { Superficie } from './compartido/superficie/superficie';
import { CREDENCIALES_ROUTES } from './funcionalidades/credenciales/credenciales.routes';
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
  ingresar:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/cuenta/cuenta.routes').then((m) => m.INGRESAR_ROUTES)
      : ajena,
  crearCuenta:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/cuenta/cuenta.routes').then((m) => m.CREAR_CUENTA_ROUTES)
      : ajena,
  infracciones:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/infracciones/infracciones.routes').then((m) => m.INFRACCIONES_ROUTES)
      : ajena,
  privacidad:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/privacidad/privacidad.routes').then((m) => m.PRIVACIDAD_ROUTES)
      : ajena,
  terminos:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/legal/terminos.routes').then((m) => m.TERMINOS_ROUTES)
      : ajena,
  derechosAutor:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/legal/derechos-autor.routes').then((m) => m.DERECHOS_AUTOR_ROUTES)
      : ajena,
  accesibilidad:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/accesibilidad/accesibilidad.routes').then((m) => m.ACCESIBILIDAD_ROUTES)
      : ajena,
  comoFunciona:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/como-funciona/como-funciona.routes').then((m) => m.COMO_FUNCIONA_ROUTES)
      : ajena,
  transparencia:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/transparencia/transparencia.routes').then((m) => m.TRANSPARENCIA_ROUTES)
      : ajena,
  contacto:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/institucional/contacto.routes').then((m) => m.CONTACTO_ROUTES)
      : ajena,
  mapaSitio:
    typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice'
      ? () => import('./funcionalidades/institucional/mapa-sitio.routes').then((m) => m.MAPA_SITIO_ROUTES)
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

/**
 * Rutas de la interfaz ciudadana (`portal` y `todo`). La cuenta (`/mi-cuenta`, `/ingresar?volver=` y
 * `/crear-cuenta?volver=`, DA-76) no lleva guardas: abrirla no crea sesión ni llama a Auth. Las institucionales
 * (privacidad, términos, derechos de autor, accesibilidad, cómo funciona, transparencia, contacto y mapa del sitio) son
 * públicas, sin guardas ni sesión. Unas y otras fijan el `title` en sus hijas (`<área>.routes.ts`).
 */
function rutasCiudadanas(): Routes {
  return [
    { path: '', pathMatch: 'full', title: TITULO_INICIO, loadComponent: cargar.inicio },
    { path: 'reportar', loadChildren: cargar.captura },
    { path: 'mis-reportes', loadChildren: cargar.seguimiento },
    { path: 'mi-cuenta', loadChildren: cargar.cuenta },
    { path: 'ingresar', loadChildren: cargar.ingresar },
    { path: 'crear-cuenta', loadChildren: cargar.crearCuenta },
    { path: 'infracciones', loadChildren: cargar.infracciones },
    { path: 'privacidad', loadChildren: cargar.privacidad },
    { path: 'terminos', loadChildren: cargar.terminos },
    { path: 'derechos-de-autor', loadChildren: cargar.derechosAutor },
    { path: 'accesibilidad', loadChildren: cargar.accesibilidad },
    { path: 'como-funciona', loadChildren: cargar.comoFunciona },
    { path: 'transparencia', loadChildren: cargar.transparencia },
    { path: 'contacto', loadChildren: cargar.contacto },
    { path: 'mapa-del-sitio', loadChildren: cargar.mapaSitio },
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
 * Páginas de credenciales (DA-76): `/recuperar-contrasena`, `/restablecer-contrasena` y `/confirmar-correo`, las mismas
 * en las tres superficies y sin condición de `QX_SUPERFICIE` (como `/verificar`): los correos de Auth enlazan al origen
 * que los pidió, portal o backoffice. `credenciales.routes.ts` solo declara los `import()` de cada página.
 */
function rutasDeCredenciales(): Routes {
  return [...CREDENCIALES_ROUTES];
}

/**
 * Rutas de la única app según la superficie del despliegue (DA-54), lazy por pantalla. El backoffice se oculta por
 * `canMatch` con el rol de `perfiles.rol`; la RLS es la barrera real. Cada pantalla expone
 * `data-testid="pantalla-<ruta>"`. `/mi-cuenta`, `/ingresar` y `/crear-cuenta` no llevan guard y abrirlas no crea
 * sesión. `/verificar/**` y las páginas de credenciales existen en todas: el QR del expediente es compartible y los
 * correos de Auth vuelven al origen que los pidió.
 * - `todo`: las tres superficies en el mismo origen.
 * - `portal`: rutas ciudadanas y de credenciales; `/backoffice/**` y `/entrar` salen al origen del backoffice
 *   (`salidaAlBackoffice`).
 * - `backoffice`: `/entrar`, `/backoffice/**`, las páginas de credenciales y `/verificar/**`; `/` y lo desconocido
 *   (también `/ingresar` y `/crear-cuenta`, que son del portal) → `/entrar`.
 */
export function rutasPorSuperficie(superficie: Superficie): Routes {
  if (superficie === 'backoffice') {
    return [
      { path: '', pathMatch: 'full', redirectTo: 'entrar' },
      ...rutasDelPersonal(),
      ...rutasDeCredenciales(),
      verificar,
      { path: '**', redirectTo: 'entrar' },
    ];
  }
  if (superficie === 'portal') {
    return [
      ...rutasCiudadanas(),
      ...rutasDeCredenciales(),
      { path: 'backoffice', canMatch: [salidaAlBackoffice], children: [{ path: '**', children: [] }] },
      { path: 'entrar', title: TITULO_ENTRAR, canMatch: [salidaAlBackoffice], children: [] },
      verificar,
      { path: '**', redirectTo: '' },
    ];
  }
  return [...rutasCiudadanas(), ...rutasDeCredenciales(), ...rutasDelPersonal(), verificar, { path: '**', redirectTo: '' }];
}

export const routes: Routes = rutasPorSuperficie(environment.superficie);
