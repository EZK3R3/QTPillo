import type { Routes } from '@angular/router';

/**
 * Rutas de la cuenta ciudadana (DA-18, DA-76), sin guard y sin `proveedoresCaptura()`: abrirlas nunca crea una sesión
 * ni llama a Auth. Cada componente es lazy; `app.routes.ts` monta cada lista en su ruta, solo en `portal` y `todo`
 * (`cuenta/` no entra en la superficie backoffice):
 * - `CUENTA_ROUTES` → `/mi-cuenta`;
 * - `INGRESAR_ROUTES` → `/ingresar?volver=`;
 * - `CREAR_CUENTA_ROUTES` → `/crear-cuenta?volver=`.
 * `volver` llega al componente como input (`withComponentInputBinding`) y se valida al terminar (`destinoTrasAcceso`).
 */
export const CUENTA_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Mi cuenta — QTPillo',
    loadComponent: () => import('./mi-cuenta.component').then((m) => m.MiCuentaComponent),
  },
];

export const INGRESAR_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Iniciar sesión — QTPillo',
    loadComponent: () => import('./ingresar.component').then((m) => m.IngresarComponent),
  },
];

export const CREAR_CUENTA_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Crear cuenta — QTPillo',
    loadComponent: () => import('./crear-cuenta.component').then((m) => m.CrearCuentaComponent),
  },
];
