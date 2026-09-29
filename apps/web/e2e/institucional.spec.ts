import { expect as expectBase, test, type Locator, type Page } from '@playwright/test';

import { RUTAS_PUBLICAS } from '../src/app/compartido/institucional/rutas-publicas';
import { interceptarMetricas, sesionSintetica } from './fixtures/metricas';
import {
  CLAVE_SESION,
  CONFIGURADO,
  PORCENTAJE,
  VOCABULARIO_MOTOR,
  pintarPie,
  sembrarDecisionPrivacidad,
  violacionesTresModos,
  volcarDom,
} from './fixtures/portal-ciudadano';

/**
 * Pie institucional, hoja «Más», `/contacto` y `/mapa-del-sitio` (reto1-shell-institucional; cierre R6.1 y R6.2), grupos
 * A y B1: ningún inicio de sesión real.
 *
 * - Pie ciudadano en `/`: bloque de marca con el logo y las redes oficiales de Quipux, secciones plegables a 360 px y
 *   en columnas en escritorio, la Línea 123 como único `tel:`, los cuatro correos `@qtpillo.com` como `mailto:`,
 *   enlaces externos `https://` con `noopener noreferrer`, sin barra GOV.CO, sin avisos de demostración y sin
 *   vocabulario del motor ni porcentajes.
 * - Hoja «Más» (móvil): quinto control de la barra, foco atrapado, Escape devuelve el foco y cada destino navega.
 * - `/contacto`: plazos de respuesta de ley, solo teléfonos reales marcables y los correos como `mailto:`.
 * - `/mapa-del-sitio`: cada ruta pública exactamente una vez.
 * - Pie del personal en `/backoffice` (sesión sintética de validador, PostgREST interceptado).
 */

const expect = expectBase.configure({ timeout: 15_000 });
/** axe en cuatro combinaciones por pantalla (claro, oscuro y contraste alto en los dos) no cabe en los 30 s por defecto. */
test.describe.configure({ timeout: 120_000 });

/** Números reales y verificados que sí se pueden marcar (contacto-institucional.logica.ts). */
const TEL_LINEA_123 = 'tel:123';
const TEL_SIGNOS_EN_RED = 'tel:+576016651304';
/** Los cuatro canales de atención (contacto-institucional.ts). */
const CORREOS = [
  'mailto:atencion@qtpillo.com',
  'mailto:datos.personales@qtpillo.com',
  'mailto:notificaciones.judiciales@qtpillo.com',
  'mailto:accesibilidad@qtpillo.com',
];
/** Redes oficiales de Quipux, el operador tecnológico. */
const REDES = [
  ['linkedin', 'https://www.linkedin.com/company/quipux/'],
  ['instagram', 'https://www.instagram.com/quipux/'],
  ['facebook', 'https://www.facebook.com/Quipux.co/'],
  ['x', 'https://x.com/quipux_co'],
] as const;
/** Ningún aviso ni dato de demostración en lo que ve el ciudadano. */
const DEMOSTRACION = /demostraci|no reciben mensajes|\.example|@QTPilloCO|01 8000/i;

const hrefs = (zona: Locator, selector: string) => zona.locator(selector).evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));

/** Enlaces que abren otra pestaña: `https://` con host y `rel` con `noopener` y `noreferrer`. */
async function enlacesExternosSeguros(zona: Locator): Promise<string[]> {
  const externos = await zona.locator('a[target="_blank"], a[href^="http"]').evaluateAll((as) =>
    as.map((a) => ({ href: a.getAttribute('href') ?? '', rel: (a.getAttribute('rel') ?? '').split(/\s+/), destino: a.getAttribute('target') })),
  );
  expect(externos.length).toBeGreaterThan(0);
  return externos
    .filter((e) => {
      let https = false;
      try {
        const url = new URL(e.href);
        https = url.protocol === 'https:' && url.hostname.length > 0;
      } catch {
        https = false;
      }
      return !https || !e.rel.includes('noopener') || !e.rel.includes('noreferrer') || e.destino !== '_blank';
    })
    .map((e) => `${e.href} rel="${e.rel.join(' ')}" target=${String(e.destino)}`);
}

