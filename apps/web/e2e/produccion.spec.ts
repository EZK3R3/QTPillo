import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';

import { VERIFICACION_INTEGRA } from '../src/app/funcionalidades/verificacion/verificacion.fixtures';
import { interceptarTerritorial } from './fixtures/mapa-territorial';
import { claveSesion, sesionSintetica as sesionMapa } from './fixtures/sesion-backoffice';
import { interceptarMetricas, sesionSintetica as sesionMetricas } from './fixtures/metricas';
import { BACKOFFICE_URL, PORTAL_URL, SUPERFICIE } from './fixtures/superficie';
import { emularEsquema } from './fixtures/esquema';
import { interceptar as interceptarExpediente, REPORTE as REPORTE_EXPEDIENTE, sesionSintetica as sesionExpediente } from './fixtures/expediente';

/**
 * Gate de producción (`pnpm --filter web e2e:produccion`, tras `build`): sirve `dist/web/browser` con
 * `scripts/servir-dist.mjs` y comprueba lo que `ng serve` de desarrollo no puede ver, sin consumir inicios de
 * sesión (E11.4):
 * - rutas públicas sin sesión (`/`, `/infracciones`, `/verificar`, `/mi-cuenta`, `/ingresar`, `/crear-cuenta` y
 *   `/recuperar-contrasena`; en `backoffice`, `/entrar`, `/verificar` y `/recuperar-contrasena`): la hoja global
 *   `styles-*.css` se aplica bajo la CSP, el index no lleva manejadores `on*` ni `<script>` inline, cero violaciones CSP
 *   en consola y axe sin violaciones serias en claro y oscuro;
 * - `/mi-cuenta` no crea sesión ni tiene formularios de acceso, y en `/ingresar` y `/crear-cuenta` el CAPTCHA queda
 *   inactivo sin script del proveedor (E7, E8.1, DA-76);
 * - `/` sin sesión: el panel de acceso enlaza a `/ingresar` y `/crear-cuenta` sin ningún `POST /auth/v1/*` (S1);
 * - `/backoffice/metricas` y `/backoffice/mapa` (también desde un enlace guardado con `?vista=celdas`) con sesión
 *   inyectada y PostgREST interceptado: las gráficas (ECharts SVG), el GeoJSON como objeto y la lectura estratégica se
 *   dibujan bajo la CSP sin `unsafe-eval` y el CSV del mapa territorial se descarga (E1.5, E3.1, DA-15, DA-97, MT-67);
 * - `/backoffice/verificar/**` con la misma sesión y `rpc/verificar_expediente` interceptado: «Verificar» de la cabecera,
 *   del pie y de la subnavegación no sale del backoffice, la búsqueda termina en `/backoffice/verificar/<número>` con la
 *   interfaz del personal, al imprimir solo sale el documento y `/verificar` pública sigue igual;
 * - `/infracciones` sin red: el catálogo sale del `dataGroup` `catalogos-publicos` del service worker (E9.3, DA-32);
 * - PWA instalable (S1, S8): `/manifest.webmanifest` 200 `application/manifest+json` idéntico a `src/` con los campos
 *   de instalabilidad, `link[rel=manifest]`, íconos, capturas y atajos 200 `image/png`, `ngsw.json` 200 y, en móvil,
 *   el service worker activo tras una visita y controlando la recarga.
 *
 * Por superficie (DA-54, `PUBLIC_SUPERFICIE` del build): en `backoffice` las rutas públicas son `/entrar` y `/verificar`,
 * `/` y las rutas ciudadanas terminan en `/entrar`, la cabecera es la del personal y `Permissions-Policy` niega la cámara;
 * en `portal`, `/backoffice/**` y `/entrar` salen al origen de PUBLIC_BACKOFFICE_URL (interceptado con `page.route`, sin
 * red) con `volver` y sin `#access_token` porque no hay sesión. Los grupos ciudadanos no corren en `backoffice` y los
 * del backoffice no corren en `portal`.
 */

const expect = expectBase.configure({ timeout: 20_000 });
const RUTAS =
  SUPERFICIE === 'backoffice'
    ? ['/entrar', '/verificar', '/recuperar-contrasena']
    : ['/', '/infracciones', '/verificar', '/mi-cuenta', '/ingresar', '/crear-cuenta', '/recuperar-contrasena'];
const CIUDADANA = SUPERFICIE !== 'backoffice';
const CON_BACKOFFICE = SUPERFICIE !== 'portal';
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
/** Único host externo permitido: el proyecto Supabase. Las fuentes salen del propio origen (D3, `font-src 'self'`). */
const HOSTS_PERMITIDOS = /(^|\.)supabase\.co$/;
const CSP = /Content Security Policy|inline event handler|Refused to|unsafe-eval|EvalError/i;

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

// Como scripts/generar-environment.mjs: primero apps/web/.env y, si falta (CI o gate con el .env apartado), el entorno del proceso.
const web = leerEnv(resolve(process.cwd(), '.env'));
const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] || process.env['PUBLIC_SUPABASE_URL'] || '';
const ANON_KEY = web['PUBLIC_SUPABASE_ANON_KEY'] || process.env['PUBLIC_SUPABASE_ANON_KEY'] || '';
const configurado = Boolean(URL_SUPABASE && ANON_KEY);
/**
 * Origen del servidor MCP del build (C2-E9). Aquí la variable del proceso manda sobre `apps/web/.env`, igual que
 * en `scripts/generar-environment.mjs` y `scripts/servir-dist.mjs`: el gate se corre con la variable puesta.
 * Vacía = este despliegue no tiene transporte MCP y la comprobación no aplica.
 */
const MCP_URL = String(process.env['PUBLIC_MCP_URL'] ?? web['PUBLIC_MCP_URL'] ?? '')
  .trim()
  .replace(/\/+$/, '');

/** Fuentes de `connect-src` de una política CSP (cabecera o `<meta>`). */
function conexionesDe(politica: string): string[] {
  const bloque = politica
    .split(';')
    .map((b) => b.trim())
    .find((b) => /^connect-src(\s|$)/i.test(b));
  return bloque ? bloque.split(/\s+/).slice(1) : [];
}

