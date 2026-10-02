import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Backoffice contra qtpillo-development con los usuarios e2e (.env.web-e2e.local, sin imprimir).
 * Solo lecturas: ninguna decisión ni escritura de administración se ejecuta contra el remoto.
 * El remoto puede no tener expedientes en revisión: la bandeja vacía es un resultado válido y la
 * lógica de decisión se cubre en las pruebas de componente (decision.component.spec.ts).
 */
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
type Rol = 'ADMIN' | 'VALIDADOR';

function leerCredenciales(): Record<string, string> {
  const ruta = resolve(process.cwd(), '..', '..', '.env.web-e2e.local');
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

const CREDENCIALES = leerCredenciales();
const tieneCredencial = (rol: Rol) => !!(CREDENCIALES[`E2E_${rol}_EMAIL`] && CREDENCIALES[`E2E_${rol}_PASSWORD`]);

async function entrar(page: Page, rol: Rol, volver = '/backoffice'): Promise<void> {
  await page.goto(`/entrar?volver=${encodeURIComponent(volver)}`);
  await page.getByTestId('input-correo').fill(CREDENCIALES[`E2E_${rol}_EMAIL`] ?? '');
  await page.getByTestId('input-contrasena-entrar').fill(CREDENCIALES[`E2E_${rol}_PASSWORD`] ?? '');
  await page.getByTestId('btn-entrar').click();
}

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

async function esperarBandeja(page: Page): Promise<'vacia' | 'con-datos'> {
  await expect(page.getByTestId('bandeja')).toBeVisible();
  const vacia = page.getByTestId('bandeja-vacia');
  const fila = page.getByTestId('fila-bandeja-0');
  await expect(vacia.or(fila)).toBeVisible({ timeout: 20_000 });
  return (await fila.count()) > 0 ? 'con-datos' : 'vacia';
}

test.describe('backoffice (E8a, E8b, E9)', () => {
  test.beforeEach(({ browserName: _navegador }, info) => {
    test.skip(info.project.name !== 'escritorio', 'El backoffice se prueba en escritorio');
  });

  test('el validador entra, ve la bandeja por estado sin errores de consola y no ve administración', async ({ page }) => {
    test.skip(!tieneCredencial('VALIDADOR'), 'Faltan credenciales del validador e2e');
    const errores = capturarErroresConsola(page);
    await entrar(page, 'VALIDADOR');
    await expect(page).toHaveURL(/\/backoffice$/);
    const estado = await esperarBandeja(page);
    test.info().annotations.push({ type: 'bandeja', description: estado });

    await expect(page.getByTestId('filtro-en_revision')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('rol-actual')).toHaveText('Validador');
    await expect(page.getByTestId('nav-admin')).toHaveCount(0);

    expect(errores).toEqual([]);
    expect(await violacionesSerias(page)).toEqual([]);

    await page.keyboard.press('?');
    await expect(page.getByTestId('dialogo-atajos')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('dialogo-atajos')).toHaveCount(0);

    await page.goto('/backoffice/admin');
    await expect(page.getByTestId('pantalla-sin-acceso')).toBeVisible();
    await expect(page.getByTestId('pantalla-admin')).toHaveCount(0);
  });

  test.describe('modo oscuro', () => {
    test.use({ colorScheme: 'dark' });

    test('la bandeja no tiene violaciones serias de axe en modo oscuro', async ({ page }) => {
      test.skip(!tieneCredencial('VALIDADOR'), 'Faltan credenciales del validador e2e');
      await entrar(page, 'VALIDADOR');
      // El inicio de sesión contra el remoto supera los 5 s cuando la suite corre en paralelo.
      await expect(page).toHaveURL(/\/backoffice$/, { timeout: 20_000 });
      const estado = await esperarBandeja(page);
      test.info().annotations.push({ type: 'bandeja', description: estado });
      expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
      expect(await violacionesSerias(page)).toEqual([]);
    });
  });

  test('si hay expedientes en revisión, el expediente muestra los componentes de dominio y la decisión exige motivo', async ({ page }) => {
    test.skip(!tieneCredencial('VALIDADOR'), 'Faltan credenciales del validador e2e');
    await entrar(page, 'VALIDADOR');
    const estado = await esperarBandeja(page);
    test.skip(estado === 'vacia', 'El remoto no tiene expedientes en revisión: cubierto por decision.component.spec.ts');

    // Vista Detallada (DA-88): los apartados abiertos dejan a la vista la cadena y la evaluación.
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), ['qtpillo.backoffice.vista-expediente', '{"esquema":1,"modo":"detallada"}'] as const);
    await page.getByTestId('fila-bandeja-0').click();
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible();
    await expect(page.getByTestId('expediente')).toHaveAttribute('data-vista', 'detallada');
    await expect(page.getByTestId('evidence-viewer')).toBeVisible();
    await expect(page.getByTestId('tab-original')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('chain-timeline')).toBeVisible();
    await expect(page.getByTestId('score-card').or(page.getByTestId('aviso-sin-score'))).toBeVisible();

    await page.getByTestId('btn-rechazar').click();
    await expect(page.getByTestId('btn-registrar-decision')).toBeDisabled();
  });

  test('el administrador entra a administración: /backoffice/admin redirige a catálogos y las secciones son rutas hijas (solo lectura)', async ({ page }) => {
    test.skip(!tieneCredencial('ADMIN'), 'Faltan credenciales del administrador e2e');
    const errores = capturarErroresConsola(page);
    await entrar(page, 'ADMIN');
    await expect(page).toHaveURL(/\/backoffice$/);
    await esperarBandeja(page);
    await expect(page.getByTestId('nav-admin')).toBeVisible();

    await page.getByTestId('nav-admin').click();
    await expect(page).toHaveURL(/\/backoffice\/admin\/catalogos$/);
    await expect(page.getByTestId('pantalla-admin')).toBeVisible();
    await expect(page.getByTestId('seccion-admin-catalogos')).toBeVisible();
    await expect(page.getByTestId('tabla-infracciones')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('tabla-infracciones').locator('tbody tr').first()).toBeVisible();

    await page.getByTestId('tab-roles').click();
    await expect(page).toHaveURL(/\/backoffice\/admin\/roles$/);
    await expect(page.getByTestId('tab-roles')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('tabla-roles')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('tab-perfiles').click();
    await expect(page).toHaveURL(/\/backoffice\/admin\/perfiles$/);
    await expect(page.getByTestId('tabla-perfiles-ejecucion')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('form-borrador-perfil')).toBeVisible();

    // Los errores de consola se evalúan ANTES de inyectar axe: axe-core intenta leer las hojas de
    // estilo de terceros con fetch() y eso dispara, a propósito, la CSP (connect-src) de la app.
    expect(errores).toEqual([]);

    await page.getByTestId('tab-catalogos').click();
    await expect(page.getByTestId('tabla-infracciones')).toBeVisible({ timeout: 20_000 });
    expect(await violacionesSerias(page)).toEqual([]);
  });
});
