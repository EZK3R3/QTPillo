import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page, type Request } from '@playwright/test';

import {
  VERIFICACION_INTEGRA,
  VERIFICACION_ROTA,
} from '../src/app/funcionalidades/verificacion/verificacion.fixtures';
import { emularEsquema } from './fixtures/esquema';

/**
 * E10 — verificación pública sin sesión. `/verificar` (formulario) y `/verificar/:expediente`
 * (documento §8.3). Los casos del documento interceptan `rpc/verificar_expediente` con fixtures
 * sintéticos; uno consulta el proyecto de desarrollo sin interceptar.
 */

const expect = expectBase.configure({ timeout: 15_000 });
const RPC = '**/rest/v1/rpc/verificar_expediente';
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
const PROHIBIDO_EN_DOCUMENTO = ['autor', 'latitud', 'longitud', 'placa', '@'];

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
const configurado = Boolean(web['PUBLIC_SUPABASE_URL'] && web['PUBLIC_SUPABASE_ANON_KEY']);

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => ({ id: v.id, nodos: v.nodes.map((n) => n.target.join(' ')) }));
}

/** Responde el RPC con `cuerpo` (tal como lo devuelve PostgREST: 200 y JSON, también `null`). */
async function responderRpc(page: Page, cuerpo: unknown): Promise<Request[]> {
  const peticiones: Request[] = [];
  await page.route(RPC, async (route) => {
    peticiones.push(route.request());
    await route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(cuerpo) });
  });
  return peticiones;
}

async function textoDocumento(page: Page): Promise<string> {
  return (await page.locator('body').innerText()).toLowerCase();
}

test.describe('verificación pública: /verificar', () => {
  for (const esquema of ['light', 'dark'] as const) {
    test(`es accesible sin sesión en tema ${esquema === 'light' ? 'claro' : 'oscuro'}`, async ({ page }) => {
      await emularEsquema(page, esquema);
      await page.goto('/verificar');
      await expect(page.getByTestId('input-expediente')).toBeVisible();
      await expect(page.getByTestId('que-comprueba')).toBeVisible();
      await expect(page.getByTestId('que-no-comprueba')).toBeVisible();
      await expect(page.locator('input[type="file"]')).toHaveCount(0);
      expect(await violacionesSerias(page)).toEqual([]);
    });
  }

  test('un formato inválido muestra el error y no navega', async ({ page }) => {
    await page.goto('/verificar');
    const campo = page.getByTestId('input-expediente');
    await campo.fill('QTP-26-42');
    await campo.press('Enter');
    await expect(page.getByTestId('error-expediente')).toContainText('QTP-AAAA-NNNNNN');
    await expect(campo).toHaveAttribute('aria-invalid', 'true');
    await expect(page).toHaveURL(/\/verificar$/);
  });

  test('un número válido (minúsculas, espacios o enlace pegado) navega al documento', async ({ page }) => {
    await responderRpc(page, null);
    await page.goto('/verificar');
    const campo = page.getByTestId('input-expediente');
    await campo.fill('  qtp-2026-000342 ');
    await campo.press('Enter');
    await expect(page).toHaveURL(/\/verificar\/QTP-2026-000342$/);

    await page.goto('/verificar');
    await page.getByTestId('input-expediente').fill('https://qtpillo.quipux.com/verificar/QTP-2026-000343');
    await page.getByTestId('input-expediente').press('Enter');
    await expect(page).toHaveURL(/\/verificar\/QTP-2026-000343$/);
  });
});