/** `--qx-bg` claro de `:root` en tokens.css, como `rgb(r, g, b)`. */
function fondoClaro(): string {
  const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
  const hex = /--qx-bg:\s*#([0-9a-f]{6})/i.exec(tokens)?.[1];
  if (!hex) throw new Error('tokens.css sin --qx-bg');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

function capturarErrores(page: Page): string[] {
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errores.push(m.text());
  });
  page.on('pageerror', (e) => errores.push(e.message));
  return errores;
}

/** Hosts distintos de loopback a los que la página intentó llegar. */
function vigilarHosts(page: Page): Set<string> {
  const hosts = new Set<string>();
  page.on('request', (r) => {
    const host = new URL(r.url()).hostname;
    if (!/^(localhost|127\.0\.0\.1)$/.test(host)) hosts.add(host);
  });
  return hosts;
}

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

/** axe en claro y en oscuro; la consola se evalúa antes porque axe-core dispara a propósito la CSP (connect-src). */
async function axeClaroYOscuro(page: Page) {
  await emularEsquema(page, 'light');
  expect(await violacionesSerias(page)).toEqual([]);
  await emularEsquema(page, 'dark');
  expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
  expect(await violacionesSerias(page)).toEqual([]);
}

test.use({ serviceWorkers: 'block', colorScheme: 'light' });

for (const ruta of RUTAS) {
  test(`${ruta}: hoja global aplicada, sin manejadores inline ni violaciones CSP, axe sin serias`, async ({ page }) => {
    const errores = capturarErrores(page);

    const respuesta = await page.goto(ruta, { waitUntil: 'load' });
    expect(respuesta?.status()).toBe(200);

    // Comprobaciones blandas: una corrida en rojo informa TODAS las causas, no solo la primera.
    // Index servido: ningún atributo on* ni <script> sin src.
    const html = (await respuesta?.text()) ?? '';
    expect(html).toContain('<qx-root');
    expect.soft(html.match(/<[a-z][^>]*\son[a-z]+\s*=/gi) ?? [], 'manejadores on* en el index').toEqual([]);
    expect.soft(html.match(/<script(?![^>]*\ssrc=)[^>]*>/gi) ?? [], '<script> inline en el index').toEqual([]);

    await expect(page.locator('main h1').first()).toBeAttached();
    await expect.soft(page.locator('link[media="print"][onload]')).toHaveCount(0);

    const estilos = await page.evaluate(() => {
      const hoja = [...document.styleSheets].find((s) => s.href?.includes('/styles-'));
      const cuerpo = getComputedStyle(document.body);
      return {
        hoja: Boolean(hoja),
        media: hoja ? hoja.media.mediaText : null,
        aplicaEnPantalla: hoja ? matchMedia(hoja.media.mediaText || 'all').matches : false,
        reglas: hoja ? hoja.cssRules.length : 0,
        fuente: cuerpo.fontFamily,
        fondo: cuerpo.backgroundColor,
      };
    });
    expect(estilos.hoja, 'la hoja global styles-*.css está enlazada').toBe(true);
    expect.soft(estilos.aplicaEnPantalla, `la hoja global aplica en pantalla (media="${estilos.media}")`).toBe(true);
    expect.soft(estilos.reglas, 'reglas de la hoja global').toBeGreaterThan(0);
    expect.soft(estilos.fuente, 'font-family del body').toContain('Lato');
    expect.soft(estilos.fondo, 'fondo del body = --qx-bg claro').toBe(fondoClaro());

    // Consola ANTES de axe: axe-core lee hojas de terceros con fetch() y eso dispara connect-src a propósito.
    expect.soft(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    expect(test.info().errors.length, 'comprobaciones de producción fallidas (detalle arriba)').toBe(0);

    await axeClaroYOscuro(page);
  });
}

test('C2-E9: con PUBLIC_MCP_URL su origen está en connect-src (index y cabecera de hosting) y el navegador puede conectarse', async ({ page }) => {
  test.skip(!MCP_URL, 'Este build no define PUBLIC_MCP_URL: el transporte MCP no existe y no hay origen que autorizar');
  const origen = new URL(MCP_URL).origin;
  const errores = capturarErrores(page);
  // La salud del MCP se intercepta: el gate no habla con ningún servidor, solo comprueba que la CSP lo permite.
  await page.route(`${origen}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ estado: 'ok' }),
    }),
  );

  const respuesta = await page.goto(RUTAS[0], { waitUntil: 'load' });
  expect(respuesta?.status()).toBe(200);
  expect(conexionesDe(respuesta?.headers()['content-security-policy'] ?? ''), 'connect-src de la cabecera del hosting').toContain(origen);
  const meta = (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')) ?? '';
  expect(conexionesDe(meta), 'connect-src de la meta CSP del index servido').toContain(origen);

  // Prueba real bajo la CSP del build: si el origen no estuviera autorizado, el navegador ni enviaría la petición.
  const estado = await page.evaluate(
    (url) =>
      fetch(`${url}/salud`, { cache: 'no-store', credentials: 'omit' })
        .then((r) => r.status)
        .catch((e: Error) => `error: ${e.message}`),
    origen,
  );
  expect(estado, 'GET <mcpUrl>/salud bajo la CSP del build').toBe(200);
  expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
});

/** Directiva de una política CSP (cabecera o `<meta>`) como lista de fuentes; `null` si no está. */
function directiva(politica: string, nombre: string): string[] | null {
  const bloque = politica
    .split(';')
    .map((b) => b.trim())
    .find((b) => b.toLowerCase().startsWith(`${nombre} `) || b.toLowerCase() === nombre);
  return bloque ? bloque.split(/\s+/).slice(1) : null;
}

test('cabeceras del hosting: X-Frame-Options DENY, font-src y style-src solo del propio origen en la cabecera y en la meta, sin Google Fonts', async ({ page }) => {
  const respuesta = await page.goto(RUTAS[0], { waitUntil: 'load' });
  expect(respuesta?.status()).toBe(200);
  const cabeceras = respuesta?.headers() ?? {};
  expect(cabeceras['x-frame-options']).toBe('DENY');
  expect(cabeceras['x-content-type-options']).toBe('nosniff');
  expect(cabeceras['referrer-policy']).toBe('no-referrer');
  const csp = cabeceras['content-security-policy'] ?? '';
  expect(directiva(csp, 'font-src')).toEqual(["'self'"]);
  expect(directiva(csp, 'style-src')).toEqual(["'self'", "'unsafe-inline'"]);
  expect(directiva(csp, 'frame-ancestors')).toEqual(["'none'"]);
  const meta = (await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')) ?? '';
  expect(directiva(meta, 'font-src'), 'meta CSP del index servido').toEqual(["'self'"]);
  for (const politica of [csp, meta]) expect(politica).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
  await expect(page.locator('link[href*="fonts.googleapis.com"], link[href*="fonts.gstatic.com"]')).toHaveCount(0);
});

test('las fuentes .woff2 de la hoja global se sirven desde el propio origen con 200 y font/woff2', async ({ page, request }) => {
  await page.goto(RUTAS[0], { waitUntil: 'load' });
  const hoja = await page.evaluate(() => [...document.styleSheets].map((s) => s.href ?? '').find((h) => h.includes('/styles-')) ?? '');
  expect(hoja, 'hoja global styles-*.css enlazada').not.toBe('');
  const origen = new URL(page.url()).origin;
  expect(new URL(hoja).origin).toBe(origen);
  const css = await (await request.get(hoja)).text();
  const fuentes = [...new Set([...css.matchAll(/url\(\s*["']?([^"')]+\.woff2)["']?\s*\)/g)].map((m) => new URL(m[1] ?? '', hoja).href))];
  expect(fuentes.length, 'la hoja global declara fuentes woff2 propias').toBeGreaterThanOrEqual(2);
  for (const fuente of fuentes) {
    expect(new URL(fuente).origin, fuente).toBe(origen);
    const r = await request.get(fuente);
    expect.soft(r.status(), fuente).toBe(200);
    expect.soft(r.headers()['content-type'], fuente).toBe('font/woff2');
  }
  expect(test.info().errors.length, 'fuentes fallidas (detalle arriba)').toBe(0);
  const cargadas = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family.replace(/["']/g, '')} ${f.weight}`);
  });
  if (CIUDADANA) expect(cargadas).toEqual(expect.arrayContaining(['Lato 400', 'Lato 700']));
});

