import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, type Route, type Routes } from '@angular/router';
import { vi } from 'vitest';

import { routes, rutasPorSuperficie } from './app.routes';
import { NavegacionBackofficeService } from './compartido/clientes/navegacion-backoffice.service';
import { salidaAlBackoffice } from './compartido/guards/salida-backoffice.guard';
import { RUTAS_DE_CREDENCIALES } from './funcionalidades/credenciales/credenciales.logica';
import { CREDENCIALES_ROUTES } from './funcionalidades/credenciales/credenciales.routes';
import { CREAR_CUENTA_ROUTES, INGRESAR_ROUTES } from './funcionalidades/cuenta/cuenta.routes';
import { environment } from '../environments/environment';

/**
 * S1 / DA-54 / DA-76 — rutas registradas por superficie; el portal no referencia chunks del backoffice ni de /entrar,
 * el backoffice no registra la cuenta ciudadana y las páginas de credenciales existen en las tres.
 */

const caminos = (rutas: Routes) => rutas.map((r) => r.path);

/** Todas las rutas del árbol (incluidas las hijas declaradas en línea). */
function aplanar(rutas: Routes): Route[] {
  return rutas.flatMap((r) => [r, ...aplanar(r.children ?? [])]);
}

const lazy = (r: Route) => Boolean(r.loadChildren || r.loadComponent);

/** Rutas institucionales públicas (R1.1): en `todo` y `portal`, nunca en `backoffice`; hijas con su `title`. */
const INSTITUCIONALES = {
  privacidad: ['', 'politica'],
  terminos: [''],
  'derechos-de-autor': [''],
  accesibilidad: [''],
  'como-funciona': [''],
  transparencia: [''],
  contacto: [''],
  'mapa-del-sitio': [''],
} as const;
const CAMINOS_INSTITUCIONALES = Object.keys(INSTITUCIONALES);
/** Cuenta ciudadana (DA-18, DA-76): solo en `portal` y `todo`. */
const CUENTA = ['mi-cuenta', 'ingresar', 'crear-cuenta'];
const CIUDADANAS = ['', 'reportar', 'mis-reportes', ...CUENTA, 'infracciones', ...CAMINOS_INSTITUCIONALES];
/** Páginas de credenciales (DA-76): en las tres superficies. */
const CREDENCIALES = ['recuperar-contrasena', 'restablecer-contrasena', 'confirmar-correo'];

