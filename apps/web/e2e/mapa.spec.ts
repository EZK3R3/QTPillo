import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';

import { CIUDAD_SINTETICA, MAPA_CALOR_SINTETICO, MAPA_CALOR_VACIO, claveSesion, interceptarMapa, sesionSintetica } from './fixtures/mapa-calor';
import { emularEsquema } from './fixtures/esquema';

/**
 * E3 — mapa de calor y series (`/backoffice/mapa?vista=celdas`, pestaña «Celdas»; DA-13 a DA-15) SIN datos reales y
 * SIN iniciar sesión (la pestaña por defecto, «Territorios», la cubre `mapa-territorial.spec.ts`):
 * la sesión del validador se inyecta en localStorage con un JWT sintético y PostgREST se responde con los
 * fixtures de `fixtures/mapa-calor.ts`. Comprueba filtros por defecto y bloqueo de filtros inválidos (sin
 * llamada a la base), argumentos exactos de las RPC, `k-minimo` de `meta`, aviso de supresión con ese k,
 * mapa y tablas, serie por día/semana, estado vacío honesto, que la página solo habla con `self`,
 * `*.supabase.co` (sin teselas ni fuentes de terceros), y axe en claro y oscuro. La variante real contra Medellín
 * corre solo con credenciales del validador e2e y no escribe nada.
 */

const expect = expectBase.configure({ timeout: 20_000 });
// Con un build de producción el service worker de Angular responde toda petición desde su propio contexto y
// `page.route` deja de verla: bloquearlo mantiene todo interceptado (con `ng serve` no hay service worker).
test.use({ serviceWorkers: 'block' });
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
/** Único host externo permitido: el proyecto Supabase (sin teselas; las fuentes salen del propio origen). */
const HOSTS_PERMITIDOS = /(^|\.)supabase\.co$/;
/** La vista hexagonal es la pestaña «Celdas»: sin `?vista=celdas`, `/backoffice/mapa` abre «Territorios». */
const RUTA_CELDAS = '/backoffice/mapa?vista=celdas';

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

// Como scripts/generar-environment.mjs: primero apps/web/.env y, si falta, el entorno del proceso.
const web = leerEnv(resolve(process.cwd(), '.env'));
const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] || process.env['PUBLIC_SUPABASE_URL'] || '';
const configurado = Boolean(URL_SUPABASE && (web['PUBLIC_SUPABASE_ANON_KEY'] || process.env['PUBLIC_SUPABASE_ANON_KEY']));
const CREDENCIALES = leerEnv(resolve(process.cwd(), '..', '..', '.env.web-e2e.local'));
const tieneValidador = Boolean(CREDENCIALES['E2E_VALIDADOR_EMAIL'] && CREDENCIALES['E2E_VALIDADOR_PASSWORD']);

function capturarErroresConsola(page: Page): string[] {
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errores.push(m.text());
  });
  page.on('pageerror', (e) => errores.push(e.message));
  return errores;
}

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

async function inyectarSesion(page: Page): Promise<void> {
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [claveSesion(URL_SUPABASE), JSON.stringify(sesionSintetica())] as const);
}