// ── Pie ciudadano ───────────────────────────────────────────────────────────────────────────
test.describe('pie ciudadano en / (R1.4-R1.6, D6)', () => {
  test.describe('a 360 px', () => {
    test.use({ viewport: { width: 360, height: 780 } });
    test.skip(({ isMobile }) => !isMobile, 'El pie plegable se prueba en el proyecto móvil');

    test('marca y redes de Quipux, secciones plegables de 44 px, solo tel:123, correos mailto:, enlaces externos seguros, sin barra GOV.CO ni demostración; axe tres modos', async ({ page }) => {
      await sembrarDecisionPrivacidad(page);
      await page.goto('/');
      await pintarPie(page);
      const pie = page.getByTestId('pie-portal');
      await expect(pie).toHaveAttribute('data-disposicion', 'plegable');

      await expect(page.getByTestId('pie-marca').locator('qx-logo svg')).toHaveAttribute('aria-label', 'QTPillo');
      await expect(page.getByTestId('pie-lema')).toHaveText('Lo viste, repórtalo: evidencia verificable para cuidar tu ciudad.');
      await expect(page.getByTestId('pie-redes')).toBeVisible();
      for (const [red, url] of REDES) {
        const enlace = page.getByTestId(`red-${red}`);
        await expect(enlace, red).toHaveAttribute('href', url);
        await expect(enlace, red).toHaveAttribute('target', '_blank');
        await expect(enlace, red).toHaveAccessibleName(/^Quipux en .+ \(abre en otra pestaña\)$/);
        const caja = await enlace.boundingBox();
        expect(Math.min(caja?.width ?? 0, caja?.height ?? 0), `${red}: 44 px`).toBeGreaterThanOrEqual(43.5);
      }

      const secciones = ['atencion', 'politicas', 'interes'];
      for (const id of secciones) {
        const seccion = page.getByTestId(`pie-seccion-${id}`);
        await expect(seccion, id).not.toHaveAttribute('open', /.*/);
        const resumen = seccion.locator('summary');
        expect((await resumen.boundingBox())?.height ?? 0, `${id}: summary de 44 px`).toBeGreaterThanOrEqual(43.5);
        await resumen.click();
        await expect(seccion, id).toHaveAttribute('open', /.*/);
      }
      await expect(page.getByTestId('pie-demostracion')).toHaveCount(0);
      await expect(pie).not.toContainText(DEMOSTRACION);
      await expect(page.getByTestId('pie-entidad')).toHaveText('Centro de Atención QTPillo');
      await expect(page.getByTestId('pie-responsable')).toHaveText('Organismo de tránsito del piloto');
      await expect(page.getByTestId('pie-domicilio')).toHaveText('Medellín, Antioquia, Colombia');
      await expect(page.getByTestId('pie-tel-123')).toHaveAttribute('href', TEL_LINEA_123);
      await expect(page.getByTestId('pie-emergencia')).toContainText('QTPillo no es un canal de emergencias');

      // Sin teléfonos propios: solo la Línea 123 se marca. Los cuatro correos son mailto:.
      expect(await hrefs(pie, 'a[href^="tel:"]')).toEqual([TEL_LINEA_123]);
      expect(new Set(await hrefs(page.locator('body'), 'a[href^="tel:"]')), 'en toda la portada solo se marca el 123').toEqual(new Set([TEL_LINEA_123]));
      expect(await hrefs(pie, 'a[href^="mailto:"]')).toEqual(CORREOS);
      for (const retirado of ['pie-linea-gratuita', 'pie-conmutador', 'pie-sede']) {
        await expect(page.getByTestId(retirado), retirado).toHaveCount(0);
      }

      expect(await enlacesExternosSeguros(pie), 'enlaces externos sin https, noopener o noreferrer').toEqual([]);
      for (const id of ['linea-123', 'mintransporte', 'runt', 'simit', 'ansv']) {
        await expect(page.getByTestId(`pie-enlace-${id}`), id).toHaveAttribute('href', /^https:\/\//);
      }
      await expect(page.getByTestId('pie-operador')).toHaveAttribute('href', 'https://www.quipux.com/');
      await expect(page.getByTestId('pie-version')).toContainText(/QTPillo · Versión \S+ · \d{4} · Operador tecnológico:/);
      for (const [testid, ruta] of [
        ['pie-terminos', '/terminos'],
        ['pie-privacidad-politica', '/privacidad/politica'],
        ['pie-derechos-de-autor', '/derechos-de-autor'],
        ['pie-privacidad', '/privacidad'],
        ['pie-accesibilidad', '/accesibilidad'],
        ['pie-transparencia', '/transparencia'],
        ['pie-infracciones-transparencia', '/infracciones/transparencia'],
        ['pie-contacto', '/contacto'],
        ['pie-mapa-del-sitio', '/mapa-del-sitio'],
      ] as const) {
        await expect(page.getByTestId(testid), testid).toHaveAttribute('href', ruta);
      }

      // Sin barra GOV.CO (la franja superior de las entidades públicas), marca país ni escudo: el piloto no es una
      // entidad pública. Antes de la cabecera solo está «Ir al contenido», y «GOV.CO» aparece únicamente como el enlace
      // oficial de interés al Portal Único del Estado.
      const inicioDePagina = await page.evaluate(() =>
        Array.from(document.querySelector('qx-root')?.children ?? [])
          .slice(0, 2)
          .map((el) => `${el.tagName.toLowerCase()}.${el.classList[0] ?? ''}`),
      );
      expect(inicioDePagina).toEqual(['a.saltar', 'header.cabecera']);
      const menciones = await page.evaluate(() => {
        const recorrido = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const donde: string[] = [];
        for (let nodo = recorrido.nextNode(); nodo; nodo = recorrido.nextNode()) {
          if (/GOV\.CO/i.test(nodo.textContent ?? '')) donde.push(nodo.parentElement?.closest('a')?.getAttribute('data-testid') ?? nodo.parentElement?.tagName ?? '?');
        }
        return donde;
      });
      expect(menciones).toEqual(['pie-enlace-gov-co']);
      await expect(page.getByTestId('pie-enlace-gov-co')).toHaveAttribute('href', 'https://www.gov.co/');
      await expect(page.locator('img[alt*="gov.co" i], img[src*="govco" i], img[alt*="escudo" i]')).toHaveCount(0);

      const dom = await volcarDom(page);
      expect(dom).not.toMatch(VOCABULARIO_MOTOR);
      expect(dom).not.toMatch(PORCENTAJE);
      expect(await violacionesTresModos(page)).toEqual([]);
    });
  });

  test('escritorio: cuatro columnas con su título y el mismo contenido', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Las columnas del pie se prueban en escritorio');
    await sembrarDecisionPrivacidad(page);
    await page.goto('/');
    await pintarPie(page);
    const pie = page.getByTestId('pie-portal');
    await expect(pie).toHaveAttribute('data-disposicion', 'columnas');
    await expect(pie.locator('details')).toHaveCount(0);
    await expect(pie.locator('section h2')).toHaveText(['Atención', 'Políticas y ayuda', 'Enlaces de interés']);
    await expect(pie.getByTestId('pie-redes').locator('a')).toHaveCount(REDES.length);
    expect(await hrefs(pie, 'a[href^="tel:"]')).toEqual([TEL_LINEA_123]);
    expect(await hrefs(pie, 'a[href^="mailto:"]')).toEqual(CORREOS);
    await expect(pie).not.toContainText(DEMOSTRACION);
    expect(await enlacesExternosSeguros(pie)).toEqual([]);
    expect(await violacionesTresModos(page)).toEqual([]);
  });
});