test('al imprimir un documento legal solo sale el documento: ni cabecera, ni franja, ni pie, ni navegación', async ({ page }) => {
  test.skip(!CIUDADANA, 'La superficie backoffice no tiene documentos legales');
  const errores = capturarErrores(page);
  await page.goto('/privacidad/politica', { waitUntil: 'load' });
  await expect(page.getByTestId('pantalla-privacidad-politica')).toBeVisible();
  await expect(page.getByTestId('franja-privacidad'), 'sin decisión, la franja está en pantalla').toBeVisible();
  await expect(page.getByTestId('documento-huella')).toHaveAttribute('data-estado', 'lista');
  await page.emulateMedia({ media: 'print' });
  for (const oculto of ['header.cabecera', 'footer.pie', 'nav.nav-movil', '[data-testid="franja-privacidad"]', '[data-testid="btn-imprimir"]']) {
    await expect(page.locator(oculto), `${oculto} no se imprime`).toBeHidden();
  }
  await expect(page.getByTestId('documento-texto')).toBeVisible();
  await expect(page.getByTestId('documento-huella').locator('.huella-completa')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
});

test('/mi-cuenta sin sesión no crea sesión ni tiene formularios de acceso; /ingresar y /crear-cuenta, con el CAPTCHA inactivo sin script del proveedor (E7, E8.1, DA-76)', async ({ page }) => {
  test.skip(!CIUDADANA, 'La superficie backoffice no tiene /mi-cuenta, /ingresar ni /crear-cuenta');
  const errores = capturarErrores(page);
  const auth: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (/\/auth\/v1\//.test(url.pathname)) auth.push(`${r.method()} ${url.pathname}`);
  });

  await page.goto('/mi-cuenta', { waitUntil: 'load' });
  await expect(page.getByTestId('pantalla-mi-cuenta')).toBeVisible();
  await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', 'sin_sesion');
  await expect(page.getByTestId('lnk-ingresar-mi-cuenta')).toBeVisible();
  await expect(page.getByTestId('lnk-crear-cuenta-mi-cuenta')).toBeVisible();
  await expect(page.getByTestId('form-entrar-cuenta')).toHaveCount(0);
  await expect(page.getByTestId('form-codigo-cuenta')).toHaveCount(0);
  for (const ruta of ['/ingresar', '/crear-cuenta']) {
    await page.goto(ruta, { waitUntil: 'load' });
    await expect(page.getByTestId('captcha'), ruta).toHaveAttribute('data-activo', 'false');
    await expect(page.locator('script[src*="challenges.cloudflare.com"]'), ruta).toHaveCount(0);
    await expect(page.locator('iframe'), ruta).toHaveCount(0);
  }
  expect(auth.filter((a) => a.startsWith('POST')), 'abrir estas pantallas no llama a Auth').toEqual([]);
  expect(await page.evaluate((clave) => localStorage.getItem(clave), configurado ? claveSesion(URL_SUPABASE) : 'sb-sin-configurar-auth-token')).toBeNull();
  expect(errores.filter((t) => CSP.test(t))).toEqual([]);
});

test('/ sin sesión: el panel de acceso enlaza a /ingresar y /crear-cuenta y abrir la portada no hace ningún POST /auth/v1/* (S1, DA-76)', async ({ page }) => {
  test.skip(!configurado, 'Falta apps/web/.env (el panel necesita el cliente Supabase configurado)');
  test.skip(!CIUDADANA, 'La superficie backoffice no tiene portada');
  const errores = capturarErrores(page);
  const auth: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (/\/auth\/v1\//.test(url.pathname)) auth.push(`${r.method()} ${url.pathname}`);
  });

  await page.goto('/', { waitUntil: 'load' });
  const panel = page.getByTestId('panel-acceso');
  await expect(panel).toHaveAttribute('data-estado', 'sin_sesion');
  await expect(panel.getByTestId('lnk-ingresar-portada')).toHaveAttribute('href', '/ingresar');
  await expect(panel.getByTestId('lnk-crear-cuenta-portada')).toHaveAttribute('href', '/crear-cuenta');
  await page.waitForLoadState('networkidle');
  expect(auth.filter((a) => a.startsWith('POST')), 'POST a Auth al abrir la portada').toEqual([]);
  expect(await page.evaluate((clave) => localStorage.getItem(clave), claveSesion(URL_SUPABASE))).toBeNull();
  expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
});