describe('rutasPorSuperficie', () => {
  it('routes es la superficie del entorno generado (todo por defecto)', () => {
    expect(environment.superficie).toBe('todo');
    expect(caminos(routes)).toEqual(caminos(rutasPorSuperficie('todo')));
  });

  it.each([
    [
      'todo',
      [
        '', 'reportar', 'mis-reportes', 'mi-cuenta', 'ingresar', 'crear-cuenta', 'infracciones', 'privacidad', 'terminos',
        'derechos-de-autor', 'accesibilidad', 'como-funciona', 'transparencia', 'contacto', 'mapa-del-sitio',
        'recuperar-contrasena', 'restablecer-contrasena', 'confirmar-correo', 'backoffice', 'entrar', 'autorizar-mcp',
        'confirmar-decision', 'verificar', '**',
      ],
    ],
    [
      'portal',
      [
        '', 'reportar', 'mis-reportes', 'mi-cuenta', 'ingresar', 'crear-cuenta', 'infracciones', 'privacidad', 'terminos',
        'derechos-de-autor', 'accesibilidad', 'como-funciona', 'transparencia', 'contacto', 'mapa-del-sitio',
        'recuperar-contrasena', 'restablecer-contrasena', 'confirmar-correo', 'backoffice', 'entrar', 'verificar', '**',
      ],
    ],
    [
      'backoffice',
      [
        '', 'backoffice', 'entrar', 'autorizar-mcp', 'confirmar-decision', 'recuperar-contrasena', 'restablecer-contrasena',
        'confirmar-correo', 'verificar', '**',
      ],
    ],
  ] as const)('%s registra %j', (superficie, esperado) => {
    expect(caminos(rutasPorSuperficie(superficie))).toEqual(esperado);
  });

  it.each(['todo', 'portal', 'backoffice'] as const)(
    '%s: las páginas de credenciales son las de CREDENCIALES_ROUTES, en la raíz, sin guardas y antes de **',
    (superficie) => {
      const rutas = rutasPorSuperficie(superficie);
      for (const camino of CREDENCIALES) {
        const indice = rutas.findIndex((r) => r.path === camino);
        expect(indice, camino).toBeGreaterThan(-1);
        expect(rutas[indice], camino).toBe(CREDENCIALES_ROUTES.find((r) => r.path === camino));
        expect(rutas[indice]?.canMatch ?? rutas[indice]?.canActivate, camino).toBeUndefined();
        expect(rutas[indice]?.loadComponent, camino).toBeTypeOf('function');
        expect(indice, `${camino} antes de **`).toBeLessThan(rutas.findIndex((r) => r.path === '**'));
      }
    },
  );

  it.each(['todo', 'portal'] as const)(
    '%s: /ingresar y /crear-cuenta cargan INGRESAR_ROUTES y CREAR_CUENTA_ROUTES, sin guardas (abrirlas no crea sesión)',
    async (superficie) => {
      const rutas = rutasPorSuperficie(superficie);
      for (const [camino, hijas] of [
        ['ingresar', INGRESAR_ROUTES],
        ['crear-cuenta', CREAR_CUENTA_ROUTES],
      ] as const) {
        const ruta = rutas.find((r) => r.path === camino)!;
        expect(ruta.canMatch ?? ruta.canActivate ?? ruta.title, camino).toBeUndefined();
        await expect((ruta.loadChildren as () => Promise<Routes>)(), camino).resolves.toBe(hijas);
      }
    },
  );

  it('backoffice: /ingresar y /crear-cuenta no existen (la cuenta ciudadana es del portal) y caen en ** → /entrar', () => {
    const backoffice = rutasPorSuperficie('backoffice');
    for (const camino of CUENTA) expect(aplanar(backoffice).some((r) => r.path === camino), camino).toBe(false);
    expect(backoffice.at(-1)).toEqual({ path: '**', redirectTo: 'entrar' });
  });

  it('las rutas de credenciales registradas más /entrar son exactamente RUTAS_DE_CREDENCIALES (nunca destino de «volver»)', () => {
    const registradas = [...CUENTA.filter((c) => c !== 'mi-cuenta'), ...CREDENCIALES, 'entrar'].map((c) => `/${c}`);
    expect([...registradas].sort()).toEqual([...RUTAS_DE_CREDENCIALES].sort());
    for (const camino of registradas) {
      expect(caminos(rutasPorSuperficie('todo')), camino).toContain(camino.slice(1));
    }
  });

  it.each(
    (['todo', 'portal'] as const).flatMap((superficie) =>
      CAMINOS_INSTITUCIONALES.map((camino) => [superficie, camino] as const),
    ),
  )('%s: /%s es lazy, pública (sin guardas) y sus hijas llevan title es-CO y cargan su pantalla', async (superficie, camino) => {
    const ruta = rutasPorSuperficie(superficie).find((r) => r.path === camino)!;
    expect(ruta.loadChildren).toBeTypeOf('function');
    expect(ruta.canMatch ?? ruta.canActivate ?? ruta.title).toBeUndefined();
    const hijas = (await (ruta.loadChildren as () => Promise<Routes>)()) as Routes;
    expect(caminos(hijas)).toEqual(INSTITUCIONALES[camino as keyof typeof INSTITUCIONALES]);
    for (const hija of hijas) {
      expect(hija.title, `/${camino}/${hija.path}`).toMatch(/^\S.* — QTPillo$/);
      expect(hija.canMatch ?? hija.canActivate).toBeUndefined();
      await expect((hija.loadComponent as () => Promise<unknown>)()).resolves.toBeTypeOf('function');
    }
    // Importa en frío cada pantalla diferida de la sección: con la instrumentación de cobertura supera los 5 s por defecto.
  }, 20_000);

  it.each(['todo', 'portal', 'backoffice'] as const)('%s: /verificar/** es lazy e igual en todas (el QR es compartible)', (superficie) => {
    const verificar = rutasPorSuperficie(superficie).find((r) => r.path === 'verificar');
    expect(verificar?.loadChildren).toBeTypeOf('function');
    expect(verificar?.canMatch).toBeUndefined();
  });

  it('portal: /backoffice/** y /entrar salen por salidaAlBackoffice sin ninguna carga lazy', () => {
    const portal = rutasPorSuperficie('portal');
    for (const camino of ['backoffice', 'entrar']) {
      const ruta = portal.find((r) => r.path === camino)!;
      expect(ruta.canMatch).toEqual([salidaAlBackoffice]);
      expect(aplanar([ruta]).some(lazy)).toBe(false);
    }
    // Las únicas cargas lazy del portal son ciudadanas, de credenciales o la verificación pública.
    const lazies = aplanar(portal).filter(lazy).map((r) => r.path);
    expect(lazies).toEqual([...CIUDADANAS, ...CREDENCIALES, 'verificar']);
    expect(portal.at(-1)).toEqual({ path: '**', redirectTo: '' });
  });

  it('backoffice: / y lo desconocido redirigen a /entrar; no hay rutas ciudadanas ni institucionales', () => {
    const backoffice = rutasPorSuperficie('backoffice');
    expect(backoffice[0]).toEqual({ path: '', pathMatch: 'full', redirectTo: 'entrar' });
    expect(backoffice.at(-1)).toEqual({ path: '**', redirectTo: 'entrar' });
    const lazies = aplanar(backoffice).filter(lazy).map((r) => r.path);
    expect(lazies).toEqual(['', '**', 'entrar', 'autorizar-mcp', 'confirmar-decision', ...CREDENCIALES, 'verificar']);
    for (const ciudadana of CIUDADANAS.filter(Boolean)) {
      expect(aplanar(backoffice).some((r) => r.path === ciudadana), ciudadana).toBe(false);
    }
  });

  it('todo conserva el backoffice protegido por rol con «sin acceso» como hermana', () => {
    const bo = rutasPorSuperficie('todo').find((r) => r.path === 'backoffice')!;
    expect(bo.children?.map((h) => h.path)).toEqual(['', '**']);
    expect(bo.children?.[0].canMatch).toHaveLength(1);
    expect(rutasPorSuperficie('todo').at(-1)).toEqual({ path: '**', redirectTo: '' });
  });

  // Una prueba por ruta: cargar todas en un solo caso se acerca al límite de 5 s con la cobertura instrumentada.
  it.each(aplanar(rutasPorSuperficie('todo')).filter(lazy).map((r, i) => [`${i}:${r.path || '(raíz)'}`, r] as const))(
    'la carga lazy %s resuelve su pantalla en ng test (sin define, todas presentes)',
    async (_nombre, ruta) => {
      await expect(((ruta.loadChildren ?? ruta.loadComponent) as () => Promise<unknown>)()).resolves.toBeTruthy();
    },
  );
});

