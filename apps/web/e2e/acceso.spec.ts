import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { CONFIGURADO, interceptarPortal, inyectarSesion } from './fixtures/portal-ciudadano';

/**
 * Acceso del personal contra qtpillo-development. Las credenciales se leen de
 * .env.web-e2e.local (raíz del monorepo) dentro del proceso de Playwright y nunca se imprimen.
 * Solo lecturas: ningún test escribe en el remoto.
 */
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
type Rol = 'ADMIN' | 'VALIDADOR' | 'CIUDADANO';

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

function credencial(rol: Rol): { email: string; password: string } | null {
  const email = CREDENCIALES[`E2E_${rol}_EMAIL`];
  const password = CREDENCIALES[`E2E_${rol}_PASSWORD`];
  return email && password ? { email, password } : null;
}

async function entrar(page: Page, rol: Rol, volver = '/backoffice'): Promise<boolean> {
  const c = credencial(rol);
  if (!c) return false;
  await page.goto(`/entrar?volver=${encodeURIComponent(volver)}`);
  await page.getByTestId('input-correo').fill(c.email);
  await page.getByTestId('input-contrasena').fill(c.password);
  await page.getByTestId('btn-entrar').click();
  return true;
}

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test.describe('acceso del personal', () => {
  test.beforeEach(({ browserName: _navegador }, info) => {
    test.skip(info.project.name !== 'escritorio', 'El backoffice se prueba en escritorio');
  });

  test('sin sesión, /backoffice lleva a /entrar conservando el destino y la pantalla es accesible', async ({ page }) => {
    await page.goto('/backoffice');
    // Con la suite en paralelo, ng serve tarda más de 5 s en servir el chunk lazy del guard: la redirección se espera hasta 15 s.
    await expect(page).toHaveURL(/\/entrar\?volver=%2Fbackoffice$/, { timeout: 15_000 });
    await expect(page.getByTestId('pantalla-entrar')).toBeVisible();
    await expect(page.getByTestId('input-correo')).toBeVisible();
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('credenciales incorrectas muestran un mensaje que no revela si la cuenta existe', async ({ page }) => {
    await page.goto('/entrar');
    await page.getByTestId('input-correo').fill('no-existe@qtpillo.invalid');
    await page.getByTestId('input-contrasena').fill('contrasena-sintetica-incorrecta');
    await page.getByTestId('btn-entrar').click();
    await expect(page.getByTestId('error-acceso')).toContainText(/No pudimos entrar con esos datos|Demasiados intentos/);
    await expect(page.getByTestId('error-acceso')).not.toContainText(/existe|registrad/i);
  });

  test('un ciudadano con cuenta ve «sin acceso» en /backoffice (E2b)', async ({ page }) => {
    test.skip(!credencial('CIUDADANO'), 'Faltan credenciales del ciudadano e2e');
    await entrar(page, 'CIUDADANO');
    await expect(page).toHaveURL(/\/backoffice$/);
    await expect(page.getByTestId('pantalla-sin-acceso')).toBeVisible();
    await expect(page.getByTestId('bandeja')).toHaveCount(0);
    await expect(page.getByTestId('btn-salir-inicio')).toBeVisible();
    expect(await violacionesSerias(page)).toEqual([]);
  });
});

/**
 * «Ir al backoffice» por rol (reto1-portal-ciudadano S10, R5) con sesión sintética y `perfiles.rol` interceptado: sin
 * inicios de sesión reales. El rol sale de `perfiles.rol`; la RLS sigue siendo la barrera en la base.
 */
test.describe('«Ir al backoffice» por rol (S10)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sale de PUBLIC_SUPABASE_URL)');

  for (const perfil of ['validador', 'administrador'] as const) {
    test(`${perfil}: botón en la cabecera, la portada y /mi-cuenta; sin PUBLIC_BACKOFFICE_URL navega a /backoffice en la misma pestaña`, async ({ page, context }) => {
      await interceptarPortal(page, { perfil, restoVacio: true });
      await inyectarSesion(page, perfil);

      await page.goto('/');
      await expect(page.getByTestId('panel-acceso')).toHaveAttribute('data-estado', 'personal');
      await expect(page.getByTestId('panel-acceso').getByTestId('btn-ir-backoffice')).toBeVisible();
      await expect(page.locator('header').getByTestId('btn-ir-backoffice')).toHaveCount(1);

      await page.goto('/mi-cuenta');
      const enCuenta = page.getByTestId('pantalla-mi-cuenta').getByTestId('btn-ir-backoffice');
      await expect(enCuenta).toBeVisible();
      await expect(enCuenta).toHaveAttribute('data-externo', 'false');
      await expect(enCuenta).toHaveAccessibleName(/Ir al backoffice/);
      expect(await violacionesSerias(page)).toEqual([]);

      await enCuenta.click();
      await expect(page).toHaveURL(/\/backoffice$/, { timeout: 15_000 });
      expect(context.pages(), 'misma pestaña').toHaveLength(1);
      await expect(page.getByTestId('pantalla-entrar')).toHaveCount(0);
    });
  }

  for (const perfil of [null, 'anonima', 'con_correo'] as const) {
    test(`${perfil ?? 'sin sesión'}: el botón no existe en la portada, la cabecera ni /mi-cuenta`, async ({ page }) => {
      await interceptarPortal(page, { perfil, restoVacio: true });
      if (perfil) await inyectarSesion(page, perfil);

      await page.goto('/');
      await expect(page.getByTestId('panel-acceso')).toHaveAttribute('data-estado', perfil ?? 'sin_sesion');
      await expect(page.getByTestId('btn-ir-backoffice')).toHaveCount(0);

      await page.goto('/mi-cuenta');
      await expect(page.getByTestId('estado-cuenta')).toHaveAttribute('data-estado', perfil ?? 'sin_sesion');
      await expect(page.getByTestId('btn-ir-backoffice')).toHaveCount(0);
    });
  }
});