test.describe('backoffice con sesión inyectada y PostgREST interceptado (sin inicios de sesión)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env (la clave del almacenamiento de la sesión sale de PUBLIC_SUPABASE_URL)');
  test.skip(() => !CON_BACKOFFICE, 'La superficie portal no tiene rutas del backoffice (salen a su origen)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('/backoffice/metricas: Resumen con real, estado vacío honesto en Benchmark y gráficas ECharts (SVG) de Producción, Benchmark simulado y el Sankey de Infracciones y ciudadanía dibujadas bajo la CSP sin unsafe-eval (E1.5, DA-15, DA-81)', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErrores(page);
    const hosts = vigilarHosts(page);
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionMetricas('validador'))] as const);
    const registro = await interceptarMetricas(page, 'validador');

    await page.goto('/backoffice/metricas');
    await expect(page.getByTestId('pantalla-metricas')).toBeVisible();
    await expect(page.getByTestId('ev-selector-origen')).toHaveValue('real');
    // Resumen por defecto: KPIs y mapa de evidencia (12 × 4) sin celdas pendientes.
    await expect(page.getByTestId('kpis-evaluacion')).toBeVisible();
    await expect(page.locator('[data-testid^="evidencia-"][data-estado]')).toHaveCount(48);
    await expect(page.locator('[data-estado="pendiente"]')).toHaveCount(0);

    // Producción: su chunk diferido y el de la zona de descarte (markArea) cargan bajo la CSP; histograma en SVG.
    await page.getByTestId('tab-metricas-produccion').click();
    await expect(page.getByTestId('grafica-triage').locator('svg').first()).toBeVisible();
    await expect(page.getByTestId('grafica-triage').locator('canvas')).toHaveCount(0);

    // Benchmark con real: ninguna corrida → estado vacío, sin tarjetas.
    await page.getByTestId('tab-metricas-benchmark').click();
    await expect(page.getByTestId('estado-vacio-metricas')).toBeVisible();
    await expect(page.locator('[data-testid^="tarjeta-metrica-"]')).toHaveCount(0);

    await page.getByTestId('ev-selector-origen').selectOption('simulado');
    await expect(page.getByTestId('aviso-simulado-global')).toBeVisible();
    await expect(page.locator('[data-testid^="tarjeta-metrica-"]')).toHaveCount(7);
    for (const grafica of ['grafica-fraude', 'grafica-clasificacion']) {
      await expect(page.getByTestId(grafica).locator('svg').first()).toBeVisible();
      await expect(page.getByTestId(grafica).locator('canvas')).toHaveCount(0);
    }
    await expect(page.getByTestId('lista-latencias')).toBeVisible();
    await expect(page.getByTestId('tab-metricas-corridas')).toHaveCount(0);

    // Infracciones y ciudadanía: el Sankey se registra en su propio chunk y se dibuja en SVG bajo la CSP.
    await page.getByTestId('tab-vista-impacto').click();
    await expect(page.getByTestId('grafica-flujo').locator('svg').first()).toBeVisible();
    await expect(page.getByTestId('grafica-flujo').locator('canvas')).toHaveCount(0);
    await expect(page.getByTestId('ranking-comunas')).toBeVisible();

    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
    expect([...hosts].filter((h) => !HOSTS_PERMITIDOS.test(h))).toEqual([]);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    expect(errores).toEqual([]);
    await axeClaroYOscuro(page);
  });

  test('/backoffice: solo la interfaz del personal (sin Reportar ni aviso de instalación) y «Ir al portal ciudadano» vuelve a / (DA-54)', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErrores(page);
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionMetricas('validador'))] as const);
    const registro = await interceptarMetricas(page, 'validador');

    await page.goto('/backoffice');
    await expect(page.getByTestId('navegacion-backoffice')).toBeVisible();
    await expect(page.getByTestId('etiqueta-entorno')).toHaveText('Backoffice · validación');
    await expect(page.getByTestId('marca')).toHaveAttribute('href', '/backoffice');
    for (const ciudadano of ['nav-inicio', 'nav-reportar', 'nav-mis-reportes', 'nav-infracciones', 'aviso-instalacion', 'btn-ir-backoffice']) {
      await expect(page.getByTestId(ciudadano), ciudadano).toHaveCount(0);
    }
    await expect(page.getByTestId('pie-sin-datos')).toContainText('Entorno del personal');
    // Pie del personal: solo los documentos del portal ciudadano y la versión (en `todo`, enlaces de la app; en
    // `backoffice`, a PUBLIC_PORTAL_URL en otra pestaña; sin esa URL no hay pie). Nada ciudadano: ni franja ni canales.
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);
    if (SUPERFICIE !== 'backoffice' || PORTAL_URL) {
      const documentos = ['/terminos', '/privacidad/politica', '/derechos-de-autor', '/accesibilidad'];
      await page.locator('footer.pie').scrollIntoViewIfNeeded();
      const pie = page.getByTestId('pie-personal');
      await expect(pie).toBeVisible();
      const enlaces = await pie.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
      expect(enlaces).toEqual(SUPERFICIE === 'backoffice' ? documentos.map((ruta) => `${PORTAL_URL}${ruta}`) : documentos);
      await expect(page.getByTestId('pie-personal-version')).toHaveText(/^QTPillo · Versión \S+ · \d{4}$/);
      await expect(page.getByTestId('pie-portal')).toHaveCount(0);
      await expect(page.getByTestId('pie-tel-123')).toHaveCount(0);
    }
    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    await axeClaroYOscuro(page);
    await emularEsquema(page, 'light');

    const volver = page.getByTestId('lnk-ir-portal');
    if (SUPERFICIE === 'backoffice') {
      // Superficie backoffice: el portal vive en otro origen (PUBLIC_PORTAL_URL); sin él no hay enlace.
      if (PORTAL_URL) await expect(volver).toHaveAttribute('href', PORTAL_URL);
      else await expect(volver).toHaveCount(0);
      return;
    }
    await expect(volver).toBeVisible();
    await expect(volver).toHaveAttribute('href', '/');
    await expect(page.getByTestId('pie-ir-portal')).toHaveAttribute('href', '/');
    await volver.click();
    await page.waitForURL((url) => url.pathname === '/');
    await expect(page.getByTestId('nav-reportar')).toBeVisible();
    await expect(page.getByTestId('etiqueta-entorno')).toHaveCount(0);
    await expect(page.getByTestId('lnk-ir-portal')).toHaveCount(0);
    await expect(page.getByTestId('btn-ir-backoffice')).toBeVisible();
  });

  test('/backoffice/verificar: «Verificar» no sale del backoffice; buscar termina en /backoffice/verificar/<número> y /verificar pública sigue igual', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErrores(page);
    const numero = VERIFICACION_INTEGRA.numero_expediente;
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionMetricas('validador'))] as const);
    const registro = await interceptarMetricas(page, 'validador');
    // Registrada después, esta ruta atiende antes que la general de PostgREST.
    const consultas: unknown[] = [];
    await page.route('**/rest/v1/rpc/verificar_expediente', async (route) => {
      consultas.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(VERIFICACION_INTEGRA) });
    });

    await page.goto('/backoffice');
    await expect(page.getByTestId('navegacion-backoffice')).toBeVisible();
    // La cabecera del backoffice no duplica la navegación del personal: «Verificar» está en la navegación y en el pie.
    await expect(page.getByTestId('nav-cabecera-verificar')).toHaveCount(0);
    await expect(page.getByTestId('nav-verificar')).toHaveAttribute('href', '/backoffice/verificar');
    await expect(page.getByTestId('pie-verificar')).toHaveAttribute('href', '/backoffice/verificar');

    await page.getByTestId('nav-verificar').click();
    await page.waitForURL((url) => url.pathname === '/backoffice/verificar');
    await expect(page.getByTestId('pantalla-backoffice-verificar').getByTestId('pantalla-verificar')).toBeVisible();
    await expect(page.getByTestId('etiqueta-entorno')).toHaveText('Backoffice · validación');
    await expect(page.getByTestId('nav-reportar')).toHaveCount(0);
    await expect(page.getByTestId('nav-verificar')).toHaveAttribute('aria-current', 'page');

    await page.getByTestId('input-expediente').fill(numero.toLowerCase());
    await page.getByTestId('btn-verificar').click();
    await page.waitForURL((url) => url.pathname === `/backoffice/verificar/${numero}`);
    await expect(page.getByTestId('resultado-integridad')).toHaveAttribute('data-integra', 'true');
    await expect(page.getByTestId('etiqueta-entorno')).toHaveText('Backoffice · validación');
    await expect(page.getByTestId('marca')).toHaveAttribute('href', '/backoffice');
    await expect(page.getByTestId('navegacion-backoffice')).toBeVisible();
    await expect(page.getByTestId('nav-reportar')).toHaveCount(0);
    await expect(page.getByTestId('lnk-verificar-otro')).toHaveAttribute('href', '/backoffice/verificar');
    await expect(page.getByTestId('lnk-ir-qtpillo')).toHaveAttribute('href', '/backoffice');
    // El QR sigue siendo el enlace público: lo usa cualquier persona.
    const qr = (await page.getByTestId('qr-codigo').getAttribute('data-valor')) ?? '';
    expect(qr.endsWith(`/verificar/${numero}`)).toBe(true);
    expect(qr).not.toContain('/backoffice');
    expect(consultas).toEqual([{ p_numero_expediente: numero }]);
    // La consola se evalúa antes de axe, que dispara a propósito la CSP (connect-src); después se vacía.
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    await axeClaroYOscuro(page);
    await emularEsquema(page, 'light');
    errores.length = 0;

    // Al imprimir solo sale el documento: ni la cabecera, ni el pie, ni la navegación del personal.
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('header.cabecera')).toBeHidden();
    await expect(page.locator('footer.pie')).toBeHidden();
    await expect(page.getByTestId('navegacion-backoffice')).toBeHidden();
    await expect(page.getByTestId('resultado-integridad')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
    await expect(page.locator('header.cabecera')).toBeVisible();

    await page.getByTestId('lnk-verificar-otro').click();
    await page.waitForURL((url) => url.pathname === '/backoffice/verificar');
    await expect(page.getByTestId('pantalla-verificar')).toBeVisible();

    // La verificación pública no cambia: /verificar busca en /verificar/<número> y el documento va sin el marco de la app.
    await page.goto('/verificar');
    await expect(page.getByTestId('pantalla-verificar')).toBeVisible();
    await expect(page.getByTestId('pantalla-backoffice-verificar')).toHaveCount(0);
    if (SUPERFICIE === 'todo') await expect(page.getByTestId('nav-reportar')).toBeVisible();
    await page.getByTestId('input-expediente').fill(numero);
    await page.getByTestId('btn-verificar').click();
    await page.waitForURL((url) => url.pathname === `/verificar/${numero}`);
    await expect(page.getByTestId('resultado-integridad')).toHaveAttribute('data-integra', 'true');
    await expect(page.getByTestId('marca')).toHaveCount(0);
    await expect(page.getByTestId('lnk-verificar-otro')).toHaveAttribute('href', '/verificar');
    await expect(page.getByTestId('lnk-ir-qtpillo')).toHaveAttribute('href', '/');

    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
  });

  test('/backoffice/mapa?vista=celdas (enlace guardado): abre el mapa territorial con el GeoJSON como objeto, SVG y lectura estratégica bajo la CSP, sin textos de privacidad, teselas ni hosts externos (E3.1, E3.2, DA-15, DA-97)', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErrores(page);
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionMapa())] as const);
    const registro = await interceptarTerritorial(page);

    await page.goto('/backoffice/mapa?vista=celdas');
    const mapa = page.getByTestId('mapa-territorial');
    await expect(mapa.locator('svg').first()).toBeVisible();
    await expect(mapa.getByRole('img', { name: /^Mapa de / })).toHaveAttribute('aria-label', /: 8 territorios\./);
    await expect.poll(() => new URL(page.url()).searchParams.has('vista'), { message: 'el parámetro retirado desaparece' }).toBe(false);
    await expect(page.getByTestId('pantalla-mapa')).toHaveCount(0);
    await expect(mapa.locator('img')).toHaveCount(0);
    await expect(mapa.locator('canvas')).toHaveCount(0);
    // Los nombres de los territorios van en el SVG como texto (rótulos), no como imagen.
    expect(await mapa.locator('svg text').count()).toBeGreaterThan(0);
    await expect(page.getByTestId('cifra-infracciones')).toHaveText('C.02');
    expect(await page.getByTestId('pantalla-mapa-vistas').innerText()).not.toMatch(/privacidad|k = |n < /i);
    expect(registro.geojson).toEqual([{ p_ciudad_id: '05001', p_nivel: 2 }]);
    expect(registro.mapa).toHaveLength(1);
    expect(registro.resumen).toEqual(registro.mapa);
    expect(registro.detalle).toEqual([]);

    expect(registro.noPrevistas).toEqual([]);
    expect(registro.escrituras).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
    expect([...registro.hostsExternos].filter((h) => !HOSTS_PERMITIDOS.test(h))).toEqual([]);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    expect(errores).toEqual([]);
    await axeClaroYOscuro(page);
  });

  test('/backoffice/mapa (Territorios): geometrías de la base registradas como objeto, mapa SVG y CSV bajo la CSP, sin teselas ni hosts externos (DA-15, MT-67, MT-90)', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErrores(page);
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionMapa())] as const);
    const registro = await interceptarTerritorial(page);

    await page.goto('/backoffice/mapa');
    await expect(page.getByTestId('pantalla-mapa-vistas')).toBeVisible();
    await expect(page.getByRole('tablist')).toHaveCount(0);
    const mapa = page.getByTestId('mapa-territorial');
    await expect(mapa.locator('svg').first()).toBeVisible();
    await expect(mapa.getByRole('img', { name: /^Mapa de / })).toHaveAttribute('aria-label', /: 8 territorios\./);
    await expect(mapa.locator('img')).toHaveCount(0);
    await expect(mapa.locator('canvas')).toHaveCount(0);
    await expect(page.getByTestId('kpi-total')).toContainText('163');
    await expect(page.getByTestId('atribucion-mapa')).toBeVisible();
    expect(registro.geojson).toEqual([{ p_ciudad_id: '05001', p_nivel: 2 }]);
    expect(registro.mapa).toHaveLength(1);
    expect(registro.mapa[0]).toMatchObject({ p_ciudad_id: '05001', p_nivel: 2, p_origenes: ['real'] });

    // El CSV se genera en el navegador (Blob) y se descarga bajo la CSP de producción.
    const [descarga] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-descargar-csv').click()]);
    expect(descarga.suggestedFilename()).toMatch(/^mapa-territorial_05001_n2_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
    expect(readFileSync(await descarga.path(), 'utf8')).toContain('# Licencia del conjunto derivado: CC BY-SA 4.0');

    expect(registro.detalle).toEqual([]);
    expect(registro.noPrevistas).toEqual([]);
    expect(registro.escrituras).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
    expect([...registro.hostsExternos].filter((h) => !HOSTS_PERMITIDOS.test(h))).toEqual([]);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    expect(errores).toEqual([]);
    await axeClaroYOscuro(page);
  });
});

