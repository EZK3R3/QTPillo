import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * E7 — cuenta ciudadana (`/mi-cuenta`, DA-18) en el proyecto móvil. Auth está interceptado: `/auth/v1/otp`
 * responde 200 (o 422 para una cuenta inexistente) y `/auth/v1/verify` crea una sesión sintética con el código
 * válido y responde 403 `otp_expired` con cualquier otro. No se envía ningún correo real ni se crea nada en el
 * remoto; `perfiles` y `v_mis_reportes` también se interceptan porque el JWT sintético no vale en la base.
 * Contra el remoto real el correo trae solo el enlace (plantillas sin publicar): el código solo se prueba así.
 */

function leerEnv(ruta: string): Record<string, string> {
  if (!existsSync(ruta)) return {};
  const valores: Record<string, string> = {};
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const limpia = linea.trim();
    const igual = limpia.indexOf('=');
    if (!limpia || limpia.startsWith('#') || igual < 1) continue;
    valores[limpia.slice(0, igual).trim()] = limpia.slice(igual + 1).trim().replace(/^['"]|['"]$/g, '');
  }
  return valores;
}

const web = leerEnv(resolve(process.cwd(), '.env'));
const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] ?? '';
const configurado = URL_SUPABASE.length > 0;
const REF = configurado ? new URL(URL_SUPABASE).hostname.split('.')[0] : '';
const CLAVE_SESION = `sb-${REF}-auth-token`;

const CODIGO_VALIDO = '246810';
const CORREO = 'persona.sintetica@example.com';
const UID_CUENTA = '0e2e0000-0000-4000-8000-0000000000c1';
const UID_ANONIMO = '0e2e0000-0000-4000-8000-0000000000a2';
const MENSAJE_ACCESO = 'Si ese correo guarda tus reportes, te enviamos un enlace y un código para entrar. Puede tardar unos minutos.';
const MENSAJE_CODIGO = 'El código no es válido o venció. Pide uno nuevo.';
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

function base64url(valor: string): string {
  return Buffer.from(valor, 'utf8').toString('base64url');
}

/** JWT sintético (firma no verificable): supabase-js solo lo decodifica; la base nunca lo recibe (todo interceptado). */
function jwtSintetico(uid: string, anonimo: boolean, correo: string | null): string {
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  const cabecera = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const cuerpo = base64url(
    JSON.stringify({ iss: `${URL_SUPABASE}/auth/v1`, sub: uid, aud: 'authenticated', role: 'authenticated', exp, iat: exp - 6 * 3600, is_anonymous: anonimo, ...(correo ? { email: correo } : {}) }),
  );
  return `${cabecera}.${cuerpo}.${base64url('firma-sintetica')}`;
}

function usuario(uid: string, anonimo: boolean, correo: string | null) {
  const ahora = new Date().toISOString();
  return {
    id: uid,
    aud: 'authenticated',
    role: 'authenticated',
    email: correo ?? '',
    ...(correo ? { email_confirmed_at: ahora, confirmed_at: ahora } : {}),
    app_metadata: correo ? { provider: 'email', providers: ['email'] } : {},
    user_metadata: {},
    identities: [],
    is_anonymous: anonimo,
    created_at: ahora,
    updated_at: ahora,
  };
}

function sesion(uid: string, anonimo: boolean, correo: string | null) {
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  return {
    access_token: jwtSintetico(uid, anonimo, correo),
    token_type: 'bearer',
    expires_in: 6 * 3600,
    expires_at: exp,
    refresh_token: 'refresh-sintetico',
    user: usuario(uid, anonimo, correo),
  };
}

async function inyectarSesionAnonima(page: Page): Promise<void> {
  await page.addInitScript(
    ([clave, valor]) => {
      if (!localStorage.getItem(clave)) localStorage.setItem(clave, valor);
    },
    [CLAVE_SESION, JSON.stringify(sesion(UID_ANONIMO, true, null))] as const,
  );
}

async function sesionDelNavegador(page: Page): Promise<{ user: { id: string; is_anonymous?: boolean; email?: string } } | null> {
  const crudo = await page.evaluate((k) => localStorage.getItem(k), CLAVE_SESION);
  return crudo ? (JSON.parse(crudo) as { user: { id: string; is_anonymous?: boolean; email?: string } }) : null;
}

interface Intercepciones {
  readonly otp: { email?: string; create_user?: boolean; gotrue_meta_security?: { captcha_token?: string } }[];
  readonly verify: { email?: string; token?: string; type?: string }[];
  readonly anonimas: number;
}

