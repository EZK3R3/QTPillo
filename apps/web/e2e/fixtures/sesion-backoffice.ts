import type { Page } from '@playwright/test';

/**
 * Fixtures e2e compartidos por las pantallas del backoffice que se prueban con PostgREST interceptado: la sesión
 * sintética del validador (JWT sin firma válida que nunca llega a Supabase), la clave de localStorage donde supabase-js
 * la persiste y la ruta comodín que aborta y anota toda petición a `*.supabase.co` que ninguna ruta concreta atiende.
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