test.describe('expediente: la mesa de decisión cabe en el primer pliegue (RA-03, RA-04, DA-88)', () => {
  test.skip(() => !configurado, 'Falta PUBLIC_SUPABASE_URL (la clave del almacenamiento de la sesión sale de ahí)');
  test.skip(() => !CON_BACKOFFICE, 'La superficie portal no tiene rutas del backoffice (salen a su origen)');

  test('Simplificada: en 1440×900 la imagen arranca a ≤ 220 px, las tarjetas y la barra caben en 900 px y el alto no pasa de 1260 px; sin escrituras', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Medición de escritorio');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const errores = capturarErrores(page);
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionExpediente())] as const);
    const registro = await interceptarExpediente(page, { vista: null });

    await page.goto(`/backoffice/${REPORTE_EXPEDIENTE}`);
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'simplificada');
    await expect(page.getByTestId('imagen-redactada')).toHaveAttribute('src', /^blob:/);
    await page.evaluate(() => window.scrollTo(0, 0));
    const caja = async (selector: string) => {
      const b = await page.locator(selector).first().boundingBox();
      expect(b, selector).not.toBeNull();
      return b!;
    };
    expect((await caja('[data-testid="evidence-viewer"]')).y, 'borde superior del visor').toBeLessThanOrEqual(220);
    for (const tipo of ['infraccion', 'vehiculo', 'evaluacion']) {
      const b = await caja(`[data-testid="afirmacion"][data-tipo="${tipo}"]`);
      expect(b.y + b.height, `borde inferior de la tarjeta ${tipo}`).toBeLessThanOrEqual(900);
    }
    const barra = await caja('[data-testid="barra-decision"]');
    expect(barra.y + barra.height, 'borde inferior de la barra de decisión').toBeLessThanOrEqual(900);
    console.log('DEBUG-PLIEGUE', JSON.stringify(await page.evaluate(() => {
      const r = (s: string) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top + scrollY), Math.round(b.height)]; };
      return { h: document.documentElement.scrollHeight, cab: r('[data-testid="expediente-cabecera"]'), mesa: r('[data-testid="mesa-decision"]'),
        visor: r('[data-testid="evidence-viewer"]'), panel: r('[data-testid="panel-afirmaciones"]'), grupos: r('[data-testid="grupos-expediente"]'),
        barra: r('[data-testid="barra-decision"]'), alertas: r('[data-testid="alertas-chips"]'), pie: r('footer'), main: r('main') };
    })));
    expect(await page.evaluate(() => document.documentElement.scrollHeight), 'alto de la página').toBeLessThanOrEqual(1260);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    expect(registro.escrituras).toEqual([]);
    expect(registro.storageNoPermitido).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    await axeClaroYOscuro(page);
  });

  test('Simplificada en 390×844: barra de ≤ 80 px con «Decidir», hoja con las cuatro acciones del mismo tamaño y foco atrapado; alto ≤ 2532 px', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'Medición móvil');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const errores = capturarErrores(page);
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionExpediente())] as const);
    const registro = await interceptarExpediente(page, { vista: null });

    await page.goto(`/backoffice/${REPORTE_EXPEDIENTE}`);
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'simplificada');
    await expect(page.getByTestId('imagen-redactada')).toHaveAttribute('src', /^blob:/);
    const barra = await page.getByTestId('barra-decision').boundingBox();
    expect(barra!.height, 'alto de la barra de decisión').toBeLessThanOrEqual(80);
    await expect(page.getByTestId('btn-decidir-movil')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight), 'alto de la página').toBeLessThanOrEqual(2532);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    await page.getByTestId('btn-decidir-movil').click();
    const hoja = page.getByTestId('hoja-decision');
    await expect(hoja).toBeVisible();
    const tamanos = [];
    for (const accion of ['btn-hoja-aprobar', 'btn-hoja-rechazar', 'btn-hoja-devolver', 'btn-hoja-duplicado']) {
      const b = await hoja.getByTestId(accion).boundingBox();
      expect(b, accion).not.toBeNull();
      tamanos.push(`${Math.round(b!.width)}×${Math.round(b!.height)}`);
    }
    expect(new Set(tamanos).size, `tamaños de las acciones: ${tamanos.join(', ')}`).toBe(1);
    // Foco atrapado: tabular desde la última acción no sale de la hoja.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="hoja-decision"]'))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(hoja).toHaveCount(0);

    expect(registro.escrituras).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
  });
});