// ── Hoja «Más» ──────────────────────────────────────────────────────────────────────────────
test.describe('hoja «Más» de la navegación móvil (R1.3)', () => {
  test.skip(({ isMobile }) => !isMobile, 'La hoja «Más» es de la navegación móvil');

  test('quinto control de la barra; destinos en orden; foco atrapado; Escape devuelve el foco; un destino navega y la cierra; axe tres modos', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.goto('/');
    const barra = page.locator('nav.nav-movil');
    const mas = barra.getByTestId('nav-mas');
    await expect(mas).toBeVisible();
    await expect(barra.locator('li')).toHaveCount(5);
    await expect(mas).toHaveAttribute('aria-expanded', 'false');

    await mas.click();
    const hoja = page.getByRole('dialog', { name: 'Más opciones' });
    await expect(hoja).toBeVisible();
    await expect(hoja.getByTestId('hoja-mas')).toBeVisible();
    await expect(mas).toHaveAttribute('aria-expanded', 'true');
    const destinos = await hoja.locator('.lista [data-testid]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-testid'), e.getAttribute('href')]));
    expect(destinos).toEqual([
      ['mas-verificar', '/verificar'],
      ['mas-mi-cuenta', '/mi-cuenta'],
      ['mas-como-funciona', '/como-funciona'],
      ['mas-ajustes-accesibilidad', null],
      ['mas-privacidad', '/privacidad'],
      ['mas-terminos', '/terminos'],
      ['mas-transparencia', '/transparencia'],
      ['mas-contacto', '/contacto'],
      ['mas-mapa-del-sitio', '/mapa-del-sitio'],
    ]);
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="hoja-mas"]'))), `Tab ${i + 1}: el foco sigue en la hoja`).toBe(true);
    }
    expect(await violacionesTresModos(page)).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(hoja).toHaveCount(0);
    await expect(mas).toBeFocused();
    await expect(mas).toHaveAttribute('aria-expanded', 'false');

    await mas.click();
    await hoja.getByTestId('mas-cerrar').click();
    await expect(hoja).toHaveCount(0);
    await expect(mas).toBeFocused();

    await mas.click();
    await hoja.getByTestId('mas-contacto').click();
    await expect(page).toHaveURL(/\/contacto$/);
    await expect(page.getByTestId('pantalla-contacto')).toBeVisible();
    await expect(hoja).toHaveCount(0);
  });
});

