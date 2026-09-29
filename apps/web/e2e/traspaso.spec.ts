import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page, type Route } from '@playwright/test';

import { ANON_KEY, CREDENCIALES, tieneCredencial } from './fixtures/decision-real';
import { CLAVE_SESION, CONFIGURADO, URL_SUPABASE, sesionPortal } from './fixtures/portal-ciudadano';
import { BACKOFFICE_URL, SUPERFICIE } from './fixtures/superficie';

/**
 * Traspaso de sesión del portal al backoffice por fragmento efímero (S3, DA-40).
 *
 * - **B1** (sin inicio de sesión): Auth y PostgREST interceptados con `page.route`; el fragmento se construye en la
 *   prueba con la sesión sintética de `fixtures/portal-ciudadano.ts`. Cubre los rechazos (antiguo, sin
 *   `refresh_token`, fuera de `/entrar`, el primer `refreshSession` fallido) y que un `#access_token` sin `type=traspaso` no crea
 *   sesión (los enlaces de los correos llevan `token_hash`).
 * - **B2** (un inicio de sesión real con `validador@qtpillo.dev`, escritorio): la superficie `todo` con
 *   `PUBLIC_BACKOFFICE_URL` igual al origen del propio servidor (`ng serve --port 4210` y `baseURL` en 4210), de modo
 *   que «Ir al backoffice» recorre el camino de otro dominio (`location.assign` con fragmento) sin desplegar dos
 *   orígenes. Sin esa configuración se omite con motivo. Los tokens nunca se imprimen: toda comprobación sobre ellos es
 *   booleana.
 */

const expect = expectBase.configure({ timeout: 20_000 });
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };

type SesionSintetica = ReturnType<typeof sesionPortal>;

/** `#access_token=…&type=<tipo>` como lo arma `fragmentoTraspaso`, con la emisión desplazada `haceS` segundos. */
function fragmento(sesion: SesionSintetica, opciones: { haceS?: number; sin?: string; tipo?: string } = {}): string {
  const ahoraS = Math.floor(Date.now() / 1000);
  const expiraA = ahoraS + 3600;
  const parametros = new URLSearchParams({
    access_token: sesion.access_token,
    refresh_token: sesion.refresh_token,
    expires_in: String(3600 - (opciones.haceS ?? 0)),
    expires_at: String(expiraA),
    token_type: 'bearer',
    type: opciones.tipo ?? 'traspaso',
  });
  if (opciones.sin) parametros.delete(opciones.sin);
  return `#${parametros.toString()}`;
}

/**
 * La misma sesión con el access token ya vencido: mismo `sub` y misma firma sintética, pero `exp` en el pasado.
 * Sirve para el fragmento que un atacante «refresca» reescribiendo `expires_in`/`expires_at`, que son texto plano.
 */
function conTokenVencido(sesion: SesionSintetica, vencioHaceS = 3600): SesionSintetica {
  const [cabecera, cuerpo, firma] = sesion.access_token.split('.');
  const datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as Record<string, unknown>;
  const vence = Math.floor(Date.now() / 1000) - vencioHaceS;
  const payload = Buffer.from(JSON.stringify({ ...datos, iat: vence - 6 * 3600, exp: vence }), 'utf8').toString('base64url');
  return { ...sesion, access_token: `${cabecera}.${payload}.${firma}` };
}

function json(route: Route, status: number, cuerpo: unknown) {
  return route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(cuerpo) });
}

interface RegistroAuth {
  /** Cada petición a Auth como `MÉTODO /ruta?grant_type`. */
  readonly auth: string[];
  /** `Authorization` de cada `GET /user` (solo para comparar con el token sintético). */
  readonly bearerUser: string[];
}

/**
 * Auth y PostgREST sin red: `/user` devuelve el usuario sintético del validador, `/token` responde `tokenEstado`
 * (200 → la misma sesión sintética, otro → `refresh_token_already_used`), `/logout` 204; `perfiles` → validador y
 * cualquier otra lectura de PostgREST `[]`.
 */