test.describe('catálogo sin red desde el dataGroup catalogos-publicos (E9.3, DA-32)', () => {
  test.use({ serviceWorkers: 'allow' });
  test.skip(() => !configurado, 'Falta apps/web/.env: el catálogo se lee del proyecto Supabase');
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene /infracciones');
  test.skip(({ isMobile }) => !isMobile, 'La PWA ciudadana se prueba en el proyecto móvil');

  test('tras una visita con red, /infracciones vuelve a mostrar los 5 códigos sin conexión y las lecturas salen del service worker', async ({ page, context }) => {
    test.setTimeout(150_000);
    const errores = capturarErrores(page);

    // Primera visita con red: catálogo real (clave anon, sin sesión) y registro del service worker.
    await page.goto('/infracciones', { waitUntil: 'load' });
    await expect(page.getByTestId('tarjeta-infraccion')).toHaveCount(5, { timeout: 30_000 });
    await expect
      .poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active)), { timeout: 60_000, message: 'service worker activo' })
      .toBe(true);

    // Segunda visita, ya controlada por el worker: las lecturas del catálogo pasan por el dataGroup y quedan en su caché.
    await page.reload({ waitUntil: 'load' });
    await expect(page.getByTestId('tarjeta-infraccion')).toHaveCount(5, { timeout: 30_000 });
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            const claves = await caches.keys();
            const datos = claves.find((k) => k.includes('catalogos-publicos'));
            const app = claves.find((k) => k.includes(':assets:app:cache'));
            if (!datos || !app) return `sin cachés (datos: ${String(datos)}, app: ${String(app)})`;
            const enDatos = (await (await caches.open(datos)).keys()).filter((r) => /\/rest\/v1\/infracciones/.test(r.url)).length;
            const enApp = (await (await caches.open(app)).keys()).some((r) => /\/index\.html$/.test(r.url));
            return enDatos > 0 && enApp ? 'listo' : `infracciones en caché: ${enDatos}; index.html en la app: ${String(enApp)}`;
          }),
        { timeout: 60_000, message: 'caché del dataGroup con infracciones e index.html en la caché de la app' },
      )
      .toBe('listo');

    // Sin conexión: la navegación y el catálogo salen del service worker; ninguna respuesta del catálogo viene de la red.
    const respuestasCatalogo: { url: string; sw: boolean; status: number }[] = [];
    page.on('response', (r) => {
      if (/\/rest\/v1\//.test(r.url())) respuestasCatalogo.push({ url: new URL(r.url()).pathname, sw: r.fromServiceWorker(), status: r.status() });
    });
    await context.setOffline(true);
    try {
      await page.reload({ waitUntil: 'load' });
      await expect(page.getByTestId('pantalla-infracciones')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('tarjeta-infraccion')).toHaveCount(5, { timeout: 30_000 });
      await expect(page.getByTestId('catalogo-anio')).toContainText('Valores de');
      const infracciones = respuestasCatalogo.filter((r) => /\/rest\/v1\/infracciones/.test(r.url));
      expect(infracciones.length, 'lecturas de infracciones sin conexión').toBeGreaterThan(0);
      for (const r of infracciones) expect(r, `${r.url} servida por el service worker`).toMatchObject({ sw: true, status: 200 });
    } finally {
      await context.setOffline(false);
    }
    // Sin red los recursos externos (fuentes) fallan con avisos de red, no con violaciones CSP.
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
  });
});

