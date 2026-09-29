import type { Routes } from '@angular/router';

/**
 * Páginas de credenciales (DA-76), las mismas en las tres superficies (DA-54): sin guardas, sin `proveedoresCaptura()`
 * y sin crear sesión al abrirse; cada página en su propio chunk lazy. `app.routes.ts` las registra en la raíz sin
 * condición de `QX_SUPERFICIE` (como `/verificar`): en `portal` y `todo` junto a las ciudadanas y en `backoffice` antes
 * de su `**`. Este archivo no importa nada más que los `import()` de las páginas, así que puede ir en la carga inicial.
 * Los enlaces de los correos llegan con el `token_hash` en el fragmento, que cada página borra de la URL antes de
 * pintarse; la medición las cuenta como `otra`.
 */
export const CREDENCIALES_ROUTES: Routes = [
  {
    path: 'recuperar-contrasena',
    title: 'Recuperar la contraseña — QTPillo',
    loadComponent: () => import('./recuperar-contrasena.component').then((m) => m.RecuperarContrasenaComponent),
  },
  {
    path: 'restablecer-contrasena',
    title: 'Crear una contraseña nueva — QTPillo',
    loadComponent: () => import('./restablecer-contrasena.component').then((m) => m.RestablecerContrasenaComponent),
  },
  {
    path: 'confirmar-correo',
    title: 'Confirmar el correo — QTPillo',
    loadComponent: () => import('./confirmar-correo.component').then((m) => m.ConfirmarCorreoComponent),
  },
];
