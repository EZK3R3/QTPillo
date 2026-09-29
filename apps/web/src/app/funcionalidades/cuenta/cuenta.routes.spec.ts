import type { Route } from '@angular/router';

import { CREAR_CUENTA_ROUTES, CUENTA_ROUTES, INGRESAR_ROUTES } from './cuenta.routes';
import { CrearCuentaComponent } from './crear-cuenta.component';
import { IngresarComponent } from './ingresar.component';
import { MiCuentaComponent } from './mi-cuenta.component';

/** Rutas de la cuenta (DA-76): una hija `''` por lista, lazy, sin guard ni proveedores, con su título es-CO. */

async function cargar(ruta: Route): Promise<unknown> {
  return (ruta.loadComponent as () => Promise<unknown>)();
}

describe('cuenta.routes', () => {
  const casos = [
    ['CUENTA_ROUTES', CUENTA_ROUTES, 'Mi cuenta — QTPillo', MiCuentaComponent],
    ['INGRESAR_ROUTES', INGRESAR_ROUTES, 'Iniciar sesión — QTPillo', IngresarComponent],
    ['CREAR_CUENTA_ROUTES', CREAR_CUENTA_ROUTES, 'Crear cuenta — QTPillo', CrearCuentaComponent],
  ] as const;

  for (const [nombre, rutas, titulo, componente] of casos) {
    it(`${nombre}: una ruta hija vacía, lazy, con «${titulo}», sin guard ni proveedores`, async () => {
      expect(rutas).toHaveLength(1);
      const [ruta] = rutas;
      expect(ruta.path).toBe('');
      expect(ruta.pathMatch).toBe('full');
      expect(ruta.title).toBe(titulo);
      expect(ruta.canMatch ?? ruta.canActivate ?? ruta.providers).toBeUndefined();
      expect(await cargar(ruta)).toBe(componente);
    });
  }
});