test.describe('PWA instalable: manifest, íconos, capturas y service worker servidos (S1, S8)', () => {
  const manifestFuente = JSON.parse(readFileSync(resolve(process.cwd(), 'src/manifest.webmanifest'), 'utf8')) as {
    icons: { src: string }[];
    screenshots: { src: string }[];
    shortcuts: { url: string; icons: { src: string }[] }[];
  };

  test('/manifest.webmanifest 200 application/manifest+json con los campos de S1; link[rel=manifest]; imágenes 200 image/png; ngsw.json 200', async ({ page, request }) => {
    await page.goto('/', { waitUntil: 'load' });
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href, 'link[rel=manifest] en el index').toBeTruthy();
    const urlManifest = new URL(href ?? '', page.url()).pathname;
    expect(urlManifest).toBe('/manifest.webmanifest');

    const respuesta = await request.get(urlManifest);
    expect(respuesta.status()).toBe(200);
    expect(respuesta.headers()['content-type']).toMatch(/^application\/manifest\+json/);
    const servido = (await respuesta.json()) as Record<string, unknown>;
    expect(servido, 'el manifest servido es el de src/ que valida verificar-manifest.mjs').toEqual(manifestFuente);
    expect(servido).toMatchObject({
      id: '/',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      display_override: ['standalone', 'minimal-ui'],
      lang: 'es-CO',
      theme_color: '#211C33',
    });
    expect(servido).not.toHaveProperty('share_target');
    expect(manifestFuente.shortcuts.map((a) => a.url)).toEqual(['/reportar', '/mis-reportes', '/verificar']);

    const imagenes = [...manifestFuente.icons, ...manifestFuente.screenshots, ...manifestFuente.shortcuts.flatMap((a) => a.icons)].map((i) => i.src);
    for (const src of imagenes) {
      const r = await request.get(src);
      expect.soft(r.status(), src).toBe(200);
      expect.soft(r.headers()['content-type'], src).toMatch(/^image\/png/);
    }

    const ngsw = await request.get('/ngsw.json');
    expect(ngsw.status()).toBe(200);
    expect(((await ngsw.json()) as { configVersion?: number }).configVersion).toBe(1);
    expect(test.info().errors.length, 'recursos de la PWA fallidos (detalle arriba)').toBe(0);
  });

  test.describe('service worker', () => {
    test.use({ serviceWorkers: 'allow' });
    test.skip(({ isMobile }) => !isMobile, 'La PWA ciudadana se prueba en el proyecto móvil');

    test('tras una visita a / el service worker de Angular queda activo y controla la recarga', async ({ page }) => {
      test.setTimeout(90_000);
      const errores = capturarErrores(page);
      await page.goto('/', { waitUntil: 'load' });
      await expect
        .poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.scriptURL ?? null), { timeout: 60_000, message: 'service worker activo' })
        .toMatch(/\/ngsw-worker\.js$/);
      await page.reload({ waitUntil: 'load' });
      expect(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null)).toMatch(/\/ngsw-worker\.js$/);
      expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
    });
  });
});