describe('salidaAlBackoffice (portal)', () => {
  function montar() {
    const irAlBackoffice = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'backoffice', canMatch: [salidaAlBackoffice], children: [{ path: '**', children: [] }] },
          { path: 'entrar', canMatch: [salidaAlBackoffice], children: [] },
          { path: '**', children: [] },
        ]),
        { provide: NavegacionBackofficeService, useValue: { irAlBackoffice } },
      ],
    });
    return { router: TestBed.inject(Router), irAlBackoffice };
  }

  it.each([
    ['/backoffice', '/backoffice'],
    ['/backoffice/expediente/QTP-2026-000001', '/backoffice/expediente/QTP-2026-000001'],
    ['/backoffice/bandeja?estado=en_revision', '/backoffice/bandeja?estado=en_revision'],
    ['/entrar?volver=%2Fbackoffice%2Fmapa', '/backoffice/mapa'],
    ['/entrar', '/backoffice'],
    ['/entrar?volver=https%3A%2F%2Fajeno.test', '/backoffice'],
  ])('%s → irAlBackoffice(%s) y la navegación no carga nada del backoffice', async (url, volver) => {
    const { router, irAlBackoffice } = montar();
    await router.navigateByUrl(url);
    expect(irAlBackoffice).toHaveBeenCalledWith(volver);
    expect(router.url).not.toMatch(/access_token/);
  });
});
