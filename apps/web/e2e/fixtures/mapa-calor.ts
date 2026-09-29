import type { Page } from '@playwright/test';

import {
  CIUDAD_SINTETICA,
  INFRACCIONES_SINTETICAS,
  LIMITE_CON_CRS,
  MAPA_CALOR_SINTETICO,
  MAPA_CALOR_VACIO,
  SERIE_SINTETICA,
} from '../../src/app/funcionalidades/backoffice/mapa/mapa-calor.fixtures';

export { CIUDAD_SINTETICA, INFRACCIONES_SINTETICAS, LIMITE_CON_CRS, MAPA_CALOR_SINTETICO, MAPA_CALOR_VACIO, SERIE_SINTETICA };

/**
 * Fixtures e2e del mapa de calor: sesión sintética del validador (JWT sin firma válida que nunca llega a
 * Supabase), intercepción de PostgREST con los datos sintéticos de `mapa-calor.fixtures.ts` y registro de
 * cada llamada a las RPC para que el spec compruebe argumentos y ausencia de llamadas.
 */

export const VALIDADOR_SINTETICO = '0e2e0000-0000-4000-8000-0000000000b2';

const b64url = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url');

/** Sesión con la forma que persiste supabase-js; el token es sintético y su firma no es válida. */
export function sesionSintetica() {
  const ahora = Math.floor(Date.now() / 1000);
  const correo = 'validador.mapa@example.test';
  const token = [
    b64url({ alg: 'HS256', typ: 'JWT' }),
    b64url({ sub: VALIDADOR_SINTETICO, role: 'authenticated', aud: 'authenticated', is_anonymous: false, email: correo, iat: ahora, exp: ahora + 3600 }),
    Buffer.from('firma-sintetica').toString('base64url'),
  ].join('.');
  const user = {
    id: VALIDADOR_SINTETICO,
    aud: 'authenticated',
    role: 'authenticated',
    email: correo,
    is_anonymous: false,
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: '2026-09-01T00:00:00Z',
  };
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: ahora + 3600, refresh_token: 'refresco-sintetico', user };
}

/** Clave de localStorage donde supabase-js persiste la sesión para ese proyecto. */
export function claveSesion(urlSupabase: string): string {
  return `sb-${new URL(urlSupabase).hostname.split('.')[0]}-auth-token`;
}

export interface RegistroMapa {
  /** Argumentos de cada POST a `rpc/mapa_calor_reportes`, en orden. */
  readonly mapa: Record<string, unknown>[];
  /** Argumentos de cada POST a `rpc/serie_reportes`, en orden. */
  readonly serie: Record<string, unknown>[];
  readonly escrituras: string[];
  readonly authRed: string[];
  readonly sinFixture: string[];
  /** Peticiones a `*.supabase.co` que ninguna ruta concreta atiende: se abortan y el spec exige que no haya. */
  readonly noPrevistas: string[];
  /** Hosts distintos de localhost a los que la página intentó llegar. */
  readonly hostsExternos: Set<string>;
}

/**
 * Ruta comodín de `*.supabase.co` que aborta y anota cada petición. Se registra ANTES que las rutas concretas: en
 * Playwright la última registrada tiene prioridad, así que aquí solo cae lo que ninguna otra atiende.
 */
export async function registrarNoPrevistas(page: Page, noPrevistas: string[]): Promise<void> {
  await page.route('**/*.supabase.co/**', async (route) => {
    const peticion = route.request();
    noPrevistas.push(`${peticion.method()} ${new URL(peticion.url()).pathname}`);
    await route.abort('blockedbyclient');
  });
}

export interface OpcionesIntercepcion {
  /** Respuesta de `mapa_calor_reportes` (por defecto el fixture con 4 celdas). */
  readonly mapa?: unknown;
  /** Respuesta de `serie_reportes`. */
  readonly serie?: unknown;
}

/** Respuestas de PostgREST por recurso (lo que devolvería la base con la RLS del validador). */
function respuestasTablas(): Readonly<Record<string, unknown[]>> {
  return {
    perfiles: [{ rol: 'validador' }],
    ciudades: [{ codigo_dane: CIUDAD_SINTETICA.codigo_dane, nombre: CIUDAD_SINTETICA.nombre, limite: LIMITE_CON_CRS }],
    infracciones: INFRACCIONES_SINTETICAS.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion })),
  };
}

/**
 * Intercepta Auth (se bloquea y se registra), PostgREST (tablas y las dos RPC con los fixtures) y Storage
 * (bloqueado). Registra además todo host externo para que el spec exija que solo se hable con `self` y
 * `*.supabase.co` (las fuentes salen del propio origen).
 */
export async function interceptarMapa(page: Page, opciones: OpcionesIntercepcion = {}): Promise<RegistroMapa> {
  const registro: RegistroMapa = { mapa: [], serie: [], escrituras: [], authRed: [], sinFixture: [], noPrevistas: [], hostsExternos: new Set() };
  const tablas = respuestasTablas();
  const cuerpoMapa = opciones.mapa ?? MAPA_CALOR_SINTETICO;
  const cuerpoSerie = opciones.serie ?? SERIE_SINTETICA;

  page.on('request', (peticion) => {
    const url = new URL(peticion.url());
    if (!/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) registro.hostsExternos.add(url.hostname);
  });

  await registrarNoPrevistas(page, registro.noPrevistas);

  await page.route('**/auth/v1/**', async (route) => {
    registro.authRed.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    await route.abort('blockedbyclient');
  });

  await page.route('**/rest/v1/**', async (route) => {
    const peticion = route.request();
    const recurso = new URL(peticion.url()).pathname.replace(/^.*\/rest\/v1\//, '');
    const metodo = peticion.method();
    const json = (): Record<string, unknown> => (peticion.postDataJSON() ?? {}) as Record<string, unknown>;
    if (metodo === 'POST' && recurso === 'rpc/mapa_calor_reportes') {
      registro.mapa.push(json());
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(cuerpoMapa) });
      return;
    }
    if (metodo === 'POST' && recurso === 'rpc/serie_reportes') {
      registro.serie.push(json());
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(cuerpoSerie) });
      return;
    }
    if (metodo !== 'GET' && metodo !== 'HEAD') {
      registro.escrituras.push(`${metodo} ${recurso}`);
      await route.abort('blockedbyclient');
      return;
    }
    const filas = tablas[recurso];
    if (!filas) registro.sinFixture.push(recurso);
    const objeto = (peticion.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    const cuerpo = objeto ? (filas?.[0] ?? null) : (filas ?? []);
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(cuerpo) });
  });

  await page.route('**/storage/v1/**', async (route) => {
    registro.escrituras.push(`${route.request().method()} storage`);
    await route.abort('blockedbyclient');
  });

  return registro;
}