test.describe('superficie backoffice (DA-54, S4, S5)', () => {
  test.skip(() => SUPERFICIE !== 'backoffice', 'Solo en el build PUBLIC_SUPERFICIE=backoffice');

  test('/ termina en /entrar con la cabecera del personal y Permissions-Policy niega cámara y ubicación', async ({ page }) => {
    const errores = capturarErrores(page);
    const respuesta = await page.goto('/', { waitUntil: 'load' });
    expect(respuesta?.headers()['permissions-policy']).toBe('camera=(), geolocation=(), microphone=(), payment=(), usb=()');
    expect(respuesta?.headers()['referrer-policy']).toBe('no-referrer');
    await expect(page).toHaveURL(/\/entrar$/);
    await expect(page.getByTestId('pantalla-entrar')).toBeVisible();
    await expect(page.getByTestId('etiqueta-entorno')).toHaveText('Backoffice · validación');
    await expect(page.getByTestId('nav-reportar')).toHaveCount(0);
    if (PORTAL_URL) await expect(page.getByTestId('pie-ir-portal')).toHaveAttribute('href', PORTAL_URL);
    expect(errores.filter((t) => CSP.test(t)), 'violaciones CSP en consola').toEqual([]);
  });

  test('las rutas ciudadanas no existen: /reportar, /mis-reportes, /mi-cuenta, /ingresar, /crear-cuenta e /infracciones terminan en /entrar', async ({ page }) => {
    for (const ruta of ['/reportar', '/mis-reportes', '/mi-cuenta', '/ingresar', '/crear-cuenta', '/infracciones']) {
      await page.goto(ruta, { waitUntil: 'load' });
      await expect(page, ruta).toHaveURL(/\/entrar$/);
      await expect(page.getByTestId('pantalla-entrar')).toBeVisible();
    }
    await expect(page.getByTestId('pantalla-reportar')).toHaveCount(0);
  });

  test('/verificar sirve la verificación pública (el QR es compartible)', async ({ page }) => {
    const respuesta = await page.goto('/verificar', { waitUntil: 'load' });
    expect(respuesta?.status()).toBe(200);
    await expect(page.getByTestId('pantalla-verificar')).toBeVisible();
  });
});

test.describe('superficie portal (DA-54, S1, S5)', () => {
  test.skip(() => SUPERFICIE !== 'portal' || !BACKOFFICE_URL, 'Solo en el build PUBLIC_SUPERFICIE=portal con PUBLIC_BACKOFFICE_URL');

  /** Intercepta el origen del backoffice (sin red) y devuelve las URL a las que llegó la navegación. */
  async function interceptarBackoffice(page: Page): Promise<string[]> {
    const llegadas: string[] = [];
    await page.route(`${BACKOFFICE_URL}/**`, (route) => {
      llegadas.push(route.request().url());
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Backoffice</title><h1>Backoffice</h1>' });
    });
    return llegadas;
  }

  test('Permissions-Policy del portal permite cámara y ubicación solo al propio origen', async ({ page }) => {
    const respuesta = await page.goto('/', { waitUntil: 'load' });
    expect(respuesta?.headers()['permissions-policy']).toBe('camera=(self), geolocation=(self), microphone=(), payment=(), usb=()');
  });

  test.describe('salidas al backoffice', () => {
    test.skip(({ isMobile }) => isMobile, 'Una vez basta: la salida no depende del dispositivo');

    for (const [ruta, volver] of [
      ['/backoffice/metricas', '/backoffice/metricas'],
      ['/backoffice', '/backoffice'],
      ['/entrar?volver=%2Fbackoffice%2Fmapa', '/backoffice/mapa'],
    ] as const) {
      test(`${ruta} sale al origen del backoffice en /entrar?volver=${volver} sin #access_token (sin sesión)`, async ({ page }) => {
        const llegadas = await interceptarBackoffice(page);
        await page.goto(ruta);
        await page.waitForURL(`${BACKOFFICE_URL}/**`);
        const destino = new URL(page.url());
        expect(destino.origin + destino.pathname).toBe(`${BACKOFFICE_URL}/entrar`);
        expect(destino.searchParams.get('volver')).toBe(volver);
        expect(destino.hash).toBe('');
        expect(llegadas.length).toBeGreaterThan(0);
        expect(llegadas.every((u) => !u.includes('access_token'))).toBe(true);
      });
    }
  });
});