async function interceptar(page: Page, tokenEstado = 200): Promise<RegistroAuth> {
  const registro: RegistroAuth = { auth: [], bearerUser: [] };
  const sesion = sesionPortal('validador');
  await page.route('**/rest/v1/**', (route) => {
    const metodo = route.request().method();
    if (metodo === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    return metodo === 'GET' || metodo === 'HEAD' ? json(route, 200, []) : route.abort();
  });
  await page.route('**/rest/v1/perfiles**', (route) => json(route, 200, [{ rol: 'validador' }]));
  await page.route('**/auth/v1/**', async (route) => {
    const peticion = route.request();
    const url = new URL(peticion.url());
    const ruta = url.pathname.replace(/^.*\/auth\/v1/, '');
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const grant = url.searchParams.get('grant_type');
    registro.auth.push(`${peticion.method()} ${ruta}${grant ? `?${grant}` : ''}`);
    if (ruta.startsWith('/user')) {
      registro.bearerUser.push(peticion.headers()['authorization'] ?? '');
      return json(route, 200, sesion.user);
    }
    if (ruta.startsWith('/token')) {
      return tokenEstado === 200
        ? json(route, 200, sesion)
        : json(route, tokenEstado, { code: tokenEstado, error_code: 'refresh_token_already_used', msg: 'Invalid Refresh Token: Already Used' });
    }
    if (ruta.startsWith('/logout')) return route.fulfill({ status: 204, headers: CORS });
    return json(route, 200, {});
  });
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => ws.close());
  return registro;
}

const haySesionGuardada = (page: Page) => page.evaluate((clave) => localStorage.getItem(clave) !== null, CLAVE_SESION);

async function violacionesSerias(page: Page): Promise<string[]> {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations.filter((v) => IMPACTOS_SERIOS.has(v.impact ?? '')).map((v) => v.id);
}