test.describe('verificación pública: documento con respuesta interceptada', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env: sin entorno la app muestra «no disponible» antes de consultar');

  test('cadena íntegra: documento §8.3 completo, sin la cabecera de la app, con la clave anon y accesible en claro y oscuro', async ({ page }) => {
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(e.message));
    const peticiones = await responderRpc(page, VERIFICACION_INTEGRA);
    await emularEsquema(page, 'light');
    await page.goto('/verificar/QTP-2026-000342');

    const resultado = page.getByTestId('resultado-integridad');
    await expect(resultado).toContainText('Cadena íntegra');
    await expect(resultado).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('frase-integridad')).toContainText('Cadena íntegra: 9 movimientos revisados por el sistema.');
    await expect(page.getByTestId('frase-integridad')).not.toContainText('hash');

    // «Referencia para consultas» conserva el código citable; la lectura principal no lo muestra.
    await expect(page.getByTestId('referencia-consulta')).toContainText('4f7a1b2c…a9c012');
    await expect(page.getByTestId('cadena-custodia')).not.toContainText('Génesis');
    await expect(page.getByTestId('cadena-custodia')).not.toContainText('Cabeza');
    await expect(page.getByTestId('cadena-resumen')).toContainText('9 movimientos · última actualización');

    // Documento: sin cabecera, navegación ni pie de la app; con sus franjas.
    await expect(page.getByTestId('marca')).toHaveCount(0);
    await expect(page.locator('nav')).toHaveCount(0);
    await expect(page.getByTestId('pie-verificar')).toHaveCount(0);
    await expect(page.getByTestId('franja-superior')).toBeVisible();
    await expect(page.getByTestId('franja-inferior')).toContainText('Ir a QTPillo');

    await expect(page.getByTestId('badge-estado')).toContainText('Aprobado');
    await expect(page.getByTestId('dato-recibido')).toContainText('(hora de Colombia)');
    await expect(page.getByTestId('dato-infraccion')).toContainText('C.02');
    await expect(page.getByTestId('evidencia-publica')).toHaveCount(3);
    await expect(page.getByTestId('huella-coincide')).toHaveCount(1);
    await expect(page.getByTestId('huella-sin-comparar')).toHaveCount(2);
    await expect(page.getByTestId('sello')).toHaveCount(1);
    await expect(page.getByTestId('firma-eventos')).toContainText('Hay firma registrada en 9 de 9 movimientos.');
    await expect(page.getByTestId('firma')).not.toContainText('Ed25519');
    await expect(page.getByTestId('sin-datos-personales')).toHaveText('Este expediente no contiene datos personales.');
    await expect(page.getByTestId('qr-codigo')).toHaveAttribute('data-valor', /\/verificar\/QTP-2026-000342$/);

    // Hashes truncados 8…6, en una línea, con copia (número, referencia, 3 evidencias, sello y firma).
    const hashes = page.getByTestId('hash-valor');
    for (const texto of await hashes.allTextContents()) expect(texto).toMatch(/^([0-9a-f]{8}…[0-9a-f]{6}|QTP-\d{4}-\d{6})$/);
    await expect(hashes.first()).toHaveCSS('white-space', 'nowrap');
    expect(await page.getByTestId('hash-copiar').count()).toBe(7);

    // La ayuda ciudadana se abre a demanda y se cierra sin salir del documento.
    await page.getByTestId('btn-como-leer').click();
    await expect(page.getByTestId('dialogo-como-leer')).toContainText('¿Cómo leer esta verificación?');
    await expect(page.getByTestId('dialogo-como-leer').locator('h3')).toHaveCount(6);
    await page.getByTestId('btn-cerrar-como-leer').click();
    await expect(page.getByTestId('dialogo-como-leer')).toHaveCount(0);

    await page.getByTestId('btn-ver-eventos').click();
    await expect(page.getByTestId('evento-publico')).toHaveCount(9);
    await expect(page.getByTestId('evento-publico').first()).toContainText('Reporte creado');
    await expect(page.getByTestId('evento-publico').first().getByTestId('hash-valor')).toHaveCount(0);

    // Clave anon y ninguna sesión: el Authorization es la propia apikey.
    expect(peticiones.length).toBeGreaterThanOrEqual(1);
    expect(peticiones[0].postDataJSON()).toEqual({ p_numero_expediente: 'QTP-2026-000342' });
    const cabeceras = await peticiones[0].allHeaders();
    expect(cabeceras['authorization']).toBe(`Bearer ${cabeceras['apikey']}`);

    expect(errores).toEqual([]);
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('copiar enlace deja la URL pública en el portapapeles', async ({ page, context, baseURL }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await responderRpc(page, VERIFICACION_INTEGRA);
    await page.goto('/verificar/QTP-2026-000342');
    await page.getByTestId('btn-copiar-enlace').click();
    await expect(page.getByTestId('anuncio-enlace')).toHaveText('Enlace copiado');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${baseURL}/verificar/QTP-2026-000342`);
  });

  test('cadena rota: «Cadena rota» con faltantes en lenguaje llano', async ({ page }) => {
    await responderRpc(page, VERIFICACION_ROTA);
    await page.goto('/verificar/QTP-2026-000343');
    const resultado = page.getByTestId('resultado-integridad');
    await expect(resultado).toContainText('Cadena rota');
    await expect(resultado).toHaveAttribute('data-integra', 'false');
    await expect(page.getByTestId('sello-sin-registro')).toHaveText('No hay sello de tiempo registrado');
    await expect(page.getByTestId('firma-pendiente')).toHaveText('Aún no hay firma registrada.');
    await expect(page.getByTestId('huella-no-coincide')).toHaveCount(1);
    await expect(page.getByTestId('dato-infraccion')).toHaveCount(0);
  });

  test('respuesta null del RPC: no encontrado, sin oráculo', async ({ page }) => {
    await responderRpc(page, null);
    await page.goto('/verificar/QTP-2026-000999');
    const bloque = page.getByTestId('expediente-no-encontrado');
    await expect(bloque).toContainText('No encontramos un expediente con ese número. Revisa que esté completo.');
    await expect(page.getByTestId('resultado-integridad')).toHaveCount(0);
    expect(await textoDocumento(page)).not.toMatch(/permiso|privad/);
  });

  test('una respuesta con campos fuera del contrato no se pinta', async ({ page }) => {
    await responderRpc(page, { ...VERIFICACION_INTEGRA, placa: 'QXT127', autor_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' });
    await page.goto('/verificar/QTP-2026-000342');
    await expect(page.getByTestId('verificacion-respuesta-invalida')).toContainText('VER-FORMA');
    const texto = await textoDocumento(page);
    expect(texto).not.toContain('qxt127');
    expect(texto).not.toContain('ffffffff');
  });

  for (const [nombre, fixture] of [['íntegro', VERIFICACION_INTEGRA], ['roto', VERIFICACION_ROTA]] as const) {
    test(`el documento ${nombre} no contiene vocabulario de datos personales`, async ({ page }) => {
      await responderRpc(page, fixture);
      await page.goto(`/verificar/${fixture.numero_expediente}`);
      await expect(page.getByTestId('resultado-integridad')).toBeVisible();
      await page.getByTestId('btn-ver-eventos').click();
      await expect(page.getByTestId('evento-publico').first()).toBeVisible();
      const texto = await textoDocumento(page);
      for (const palabra of PROHIBIDO_EN_DOCUMENTO) expect(texto, palabra).not.toContain(palabra);
    });
  }
});

test.describe('verificación pública: proyecto de desarrollo (sin interceptar)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env');

  test('un expediente inexistente muestra «no encontrado»', async ({ page }) => {
    await page.goto('/verificar/QTP-2099-999999');
    await expect(page.getByTestId('expediente-no-encontrado')).toBeVisible();
    await expect(page.getByTestId('expediente-no-encontrado')).toContainText('No encontramos un expediente con ese número');
  });
});
