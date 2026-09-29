import type { Route } from '@angular/router';

import { ConfirmarCorreoComponent } from './confirmar-correo.component';
import { RUTAS_DE_CREDENCIALES } from './credenciales.logica';
import { CREDENCIALES_ROUTES } from './credenciales.routes';
import { RecuperarContrasenaComponent } from './recuperar-contrasena.component';
import { RestablecerContrasenaComponent } from './restablecer-contrasena.component';

/** DA-76 — rutas de las páginas de credenciales que `app.routes.ts` registra en las tres superficies. */

describe('CREDENCIALES_ROUTES', () => {
  it('las tres páginas, cada una lazy y con título es-CO «… — QTPillo», sin guardas', async () => {
    const porRuta = new Map<string, Route>(CREDENCIALES_ROUTES.map((ruta) => [ruta.path ?? '', ruta]));
    expect([...porRuta.keys()]).toEqual(['recuperar-contrasena', 'restablecer-contrasena', 'confirmar-correo']);
    const esperados = {
      'recuperar-contrasena': ['Recuperar la contraseña — QTPillo', RecuperarContrasenaComponent],
      'restablecer-contrasena': ['Crear una contraseña nueva — QTPillo', RestablecerContrasenaComponent],
      'confirmar-correo': ['Confirmar el correo — QTPillo', ConfirmarCorreoComponent],
    } as const;
    for (const [camino, [titulo, componente]] of Object.entries(esperados)) {
      const ruta = porRuta.get(camino);
      expect(ruta?.title, camino).toBe(titulo);
      expect(ruta?.canMatch ?? ruta?.canActivate, camino).toBeUndefined();
      expect(ruta?.component, camino).toBeUndefined();
      expect(await (ruta?.loadComponent as () => Promise<unknown>)(), camino).toBe(componente);
    }
  });

  it('son páginas de credenciales: nunca destino de «volver»', () => {
    for (const ruta of CREDENCIALES_ROUTES) expect(RUTAS_DE_CREDENCIALES).toContain(`/${ruta.path}`);
  });
});