test.describe('B1 traspaso: rechazos y fragmentos ajenos sin inicio de sesión (S3)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env con PUBLIC_SUPABASE_URL');
  test.skip(() => SUPERFICIE === 'portal', 'El portal no recibe traspasos: se prueba en todo o backoffice');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('antiguo (> 120 s): se borra del historial, ACC-TRASPASO y formulario, sin llamar a Auth', async ({ page }) => {
    const registro = await interceptar(page);
    await page.goto(`/entrar?volver=%2Fbackoffice${fragmento(sesionPortal('validador'), { haceS: 300 })}`);
    await expect(page.getByTestId('aviso-traspaso-rechazado')).toBeVisible();
    await expect(page.getByTestId('pantalla-entrar')).toHaveAttribute('data-traspaso', 'rechazado');
    await expect(page.getByTestId('form-entrar')).toBeVisible();
    await expect(page.getByTestId('lnk-volver-portal')).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(new URL(page.url()).search).toBe('?volver=%2Fbackoffice');
    expect(registro.auth.filter((a) => /\/(token|user|logout)/.test(a))).toEqual([]);
    expect(await haySesionGuardada(page)).toBe(false);
    expect(await violacionesSerias(page)).toEqual([]);

    await page.getByTestId('btn-entrar-de-nuevo').click();
    await expect(page.getByTestId('aviso-traspaso-rechazado')).toHaveCount(0);
    await expect(page.getByTestId('input-correo')).toBeFocused();
  });

  test('token vencido con expires_in/expires_at reescritos para parecer recién construido: ACC-TRASPASO sin llamar a Auth (A-01)', async ({ page }) => {
    const registro = await interceptar(page);
    // `expires_in` y `expires_at` viajan en claro en el fragmento: quien lo capture los reescribe y el enlace vuelve
    // a parecer nuevo (`expires_at − expires_in = ahora`, dentro de los 120 s). La única cota que no puede tocar es
    // el `exp` que Auth firmó dentro del access token, y es la que `vigenciaToken()` lee.
    await page.goto(`/entrar?volver=%2Fbackoffice${fragmento(conTokenVencido(sesionPortal('validador')))}`);
    await expect(page.getByTestId('aviso-traspaso-rechazado')).toBeVisible();
    await expect(page.getByTestId('pantalla-entrar')).toHaveAttribute('data-traspaso', 'rechazado');
    await expect(page.getByTestId('form-entrar')).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(registro.auth.filter((a) => /\/(token|user|logout)/.test(a))).toEqual([]);
    expect(await haySesionGuardada(page)).toBe(false);
  });

  test('sin refresh_token: rechazado por faltar parámetros, sin llamar a Auth', async ({ page }) => {
    const registro = await interceptar(page);
    await page.goto(`/entrar?volver=%2Fbackoffice${fragmento(sesionPortal('validador'), { sin: 'refresh_token' })}`);
    await expect(page.getByTestId('aviso-traspaso-rechazado')).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(registro.auth.filter((a) => /\/(token|user|logout)/.test(a))).toEqual([]);
    expect(await haySesionGuardada(page)).toBe(false);
  });

  test('type=traspaso fuera de /entrar: se ignora y se borra; sin sesión termina en /entrar sin aviso', async ({ page }) => {
    const registro = await interceptar(page);
    await page.goto(`/backoffice${fragmento(sesionPortal('validador'))}`);
    await expect(page).toHaveURL(/\/entrar(\?|$)/);
    await expect(page.getByTestId('form-entrar')).toBeVisible();
    await expect(page.getByTestId('pantalla-entrar')).toHaveAttribute('data-traspaso', 'ninguno');
    await expect(page.getByTestId('aviso-traspaso-rechazado')).toHaveCount(0);
    expect(await page.evaluate(() => location.hash)).toBe('');
    expect(registro.auth.filter((a) => /\/(token|user|logout)/.test(a))).toEqual([]);
    expect(await haySesionGuardada(page)).toBe(false);
  });

  test('refreshSession falla (token reutilizado): setSession → refresh → sesión descartada con ACC-TRASPASO', async ({ page }) => {
    const registro = await interceptar(page, 400);
    await page.goto(`/entrar?volver=%2Fbackoffice${fragmento(sesionPortal('validador'))}`);
    await expect(page.getByTestId('aviso-traspaso-rechazado')).toBeVisible();
    await expect(page.getByTestId('pantalla-entrar')).toHaveAttribute('data-traspaso', 'rechazado');
    expect(await page.evaluate(() => location.hash)).toBe('');
    const refrescos = registro.auth.filter((a) => a === 'POST /token?refresh_token');
    expect(refrescos).toHaveLength(1);
    expect(registro.auth.indexOf('GET /user')).toBeGreaterThanOrEqual(0);
    expect(registro.auth.indexOf('GET /user')).toBeLessThan(registro.auth.indexOf('POST /token?refresh_token'));
    expect(await haySesionGuardada(page)).toBe(false);
    await expect(page).toHaveURL(/\/entrar\?volver=%2Fbackoffice$/);
  });

  test('un #access_token sin type=traspaso no crea sesión: ni auth-js ni el traspaso lo procesan (los enlaces de correo usan token_hash)', async ({ page }) => {
    const registro = await interceptar(page);
    const sesion = sesionPortal('validador');
    await page.goto(`/entrar?volver=%2Fbackoffice${fragmento(sesion, { tipo: 'magiclink' })}`);
    await expect(page.getByTestId('form-entrar')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(registro.bearerUser.includes(`Bearer ${sesion.access_token}`), 'nadie pidió el usuario del token del fragmento').toBe(false);
    expect(await haySesionGuardada(page)).toBe(false);
    await expect(page.getByTestId('aviso-traspaso-rechazado')).toHaveCount(0);
    expect(registro.auth.filter((a) => /\/(token|user|logout)/.test(a))).toEqual([]);
  });
});

interface Arranque {
  readonly ruta: string;
  readonly traspaso: boolean;
  readonly sesion: boolean;
}