/** Intercepta Auth y las lecturas que el JWT sintético no puede satisfacer. `otpEstado` fuerza la respuesta de /otp. */
async function interceptarAuth(page: Page, otpEstado = 200): Promise<Intercepciones> {
  const registro: { otp: Intercepciones['otp']; verify: Intercepciones['verify']; anonimas: number } = { otp: [], verify: [], anonimas: 0 };
  const json = (route: Route, status: number, cuerpo: unknown) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(cuerpo) });

  // supabase-js añade `?redirect_to=` a /otp, /verify y PUT /user cuando hay emailRedirectTo: los patrones llevan `**` final.
  await page.route('**/auth/v1/otp**', async (route) => {
    registro.otp.push(JSON.parse(route.request().postData() ?? '{}'));
    if (otpEstado === 200) return json(route, 200, {});
    return json(route, otpEstado, { code: otpEstado, error_code: 'otp_disabled', msg: 'Signups not allowed for otp' });
  });
  await page.route('**/auth/v1/verify**', async (route) => {
    const cuerpo = JSON.parse(route.request().postData() ?? '{}') as { email?: string; token?: string; type?: string };
    registro.verify.push(cuerpo);
    // `email_change` confirma el correo de la sesión anónima: Auth devuelve el MISMO uid, ya con cuenta (DA-18).
    if (cuerpo.token === CODIGO_VALIDO && cuerpo.type === 'email_change') return json(route, 200, sesion(UID_ANONIMO, false, cuerpo.email ?? CORREO));
    if (cuerpo.token === CODIGO_VALIDO) return json(route, 200, sesion(UID_CUENTA, false, cuerpo.email ?? CORREO));
    return json(route, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
  });
  await page.route('**/auth/v1/signup**', async (route) => {
    // Un inicio anónimo desde /mi-cuenta sería un defecto: se cuenta y se responde algo válido para no colgar la página.
    registro.anonimas += 1;
    return json(route, 200, sesion(UID_ANONIMO, true, null));
  });
  await page.route('**/auth/v1/user**', (route) => json(route, 200, usuario(UID_CUENTA, false, CORREO)));
  await page.route('**/auth/v1/token**', (route) => json(route, 200, sesion(UID_CUENTA, false, CORREO)));
  await page.route('**/auth/v1/logout**', (route) => json(route, 204, {}));
  await page.route('**/rest/v1/perfiles**', (route) => json(route, 200, [{ rol: 'ciudadano' }]));
  await page.route('**/rest/v1/v_mis_reportes**', (route) => json(route, 200, []));
  await page.route('**/rest/v1/rpc/limites_captura', (route) => json(route, 200, null));
  await page.route('**/realtime/v1/**', (route) => route.abort());
  return registro;
}

async function violacionesSerias(page: Page): Promise<string[]> {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations.filter((v) => IMPACTOS_SERIOS.has(v.impact ?? '')).map((v) => `${v.id}: ${v.help}`);
}

