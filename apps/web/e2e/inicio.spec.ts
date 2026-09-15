import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations.filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''));
}

test.describe('humo: la app arranca y es accesible', () => {
  test('la portada muestra la marca, el CTA de reportar y no tiene violaciones serias', async ({ page }) => {
    const erroresConsola: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') erroresConsola.push(m.text());
    });
    page.on('pageerror', (e) => erroresConsola.push(e.message));

    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page).toHaveTitle(/QTPillo/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'es-CO');
    await expect(page.getByTestId('marca')).toContainText('QUIPUX');
    await expect(page.getByTestId('btn-reportar')).toBeVisible();

    // Los errores de consola se evalúan ANTES de inyectar axe: axe-core intenta leer las hojas de
    // estilo de terceros con fetch() y eso dispara, a propósito, la CSP (connect-src) de la app.
    expect(erroresConsola).toEqual([]);
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('el conmutador de tema aplica data-theme y persiste', async ({ page }) => {
    await page.goto('/');
    const conmutador = page.getByTestId('tema-toggle');
    await conmutador.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', /light|dark/);
    const preferencia = await page.evaluate(() => localStorage.getItem('qtpillo.tema'));
    expect(preferencia).not.toBeNull();
  });

  test('/verificar funciona sin sesión y sin violaciones serias', async ({ page }) => {
    await page.goto('/verificar');
    await expect(page.getByTestId('input-expediente')).toBeVisible();
    await expect(page.getByTestId('pie-sin-datos')).toContainText('Sin datos personales');
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('/backoffice sin sesión lleva a entrar y conserva el destino', async ({ page }) => {
    await page.goto('/backoffice');
    // Con la suite en paralelo, ng serve tarda más de 5 s en servir el chunk lazy del guard: la redirección se espera hasta 15 s.
    await expect(page).toHaveURL(/\/entrar\?volver=%2Fbackoffice/, { timeout: 15_000 });
  });
});

test.describe('portada: propuesta de valor y accesos (E3)', () => {
  test('un único CTA «Reportar», accesos a Infracciones, Verificar y Mis reportes, y cuatro pasos', async ({ page }) => {
    await page.goto('/');
    const principal = page.getByTestId('pantalla-inicio');
    await expect(principal.getByTestId('btn-reportar')).toHaveText(/Reportar/);
    await expect(principal.getByTestId('btn-reportar')).toHaveCount(1);
    await expect(principal.locator('button')).toHaveCount(1);
    await expect(page.getByTestId('lnk-infracciones')).toHaveAttribute('href', '/infracciones');
    await expect(page.getByTestId('lnk-verificar')).toHaveAttribute('href', '/verificar');
    await expect(page.getByTestId('lnk-mis-reportes')).toHaveAttribute('href', '/mis-reportes');

    await expect(page.getByTestId('como-funciona').locator('li.paso')).toHaveCount(4);
    await expect(page.getByTestId('patron-convergencia')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByTestId('garantias').locator('li')).toHaveCount(4);
    await expect(page.getByTestId('lnk-pico-y-placa-inicio')).toHaveAttribute('href', '/infracciones/pico-y-placa');
  });

  test('el CTA lleva a /reportar y la consulta rápida al simulador de pico y placa', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('btn-reportar').press('Enter');
    await expect(page).toHaveURL(/\/reportar$/);

    await page.goto('/');
    await page.getByTestId('lnk-pico-y-placa-inicio').press('Enter');
    await expect(page).toHaveURL(/\/infracciones\/pico-y-placa$/);
    await expect(page.getByTestId('input-placa')).toBeVisible();
  });

  test('el texto visible de la portada no usa jerga técnica', async ({ page }) => {
    const JERGA = ['hash', 'SHA', 'RLS', 'JWT', 'score', 'PixelGuard', 'pgTAP', 'Supabase', 'API', 'uuid', 'umbral'];
    await page.goto('/', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await expect(page.getByTestId('como-funciona').locator('li.paso')).toHaveCount(4);
    const texto = await page.locator('body').innerText();
    expect(texto.length).toBeGreaterThan(200);
    // Palabra completa y sin distinguir mayúsculas: «SHA-256» o «API» cuentan; «rápida» no contiene «api».
    const encontradas = JERGA.filter((termino) => new RegExp(`(?<![\\p{L}\\p{N}])${termino}(?![\\p{L}\\p{N}])`, 'iu').test(texto));
    expect(encontradas).toEqual([]);
  });

  test.describe('con movimiento reducido', () => {
    test.use({ reducedMotion: 'reduce' });

    test('el patrón de convergencia no anima', async ({ page }) => {
      await page.goto('/');
      const patron = page.getByTestId('patron-convergencia');
      await expect(patron).toHaveClass(/reducido/);
      await expect(patron).not.toHaveClass(/animado/);
    });
  });
});