test.describe('mapa de calor y series con datos interceptados (E3)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env (la clave del almacenamiento de la sesión sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('filtros por defecto, bloqueo de filtros inválidos sin llamar, k_minimo, supresión, mapa, serie y sin hosts externos', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarMapa(page);

    await page.goto(RUTA_CELDAS);
    await expect(page.getByTestId('pantalla-mapa-vistas')).toHaveAttribute('data-vista', 'celdas');
    await expect(page.getByTestId('tab-mapa-celdas')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('pantalla-mapa')).toBeVisible();
    await expect(page.getByTestId('rol-actual')).toHaveText('Validador');
    await expect(page.getByTestId('nav-mapa')).toHaveAttribute('aria-current', 'page');

    // Filtros por defecto: la única ciudad con límite, 500 m, últimos 30 días; nada consultado todavía.
    const ciudad = page.getByTestId('filtro-ciudad');
    await expect(ciudad).toHaveValue(CIUDAD_SINTETICA.codigo_dane);
    await expect(page.getByTestId('filtro-celda')).toHaveValue('500');
    await expect(page.getByTestId('filtro-desde')).not.toHaveValue('');
    await expect(page.getByTestId('filtro-hasta')).not.toHaveValue('');
    await expect(page.getByTestId('estado-vacio-mapa')).toBeVisible();
    await expect(page.getByTestId('k-minimo')).toHaveCount(0);
    expect(registro.mapa).toEqual([]);
    expect(registro.serie).toEqual([]);

    // Filtro inválido (hasta < desde): aviso, botón bloqueado y ninguna llamada aunque se envíe el formulario.
    await page.getByTestId('filtro-desde').fill('2026-09-15');
    await page.getByTestId('filtro-hasta').fill('2026-09-01');
    await expect(page.getByTestId('error-filtros')).toContainText('La fecha inicial debe ser igual o anterior a la final.');
    await expect(page.getByTestId('btn-aplicar-filtros')).toBeDisabled();
    await page.getByTestId('filtro-hasta').press('Enter');
    expect(registro.mapa).toEqual([]);

    // Fecha obligatoria vacía: el botón queda bloqueado y explica «Faltan campos obligatorios» en hover y en focus.
    await page.getByTestId('filtro-desde').fill('');
    await expect(page.getByTestId('btn-aplicar-filtros')).toBeDisabled();
    const envoltorio = page.getByTestId('btn-aplicar-filtros-envoltorio');
    const mensaje = page.getByTestId('btn-aplicar-filtros-motivo');
    await expect(mensaje).toBeHidden();
    await envoltorio.hover();
    await expect(mensaje).toBeVisible();
    await expect(mensaje).toHaveText('Faltan campos obligatorios');
    await page.mouse.move(4, 4);
    await expect(mensaje).toBeHidden();
    await envoltorio.focus();
    await expect(mensaje).toBeVisible();
    await page.getByTestId('filtro-desde').fill('2026-09-15');
    await expect(mensaje).toHaveCount(0);

    // Rango de más de 366 días también se bloquea (366 exactos se aceptan, como en la base: 2026-09-15 → 2027-09-17 son 367).
    await page.getByTestId('filtro-hasta').fill('2027-09-17');
    await expect(page.getByTestId('error-filtros')).toContainText('no puede superar 366 días');
    await expect(page.getByTestId('btn-aplicar-filtros')).toBeDisabled();

    // Filtros válidos: estados y códigos elegidos viajan; los vacíos no.
    await page.getByTestId('filtro-desde').fill('2026-08-17');
    await page.getByTestId('filtro-hasta').fill('2026-09-15');
    await page.getByTestId('filtro-celda').selectOption('1000');
    await page.getByTestId('filtro-estado-aprobado').check();
    await page.getByTestId('filtro-codigo-C.02').check();
    await expect(page.getByTestId('error-filtros')).toHaveCount(0);
    await page.getByTestId('btn-aplicar-filtros').click();

    await expect(page.getByTestId('k-minimo')).toHaveText(`Celdas con al menos ${MAPA_CALOR_SINTETICO.meta.k_minimo} reportes`);
    expect(registro.mapa).toEqual([
      { p_ciudad_id: CIUDAD_SINTETICA.codigo_dane, p_desde: '2026-08-17', p_hasta: '2026-09-15', p_tamano_celda_m: 1000, p_estados: ['aprobado'], p_codigos: ['C.02'] },
    ]);
    expect(registro.serie).toEqual([
      { p_desde: '2026-08-17', p_hasta: '2026-09-15', p_granularidad: 'dia', p_ciudad_id: CIUDAD_SINTETICA.codigo_dane, p_estados: ['aprobado'], p_codigos: ['C.02'] },
    ]);

    // Supresión con el k de la meta, mapa dibujado (SVG, sin imágenes de teselas) y tabla de celdas.
    await expect(page.getByTestId('aviso-suprimidas')).toContainText(
      `${MAPA_CALOR_SINTETICO.meta.celdas_suprimidas} celdas suprimidas por tener menos de ${MAPA_CALOR_SINTETICO.meta.k_minimo} reportes`,
    );
    const mapa = page.getByTestId('mapa-calor');
    await expect(mapa).toBeVisible();
    await expect(mapa.locator('svg').first()).toBeVisible();
    await expect(mapa.locator('img')).toHaveCount(0);
    // Etiqueta accesible propia (`resumen()` de qx-grafica), no la descripción automática en inglés de ECharts.
    // Blanda: si falla, el resto del recorrido (tabla, serie, higiene) sigue verificándose y el test queda en rojo.
    await expect.soft(mapa.locator('[role="img"]'), 'aria-label del mapa en español con el conteo de celdas').toHaveAttribute('aria-label', /Mapa de calor con 4 celdas/);
    await expect.soft(mapa.locator('[role="img"]'), 'aria-label sin la descripción automática de ECharts ni series internas').not.toHaveAttribute('aria-label', /This is a chart|__limite__/);
    // Ningún elemento del mapa (incluidos los que ECharts añade al SVG) repite la descripción automática en inglés.
    await expect.soft(mapa.locator('[aria-label*="This is a chart"], [aria-label*="__limite__"]'), 'etiquetas en inglés de ECharts').toHaveCount(0);
    await page.getByTestId('tabla-celdas-alternar').click();
    await expect(page.getByTestId('tabla-celdas').locator('tbody tr')).toHaveCount(MAPA_CALOR_SINTETICO.features.length);
    await expect(page.getByTestId('tabla-celdas').locator('tbody tr').first()).toContainText('12');
    await expect(page.getByTestId('estado-vacio-mapa')).toHaveCount(0);

    // Serie: gráfica con tabla; cambiar a semana vuelve a pedir solo la serie; agrupar por código no toca la red.
    await expect(page.getByTestId('grafica-serie')).toBeVisible();
    await page.getByTestId('tabla-serie-alternar').click();
    await expect(page.getByTestId('tabla-serie').locator('tbody tr')).toHaveCount(3);
    await page.getByTestId('selector-granularidad').selectOption('semana');
    await expect.poll(() => registro.serie.length).toBe(2);
    expect(registro.serie[1]).toMatchObject({ p_granularidad: 'semana' });
    expect(registro.mapa).toHaveLength(1);
    await page.getByTestId('select-agrupar').selectOption('codigo');
    // Al volver a consultar (semana) la gráfica se crea de nuevo y su tabla nace plegada: se despliega otra vez.
    const alternarSerie = page.getByTestId('tabla-serie-alternar');
    if ((await alternarSerie.getAttribute('aria-expanded')) !== 'true') await alternarSerie.click();
    await expect(page.getByTestId('tabla-serie').locator('thead th')).toContainText(['Periodo', 'C.02']);
    expect(registro.serie).toHaveLength(2);

    // Higiene: sin escrituras, sin Auth por red, sin recursos sin fixture, sin hosts fuera de la CSP, sin errores.
    expect(registro.escrituras).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
    expect(registro.noPrevistas, 'peticiones a Supabase que ninguna ruta atiende').toEqual([]);
    expect([...registro.hostsExternos].filter((h) => !HOSTS_PERMITIDOS.test(h))).toEqual([]);
    expect(errores).toEqual([]);

    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('sin celdas publicables muestra el estado vacío honesto con el k_minimo y las celdas suprimidas', async ({ page }) => {
    await inyectarSesion(page);
    const registro = await interceptarMapa(page, { mapa: MAPA_CALOR_VACIO, serie: [] });
    await page.goto(RUTA_CELDAS);
    await expect(page.getByTestId('filtro-ciudad')).toHaveValue(CIUDAD_SINTETICA.codigo_dane);
    await page.getByTestId('btn-aplicar-filtros').click();

    await expect(page.getByTestId('k-minimo')).toBeVisible();
    await expect(page.getByTestId('aviso-suprimidas')).toContainText(`${MAPA_CALOR_VACIO.meta.celdas_suprimidas} celdas suprimidas`);
    await expect(page.getByTestId('estado-vacio-mapa')).toContainText('Sin celdas publicables');
    await expect(page.getByTestId('mapa-calor')).toHaveCount(0);
    await expect(page.getByTestId('estado-vacio-serie')).toBeVisible();
    expect(registro.mapa).toHaveLength(1);
    expect(registro.mapa[0]).not.toHaveProperty('p_estados');
    expect(registro.mapa[0]).not.toHaveProperty('p_codigos');
    expect(registro.noPrevistas).toEqual([]);
  });

  test('una respuesta con forma inesperada no dibuja nada y muestra MAP-FORMA', async ({ page }) => {
    await inyectarSesion(page);
    const registro = await interceptarMapa(page, { mapa: { ...MAPA_CALOR_SINTETICO, puntos: [[-75.58, 6.22]] } });
    await page.goto(RUTA_CELDAS);
    await expect(page.getByTestId('filtro-ciudad')).toHaveValue(CIUDAD_SINTETICA.codigo_dane);
    await page.getByTestId('btn-aplicar-filtros').click();

    await expect(page.getByTestId('error-mapa')).toContainText('MAP-FORMA');
    await expect(page.getByTestId('mapa-calor')).toHaveCount(0);
    await expect(page.getByTestId('k-minimo')).toHaveCount(0);
    await expect(page.getByTestId('grafica-serie')).toBeVisible();
    expect(registro.noPrevistas).toEqual([]);
  });
});