test.describe('cuenta ciudadana (E7, DA-18)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env');
  test.skip(({ isMobile }) => !isMobile, 'La cuenta ciudadana se prueba en el proyecto móvil (PWA)');

  test('sin sesión: abrir /mi-cuenta no crea sesión; pedir acceso muestra el mensaje neutro y el formulario de código, y es accesible', async ({ page }) => {
    const auth = await interceptarAuth(page);
    await page.goto('/mi-cuenta');
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'sin_sesion');
    expect(await sesionDelNavegador(page)).toBeNull();
    expect(auth.anonimas).toBe(0);
    await expect(page.getByTestId('form-codigo-cuenta')).toHaveCount(0);
    await expect(page.getByTestId('captcha')).toHaveAttribute('data-activo', 'false');
    await expect(page.locator('script[src*="challenges.cloudflare.com"]')).toHaveCount(0);
    expect(await violacionesSerias(page)).toEqual([]);

    await page.getByTestId('input-correo-cuenta').fill(CORREO);
    await page.getByTestId('btn-enviar-acceso-cuenta').click();
    await expect(page.getByTestId('aviso-acceso-enviado')).toContainText(MENSAJE_ACCESO);
    await expect(page.getByTestId('form-codigo-cuenta')).toBeVisible();
    await expect(page.getByTestId('form-codigo-cuenta')).toHaveAttribute('data-tipo', 'email');
    await expect(page.getByTestId('form-codigo-cuenta')).toContainText('Abre el enlace del correo o escribe el código de 6 dígitos');
    await expect(page.getByTestId('input-codigo-cuenta')).toBeFocused();
    expect(auth.otp).toHaveLength(1);
    expect(auth.otp[0]).toMatchObject({ email: CORREO, create_user: false });
    expect(auth.otp[0]?.gotrue_meta_security?.captcha_token).toBeUndefined();
    expect(auth.anonimas).toBe(0);
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('una cuenta inexistente (422 interceptado) recibe exactamente el mismo mensaje y el mismo formulario (E7.3)', async ({ page }) => {
    await interceptarAuth(page, 422);
    await page.goto('/mi-cuenta');
    await page.getByTestId('input-correo-cuenta').fill('nadie.sintetico@example.com');
    await page.getByTestId('btn-enviar-acceso-cuenta').click();
    await expect(page.getByTestId('aviso-acceso-enviado')).toHaveText(new RegExp(MENSAJE_ACCESO.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await expect(page.getByTestId('aviso-acceso-enviado')).not.toContainText(/existe|registrad|signup/i);
    await expect(page.getByTestId('error-acceso-cuenta')).toHaveText('');
    await expect(page.getByTestId('form-codigo-cuenta')).toBeVisible();
  });

  test('código con formato incorrecto no llama a Auth; código inválido da el mensaje neutro sin crear sesión', async ({ page }) => {
    const auth = await interceptarAuth(page);
    await page.goto('/mi-cuenta');
    await page.getByTestId('input-correo-cuenta').fill(CORREO);
    await page.getByTestId('btn-enviar-acceso-cuenta').click();
    await expect(page.getByTestId('form-codigo-cuenta')).toBeVisible();

    await page.getByTestId('input-codigo-cuenta').fill('12ab');
    await page.getByTestId('btn-verificar-codigo').click();
    await expect(page.getByTestId('error-codigo-cuenta')).toContainText('ACC-CODIGO-FORMATO');
    expect(auth.verify).toHaveLength(0);

    await page.getByTestId('input-codigo-cuenta').fill('000000');
    await page.getByTestId('btn-verificar-codigo').click();
    await expect(page.getByTestId('error-codigo-cuenta')).toContainText(MENSAJE_CODIGO);
    await expect(page.getByTestId('error-codigo-cuenta')).not.toContainText(/existe|registrad|expired/i);
    expect(auth.verify).toHaveLength(1);
    expect(auth.verify[0]).toMatchObject({ email: CORREO, token: '000000', type: 'email' });
    expect(await sesionDelNavegador(page)).toBeNull();
    expect(auth.anonimas).toBe(0);
  });

  test('código válido: la sesión queda creada con la cuenta y la pantalla sigue a /mis-reportes (E7.2)', async ({ page }) => {
    // Angular avisa por consola (NG0953) si un componente emite un output ya destruido: ese aviso delata que
    // `verificado` se emitió después de que el estado de la cuenta retirara el formulario y la navegación se perdió.
    const avisos: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'warning' || m.type() === 'error') avisos.push(m.text());
    });
    const auth = await interceptarAuth(page);
    await page.goto('/mi-cuenta');
    await page.getByTestId('input-correo-cuenta').fill(CORREO);
    await page.getByTestId('btn-enviar-acceso-cuenta').click();
    await expect(page.getByTestId('form-codigo-cuenta')).toBeVisible();

    await page.getByTestId('input-codigo-cuenta').fill(CODIGO_VALIDO);
    await page.getByTestId('btn-verificar-codigo').click();
    await expect.poll(async () => (await sesionDelNavegador(page))?.user.id ?? null).toBe(UID_CUENTA);
    expect((await sesionDelNavegador(page))?.user.is_anonymous).toBe(false);
    expect(auth.verify).toHaveLength(1);
    expect(auth.verify[0]).toMatchObject({ email: CORREO, token: CODIGO_VALIDO, type: 'email' });
    await expect(page).toHaveURL(/\/mis-reportes$/, { timeout: 15_000 });
    // Con la cuenta ya no se ofrece vincular correo.
    await expect(page.getByTestId('estado-vacio').or(page.getByTestId('lista-reportes'))).toBeVisible();
    await expect(page.getByTestId('vincular-correo')).toHaveCount(0);
    expect(auth.anonimas).toBe(0);
    // Se evalúa al final, con la navegación ya hecha: el aviso NG0953 se registraría en el momento de la emisión.
    expect(avisos.filter((a) => /destroyed|destruid|NG0953/i.test(a)), 'emisión sobre un componente destruido').toEqual([]);
  });

  test('con sesión anónima: describe el estado, ofrece vincular correo y entrar con un correo que ya guarda reportes; el enlace a «Mi cuenta» existe en Mis reportes', async ({ page }) => {
    const auth = await interceptarAuth(page);
    await inyectarSesionAnonima(page);
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('nav-mi-cuenta')).toHaveAttribute('href', '/mi-cuenta');
    await expect(page.getByTestId('vincular-correo')).toBeVisible();
    await page.getByTestId('nav-mi-cuenta').click();

    await expect(page).toHaveURL(/\/mi-cuenta$/);
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'anonima');
    await expect(page.getByTestId('vincular-correo')).toBeVisible();
    await expect(page.getByTestId('form-entrar-cuenta')).toHaveCount(0);
    await expect(page.getByTestId('aviso-pendientes-cuenta')).toHaveCount(0);
    expect(await violacionesSerias(page)).toEqual([]);

    // Entrar con un correo que ya guarda reportes: el formulario aparece a pedido y la sesión anónima sigue intacta.
    await page.getByTestId('lnk-entrar-con-correo').click();
    await expect(page.getByTestId('form-entrar-cuenta')).toBeVisible();
    await expect(page.getByTestId('btn-enviar-acceso-cuenta')).toBeEnabled();
    await expect(page.getByTestId('vincular-correo')).toBeVisible();

    // Vincular: `updateUser` (PUT /auth/v1/user?redirect_to=…) no lleva CAPTCHA; Auth devuelve el mismo usuario anónimo
    // con `new_email` pendiente y la pantalla pasa a `pendiente_confirmacion` con el código en modo email_change (E7.1).
    const puts: Record<string, unknown>[] = [];
    await page.route('**/auth/v1/user**', (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      puts.push(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...usuario(UID_ANONIMO, true, null), new_email: CORREO }) });
    });
    await page.getByTestId('vincular-correo').getByTestId('input-correo').fill(CORREO);
    await page.getByTestId('btn-vincular-correo').click();
    await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'pendiente_confirmacion');
    await expect(page.getByTestId('correo-pendiente-cuenta')).toContainText('p***a@example.com');
    await expect(page.getByTestId('form-codigo-cuenta')).toHaveAttribute('data-tipo', 'email_change');
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ email: CORREO });
    expect(puts[0]).not.toHaveProperty('gotrue_meta_security');
    expect(auth.anonimas).toBe(0);
    expect((await sesionDelNavegador(page))?.user.id).toBe(UID_ANONIMO);
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('vincular desde Mis reportes y confirmar con el código: mismo uid, sesión con cuenta y aviso «Correo confirmado» en la lista (E7.1)', async ({ page }) => {
    const avisos: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'warning' || m.type() === 'error') avisos.push(m.text());
    });
    const auth = await interceptarAuth(page);
    await inyectarSesionAnonima(page);
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('vincular-correo')).toBeVisible();
    await expect(page.getByTestId('aviso-correo-confirmado')).toHaveCount(0);

    const puts: Record<string, unknown>[] = [];
    await page.route('**/auth/v1/user**', (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      puts.push(JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown>);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...usuario(UID_ANONIMO, true, null), new_email: CORREO }) });
    });
    await page.getByTestId('vincular-correo').getByTestId('input-correo').fill(CORREO);
    await page.getByTestId('btn-vincular-correo').click();
    await expect(page.getByTestId('aviso-vincular-enviado')).toBeVisible();
    await expect(page.getByTestId('form-codigo-cuenta')).toHaveAttribute('data-tipo', 'email_change');
    expect(puts).toHaveLength(1);

    await page.getByTestId('input-codigo-cuenta').fill(CODIGO_VALIDO);
    await page.getByTestId('btn-verificar-codigo').click();

    // La sesión conserva el uid y deja de ser anónima; la lista retira la invitación y muestra el aviso de confirmación.
    await expect.poll(async () => (await sesionDelNavegador(page))?.user.is_anonymous ?? null).toBe(false);
    expect((await sesionDelNavegador(page))?.user.id).toBe(UID_ANONIMO);
    await expect(page).toHaveURL(/\/mis-reportes$/);
    await expect(page.getByTestId('aviso-correo-confirmado')).toHaveCount(1);
    await expect(page.getByTestId('aviso-correo-confirmado')).toContainText('Correo confirmado. Tus reportes ya están guardados con él.');
    await expect(page.getByTestId('vincular-correo')).toHaveCount(0);
    expect(auth.verify).toHaveLength(1);
    expect(auth.verify[0]).toMatchObject({ email: CORREO, token: CODIGO_VALIDO, type: 'email_change' });
    expect(auth.anonimas).toBe(0);
    expect(await violacionesSerias(page)).toEqual([]);
    expect(avisos.filter((a) => /destroyed|NG0953/i.test(a)), 'emisión sobre un componente destruido').toEqual([]);
  });

  test('la portada enlaza a «Mi cuenta» sin crear sesión', async ({ page }) => {
    const auth = await interceptarAuth(page);
    await page.goto('/');
    await expect(page.getByTestId('nav-mi-cuenta')).toHaveAttribute('href', '/mi-cuenta');
    await page.getByTestId('nav-mi-cuenta').click();
    await expect(page.getByTestId('pantalla-mi-cuenta')).toBeVisible();
    expect(await sesionDelNavegador(page)).toBeNull();
    expect(auth.anonimas).toBe(0);
  });
});
