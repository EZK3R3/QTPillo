import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';

/**
 * Gate de producción (`pnpm --filter web e2e:produccion`, tras `build`): sirve `dist/web/browser` con
 * `scripts/servir-dist.mjs` y comprueba, en rutas públicas SIN sesión (no consume inicios de sesión),
 * lo que `ng serve` de desarrollo no puede ver: que la hoja global `styles-*.css` se aplique en
 * pantalla bajo la CSP, que el index no lleve manejadores `on*` ni `<script>` inline, cero violaciones
 * CSP en consola y axe sin violaciones serias en claro y oscuro.
 */

const expect = expectBase.configure({ timeout: 20_000 });
const RUTAS = ['/', '/infracciones', '/verificar'];
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

/** `--qx-bg` claro de `:root` en tokens.css, como `rgb(r, g, b)`. */
function fondoClaro(): string {
  const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
  const hex = /--qx-bg:\s*#([0-9a-f]{6})/i.exec(tokens)?.[1];
  if (!hex) throw new Error('tokens.css sin --qx-bg');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test.use({ serviceWorkers: 'block', colorScheme: 'light' });

for (const ruta of RUTAS) {
  test(`${ruta}: hoja global aplicada, sin manejadores inline ni violaciones CSP, axe sin serias`, async ({ page }) => {
    const errores: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errores.push(m.text());
    });
    page.on('pageerror', (e) => errores.push(e.message));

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
    expect.soft(errores.filter((t) => /Content Security Policy|inline event handler|Refused to/i.test(t)), 'violaciones CSP en consola').toEqual([]);
    expect(test.info().errors.length, 'comprobaciones de producción fallidas (detalle arriba)').toBe(0);

    expect(await violacionesSerias(page)).toEqual([]);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    expect(await violacionesSerias(page)).toEqual([]);
  });
}