test.describe('mapa de calor contra qtpillo-development (solo con credenciales e2e)', () => {
  test.skip(() => !configurado || !tieneValidador, 'Faltan apps/web/.env o las credenciales del validador e2e');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('el validador consulta Medellín con los filtros por defecto: k_minimo de la base y celdas o estado vacío honesto', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErroresConsola(page);
    const hosts = new Set<string>();
    page.on('request', (r) => {
      const host = new URL(r.url()).hostname;
      if (!/^(localhost|127\.0\.0\.1)$/.test(host)) hosts.add(host);
    });

    await page.goto(`/entrar?volver=${encodeURIComponent(RUTA_CELDAS)}`);
    await page.getByTestId('input-correo').fill(CREDENCIALES['E2E_VALIDADOR_EMAIL'] ?? '');
    await page.getByTestId('input-contrasena-entrar').fill(CREDENCIALES['E2E_VALIDADOR_PASSWORD'] ?? '');
    await page.getByTestId('btn-entrar').click();

    await expect(page.getByTestId('pantalla-mapa')).toBeVisible();
    const ciudad = page.getByTestId('filtro-ciudad');
    await expect(ciudad).toHaveValue('05001');
    await expect(ciudad.locator('option', { hasText: 'Medellín' })).toHaveCount(1);
    await page.getByTestId('btn-aplicar-filtros').click();

    const kMinimo = page.getByTestId('k-minimo');
    await expect(kMinimo.or(page.getByTestId('error-mapa'))).toBeVisible({ timeout: 30_000 });
    if ((await kMinimo.count()) > 0) {
      await expect(kMinimo).toHaveText(/Celdas con al menos ([5-9]|\d{2,}) reportes/);
      await expect(page.getByTestId('mapa-calor').or(page.getByTestId('estado-vacio-mapa'))).toBeVisible();
      await expect(page.getByTestId('grafica-serie').or(page.getByTestId('estado-vacio-serie'))).toBeVisible();
      test.info().annotations.push({ type: 'mapa', description: (await page.getByTestId('mapa-calor').count()) > 0 ? 'con-celdas' : 'vacio' });
    } else {
      test.info().annotations.push({ type: 'mapa', description: `error: ${await page.getByTestId('error-mapa').innerText()}` });
    }

    expect([...hosts].filter((h) => !HOSTS_PERMITIDOS.test(h))).toEqual([]);
    expect(errores).toEqual([]);
    expect(await violacionesSerias(page)).toEqual([]);
  });
});