// ── /contacto ───────────────────────────────────────────────────────────────────────────────
test.describe('/contacto (R1.7)', () => {
  test('plazos de ley en días hábiles, solo teléfonos reales marcables, correos mailto:, redes de Quipux, enlaces externos seguros; axe tres modos', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.goto('/contacto');
    const pantalla = page.getByTestId('pantalla-contacto');
    await expect(pantalla).toBeVisible();
    const plazos = page.getByTestId('contacto-plazos').locator('li');
    await expect(plazos).toHaveText([
      'Petición general, queja, reclamo, sugerencia o denuncia: 15 días hábiles.',
      'Petición de documentos o de información: 10 días hábiles.',
      'Consulta sobre temas a nuestro cargo: 30 días hábiles.',
      /no puede ser mayor al doble del plazo inicial/,
    ]);
    await expect(page.getByTestId('contacto-plazo-consultas')).toContainText('te respondemos en 10 días hábiles, ampliables hasta 5 días hábiles más.');
    await expect(page.getByTestId('contacto-plazo-reclamos')).toContainText('te respondemos en 15 días hábiles, ampliables hasta 8 días hábiles más.');

    await expect(page.getByTestId('contacto-tel-123')).toHaveAttribute('href', TEL_LINEA_123);
    await expect(page.getByTestId('contacto-tel-signos')).toHaveAttribute('href', TEL_SIGNOS_EN_RED);
    const telefonos = await hrefs(page.locator('body'), 'a[href^="tel:"]');
    expect(telefonos.filter((t) => t !== TEL_LINEA_123 && t !== TEL_SIGNOS_EN_RED), 'solo el 123 y Signos en Red se marcan').toEqual([]);
    expect(new Set(await hrefs(pantalla, 'a[href^="mailto:"]'))).toEqual(new Set(CORREOS));
    for (const [red, url] of REDES) await expect(page.getByTestId(`contacto-red-${red}`), red).toHaveAttribute('href', url);
    await expect(pantalla).not.toContainText(DEMOSTRACION);
    await expect(page.getByTestId('contacto-demostracion')).toHaveCount(0);
    expect(await enlacesExternosSeguros(pantalla)).toEqual([]);
    const dom = await volcarDom(page);
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    expect(await violacionesTresModos(page)).toEqual([]);
  });
});