test.describe('B2 traspaso real portal → backoffice con validador@qtpillo.dev (S3, DA-40)', () => {
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env con PUBLIC_SUPABASE_URL');
  test.skip(() => !tieneCredencial('VALIDADOR'), 'Faltan credenciales del validador e2e en .env.web-e2e.local');

  test('un inicio de sesión: «Ir al backoffice» traspasa por fragmento, rota dos veces el refresh token y no deja tokens en URL, historial ni peticiones', async ({ page, baseURL, request }) => {
    const mismoOrigen = BACKOFFICE_URL !== '' && baseURL !== undefined && new URL(BACKOFFICE_URL).origin === new URL(baseURL).origin;
    test.skip(
      SUPERFICIE !== 'todo' || !mismoOrigen,
      'Requiere PUBLIC_SUPERFICIE=todo y PUBLIC_BACKOFFICE_URL = origen del propio servidor (ng serve --port 4210 y baseURL en 4210)',
    );
    test.setTimeout(120_000);

    // Cada documento registra, antes de que arranque la app, si ya había sesión guardada y cada pushState/replaceState.
    await page.addInitScript((clave: string) => {
      const w = window as unknown as { __qxArranque: Arranque; __qxHistorial: string[] };
      w.__qxArranque = {
        ruta: location.pathname,
        traspaso: new URLSearchParams(location.hash.slice(1)).get('type') === 'traspaso',
        sesion: localStorage.getItem(clave) !== null,
      };
      w.__qxHistorial = [];
      for (const metodo of ['pushState', 'replaceState'] as const) {
        const original = history[metodo].bind(history);
        history[metodo] = (estado: unknown, titulo: string, url?: string | URL | null) => {
          w.__qxHistorial.push(`${metodo} ${String(url ?? '')}`);
          return original(estado, titulo, url);
        };
      }
    }, CLAVE_SESION);

    // 1. Único inicio de sesión real (consume 1 de los 30 por hora).
    await page.goto('/entrar?volver=%2Fmi-cuenta');
    await page.getByTestId('input-correo').fill(CREDENCIALES['E2E_VALIDADOR_EMAIL'] ?? '');
    await page.getByTestId('input-contrasena-entrar').fill(CREDENCIALES['E2E_VALIDADOR_PASSWORD'] ?? '');
    await page.getByTestId('btn-entrar').click();
    await expect(page).toHaveURL(/\/mi-cuenta$/, { timeout: 30_000 });
    const boton = page.getByTestId('pantalla-mi-cuenta').getByTestId('btn-ir-backoffice');
    await expect(boton).toBeVisible();
    await expect(boton).toHaveAttribute('data-externo', 'true');

    const emitida = await page.evaluate((clave) => {
      const s = JSON.parse(localStorage.getItem(clave) ?? 'null') as { access_token: string; refresh_token: string; user: { id: string } } | null;
      return s ? { at: s.access_token, rt: s.refresh_token, uid: s.user.id } : null;
    }, CLAVE_SESION);
    expect(emitida, 'sesión del validador guardada en el portal').not.toBeNull();
    if (emitida === null) return;
    if (CREDENCIALES['E2E_VALIDADOR_UID']) expect(emitida.uid === CREDENCIALES['E2E_VALIDADOR_UID'], 'uid del validador e2e').toBe(true);

    // 2. Observación desde el clic: peticiones, Referer, refresco y rol.
    const peticiones = { conToken: 0, refererConToken: 0, logout: 0, refrescos: [] as number[], roles: [] as string[] };
    const contieneToken = (texto: string) => texto.includes('access_token') || texto.includes(emitida.at) || texto.includes(emitida.rt);
    page.on('request', (r) => {
      if (contieneToken(r.url())) peticiones.conToken += 1;
      if (contieneToken(r.headers()['referer'] ?? '')) peticiones.refererConToken += 1;
      if (/\/auth\/v1\/logout/.test(r.url())) peticiones.logout += 1;
    });
    page.on('response', async (r) => {
      const url = new URL(r.url());
      if (url.pathname.endsWith('/auth/v1/token') && url.searchParams.get('grant_type') === 'refresh_token') peticiones.refrescos.push(r.status());
      if (url.pathname.endsWith('/rest/v1/perfiles') && r.request().method() === 'GET') {
        const cuerpo = (await r.json().catch(() => [])) as { rol?: string }[];
        for (const fila of cuerpo) if (fila.rol) peticiones.roles.push(fila.rol);
      }
    });

    await boton.click();
    await expect(page).toHaveURL(/\/backoffice$/, { timeout: 30_000 });
    await expect(page.getByTestId('bandeja')).toBeVisible({ timeout: 30_000 });

    // 3. El documento del backoffice arrancó en /entrar con el fragmento y SIN la sesión del portal en localStorage.
    const arranque = await page.evaluate(() => (window as unknown as { __qxArranque: Arranque }).__qxArranque);
    expect(arranque).toEqual({ ruta: '/entrar', traspaso: true, sesion: false });

    // 4. Fragmento fuera de la URL y del historial: la primera escritura es replaceState a /entrar?volver sin hash.
    expect(await page.evaluate(() => location.hash)).toBe('');
    const historial = await page.evaluate(() => (window as unknown as { __qxHistorial: string[] }).__qxHistorial);
    expect(historial.some(contieneToken), 'ninguna entrada del historial lleva tokens').toBe(false);
    expect(historial[0]).toBe('replaceState /entrar?volver=%2Fbackoffice');

    // 5. Sesión activa del mismo validador con el refresh token rotado; rol leído de perfiles.
    const final = await page.evaluate((clave) => {
      const s = JSON.parse(localStorage.getItem(clave) ?? 'null') as { refresh_token: string; user: { id: string } } | null;
      return s ? { rt: s.refresh_token, uid: s.user.id } : null;
    }, CLAVE_SESION);
    expect(final, 'sesión activa en el backoffice').not.toBeNull();
    expect(final?.uid === emitida.uid, 'la sesión del backoffice es la del validador').toBe(true);
    expect(final?.rt !== emitida.rt, 'refresh_token rotado (distinto del emitido)').toBe(true);
    expect(peticiones.refrescos.filter((estado) => estado === 200).length, 'dos refrescos 200 (setSession → refreshSession → refreshSession)').toBeGreaterThanOrEqual(2);
    expect(peticiones.roles).toContain('validador');

    // 6. Ningún request con tokens en la URL ni en Referer, y el portal no llamó a /logout (revocaría la sesión traspasada).
    expect(peticiones.conToken, 'peticiones con token en la URL').toBe(0);
    expect(peticiones.refererConToken, 'peticiones con token en Referer').toBe(0);
    expect(peticiones.logout, 'POST /logout durante el traspaso').toBe(0);

    // 7. Doble rotación en el servidor: el refresh token del fragmento queda como abuelo del activo. GoTrue solo acepta el
    // reuso del padre inmediato (o dentro de la ventana de 10 s); pasada la ventana, reusar el abuelo responde 400 y
    // cierra la sesión en el servidor sin entregar tokens. El validador tendría que volver a entrar: por eso va al final.
    await page.waitForTimeout(11_000);
    const reuso = await request.post(`${URL_SUPABASE}/auth/v1/token?grant_type=refresh_token`, {
      headers: { apikey: ANON_KEY, 'content-type': 'application/json' },
      data: { refresh_token: emitida.rt },
    });
    const cuerpo = (await reuso.json().catch(() => ({}))) as { refresh_token?: string; access_token?: string };
    expect(
      reuso.status(),
      reuso.status() === 200
        ? 'El refresh token del fragmento sigue abriendo sesión tras el doble refresco: GoTrue lo trató como padre del activo o dentro de la ventana de reuso; revisar DA-40'
        : 'reuso del refresh token del fragmento tras el doble refresco',
    ).toBe(400);
    expect(typeof cuerpo.refresh_token === 'string' || typeof cuerpo.access_token === 'string', 'el reuso no entrega tokens').toBe(false);
    test.info().annotations.push({ type: 'reuso-refresh-token-abuelo', description: `HTTP ${reuso.status()}` });
  });
});