// ── /mapa-del-sitio ─────────────────────────────────────────────────────────────────────────
test.describe('/mapa-del-sitio (R1.8)', () => {
  test('cada ruta pública exactamente una vez, por grupo, y la página actual marcada; axe tres modos', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.goto('/mapa-del-sitio');
    const mapa = page.getByTestId('pantalla-mapa-del-sitio');
    await expect(mapa).toBeVisible();
    // Los enlaces de los grupos (las migas del encabezado quedan fuera: repiten «Inicio» a propósito).
    const enlaces = await hrefs(mapa, '[data-testid^="mapa-grupo-"] a');
    expect(new Set(enlaces).size, 'ninguna ruta repetida').toBe(enlaces.length);
    expect([...enlaces].sort()).toEqual(RUTAS_PUBLICAS.map((r) => r.ruta).sort());
    for (const grupo of ['servicios', 'informacion', 'politicas', 'atencion']) {
      await expect(page.getByTestId(`mapa-grupo-${grupo}`), grupo).toBeVisible();
    }
    await expect(page.getByTestId('mapa-mapa-del-sitio')).toHaveAttribute('aria-current', 'page');
    await expect(page.getByTestId('mapa-privacidad-politica')).toHaveAttribute('href', '/privacidad/politica');
    expect(await violacionesTresModos(page)).toEqual([]);
  });
});

// ── Pie del personal ────────────────────────────────────────────────────────────────────────
test.describe('B1 pie del personal en /backoffice (sesión sintética de validador)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('solo los documentos del portal y la versión: sin canales, emergencias, insignia ni franja; axe tres modos', async ({ page }: { page: Page }) => {
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [CLAVE_SESION, JSON.stringify(sesionSintetica('validador'))] as const);
    const registro = await interceptarMetricas(page, 'validador');
    await page.goto('/backoffice');
    await expect(page.getByTestId('navegacion-backoffice')).toBeVisible();
    await expect(page.getByTestId('pie-sin-datos')).toHaveText('Entorno del personal de validación. Cada acceso a una evidencia queda registrado.');
    await pintarPie(page, 'pie-personal');

    const pie = page.getByTestId('pie-personal');
    for (const [testid, ruta] of [
      ['pie-personal-terminos', '/terminos'],
      ['pie-personal-privacidad-politica', '/privacidad/politica'],
      ['pie-personal-derechos-de-autor', '/derechos-de-autor'],
      ['pie-personal-accesibilidad', '/accesibilidad'],
    ] as const) {
      await expect(pie.getByTestId(testid), testid).toHaveAttribute('href', ruta);
    }
    await expect(pie.locator('a')).toHaveCount(4);
    await expect(page.getByTestId('pie-personal-version')).toHaveText(/^QTPillo · Versión \S+ · \d{4}$/);
    for (const ciudadano of ['pie-portal', 'pie-tel-123', 'pie-redes', 'franja-privacidad', 'btn-accesibilidad', 'nav-mas']) {
      await expect(page.getByTestId(ciudadano), ciudadano).toHaveCount(0);
    }
    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(await violacionesTresModos(page)).toEqual([]);
  });
});
