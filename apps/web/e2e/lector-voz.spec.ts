import { expect as expectBase, test, type Page } from '@playwright/test';

import { API_URL } from './fixtures/asistente-sse';
import { sembrarAccesibilidad, sembrarDecisionPrivacidad, violacionesTresModos } from './fixtures/portal-ciudadano';
import { PORTAL_URL, SUPERFICIE } from './fixtures/superficie';
import { dicho, normalizar, seleccionarTexto, simularSintesis, simularVozQtpillo } from './fixtures/voz';

/**
 * Lectura en voz alta y ajustes de accesibilidad en el build servido (gate de producción, `pnpm --filter web
 * e2e:produccion`; reto1-accesibilidad-voz, DA-74, DA-75). Sin red: la voz del dispositivo es un doble de la Web Speech
 * API que registra lo dicho y la voz de QTPillo se atiende con `page.route` con un WAV generado en la prueba
 * (`fixtures/voz.ts`); ningún inicio de sesión.
 *
 * - Regresión: «Escuchar esta página» desde el DIÁLOGO del botón de la cabecera habla el texto de `<main>` (el diálogo
 *   marca `aria-hidden` en la raíz de la app mientras está abierto) y nunca lee el propio panel; la barra dice la parte,
 *   la voz y responde a Siguiente, Pausar, Continuar y Detener.
 * - «Leer lo que selecciones» activada en el panel: la selección se lee al momento en la barra de modo selección.
 * - Voz de QTPillo: `POST /v1/voz/audio` con `voz_solicitud.v1`, sin cookies y, sin sesión, sin `Authorization`, y la
 *   barra lo dice; también en la
 *   interfaz del personal.
 * - Cabecera del personal (`/entrar`, superficies `todo` y `backoffice`): el botón de accesibilidad abre el panel, la
 *   declaración va al portal en otra pestaña en `backoffice`, axe en claro, oscuro y alto contraste con la sección de
 *   voz, y a 320 px la cabecera no desborda.
 */

const expect = expectBase.configure({ timeout: 20_000 });
const CIUDADANA = SUPERFICIE !== 'backoffice';
const CON_BACKOFFICE = SUPERFICIE !== 'portal';
/** Página ciudadana estática que se lee (sin sesión ni datos). */
const PAGINA = '/como-funciona';
/** Textos del panel: nunca se leen en voz alta. */
const TEXTOS_PANEL = /Ajustes de accesibilidad|Lectura en voz alta|Leer lo que selecciones|Restablecer/;

test.use({ serviceWorkers: 'block', colorScheme: 'light' });
test.describe.configure({ timeout: 120_000 });

/** Abre el panel desde el botón de la cabecera (llega con `@defer (on idle)`). */
async function abrirPanel(page: Page) {
  const boton = page.getByTestId('btn-accesibilidad');
  await expect(boton).toBeVisible();
  await boton.click();
  const dialogo = page.getByRole('dialog', { name: 'Ajustes de accesibilidad' });
  await expect(dialogo.getByTestId('panel-accesibilidad')).toBeVisible();
  return { boton, dialogo };
}

const barra = (page: Page) => page.getByTestId('barra-lector');

/** Título de `<main>` ya pintado (la pantalla llega diferida con su ruta). */
async function tituloDeMain(page: Page): Promise<string> {
  const h1 = page.locator('main h1').first();
  await expect(h1).toHaveText(/\S{3,}/);
  return normalizar(await h1.innerText());
}

/** Cada frase de la voz simulada dura esto: la lectura sigue en marcha mientras la prueba mira la barra. */
const FRASE_MS = 3000;

test.describe('lectura en voz alta en la interfaz ciudadana', () => {
  test.skip(() => !CIUDADANA, 'La superficie backoffice no tiene interfaz ciudadana');

  test('regresión: «Escuchar esta página» desde el diálogo de la cabecera lee <main> con la voz del dispositivo, no el panel; la barra controla la lectura', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await sembrarAccesibilidad(page, { voz: { velocidad: 1, motor: 'dispositivo', leer_seleccion: false } });
    await simularSintesis(page, undefined, FRASE_MS);
    await page.goto(PAGINA);
    const titulo = await tituloDeMain(page);

    const { dialogo } = await abrirPanel(page);
    await expect(dialogo.getByTestId('opcion-motor-dispositivo')).toBeChecked();
    expect(await violacionesTresModos(page), 'axe con el panel y su sección de voz').toEqual([]);
    await dialogo.getByTestId('btn-escuchar-pagina').click();

    // Suena: el diálogo se cierra y queda la barra, con el foco en Pausar.
    await expect(dialogo).toHaveCount(0);
    await expect(barra(page)).toBeVisible();
    await expect(barra(page)).toHaveAttribute('data-modo', 'pagina');
    await expect(page.getByTestId('lector-estado')).toHaveText('Leyendo la página');
    await expect(page.getByTestId('lector-voz')).toHaveText('Voz de tu dispositivo');
    await expect(page.getByTestId('lector-posicion')).toHaveText(/^Parte \d+ de \d+$/);
    await expect(page.getByTestId('btn-lector-pausar')).toBeFocused();

    // Lee <main> en orden: el título está entre lo primero que dice (antes pueden ir las migas de la página).
    await expect
      .poll(async () => normalizar((await dicho(page)).slice(0, 5).join(' ')), { message: 'el título de <main> entre lo primero' })
      .toContain(titulo);
    const frases = await dicho(page);
    expect(frases.filter((f) => TEXTOS_PANEL.test(f)), 'nada del panel ni de la barra').toEqual([]);

    // Siguiente avanza de parte; pausar y continuar con el mismo botón; detener quita la barra.
    const antes = await page.getByTestId('lector-posicion').innerText();
    await page.getByTestId('btn-lector-siguiente').click();
    await expect(page.getByTestId('lector-posicion')).not.toHaveText(antes);
    await page.getByTestId('btn-lector-pausar').click();
    await expect(page.getByTestId('lector-estado')).toHaveText('Lectura en pausa');
    await expect(page.getByTestId('btn-lector-pausar')).toHaveText('Continuar');
    await expect(page.getByTestId('btn-lector-pausar')).toBeFocused();
    await page.getByTestId('btn-lector-pausar').click();
    await expect(page.getByTestId('lector-estado')).toHaveText('Leyendo la página');
    await page.getByTestId('btn-lector-detener').click();
    await expect(barra(page)).toHaveCount(0);
    await expect(page.locator('[data-leyendo]')).toHaveCount(0);
    // El foco no se pierde: vuelve al botón que abrió el panel o a <main>.
    expect(await page.evaluate(() => Boolean(document.activeElement?.matches('main#contenido, [data-testid="btn-accesibilidad"]')))).toBe(true);
  });

  test('«Leer lo que selecciones» activada en el panel: la selección se lee al momento, en la barra de modo selección', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await sembrarAccesibilidad(page, { voz: { velocidad: 1, motor: 'dispositivo', leer_seleccion: false } });
    await simularSintesis(page, undefined, FRASE_MS);
    await page.goto('/accesibilidad');
    const panel = page.getByTestId('ajustes-accesibilidad');
    const casilla = panel.getByTestId('chk-leer-seleccion');
    await expect(casilla).not.toBeChecked();
    await casilla.check();
    await expect(page.locator('.cdk-live-announcer-element')).toContainText('Lectura de lo que selecciones activada.');

    const seleccionado = normalizar(await seleccionarTexto(page, '[data-testid="documento-texto"] p'));
    expect(seleccionado.length).toBeGreaterThan(10);
    await expect.poll(async () => normalizar((await dicho(page)).join(' ')), { message: 'lee la selección' }).toContain(seleccionado.slice(0, 25));
    await expect(barra(page)).toHaveAttribute('data-modo', 'seleccion');
    await expect(page.getByTestId('lector-estado')).toHaveText('Leyendo la selección');
    await expect(page.getByTestId('btn-lector-anterior')).toHaveCount(0);
    await expect(page.getByTestId('lector-posicion')).toHaveCount(0);
    await page.getByTestId('btn-lector-detener').click();
    await expect(barra(page)).toHaveCount(0);
  });
});

test.describe('voz de QTPillo con la API interceptada', () => {
  test.skip(() => !API_URL, 'El build no define PUBLIC_API_URL: la voz de QTPillo no existe');

  test('elegida en el panel: pide el audio con voz_solicitud.v1, sin cookies ni Authorization (sin sesión), y la barra lo dice', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await sembrarAccesibilidad(page, { voz: { velocidad: 1.25, motor: 'qtpillo', leer_seleccion: false } });
    await simularSintesis(page, undefined, FRASE_MS);
    const registro = await simularVozQtpillo(page);
    const ruta = CIUDADANA ? PAGINA : '/entrar';
    await page.goto(ruta);
    const titulo = await tituloDeMain(page);

    const { dialogo } = await abrirPanel(page);
    await expect(dialogo.getByTestId('opcion-motor-qtpillo')).toBeChecked();
    await dialogo.getByTestId('btn-escuchar-pagina').click();
    await expect(dialogo).toHaveCount(0);
    await expect(page.getByTestId('lector-voz')).toHaveText('Voz de QTPillo');
    await expect(page.getByTestId('lector-estado')).toHaveText('Leyendo la página');

    expect(registro.estados, 'GET /v1/voz').toBeGreaterThan(0);
    expect(registro.audios.length, 'POST /v1/voz/audio').toBeGreaterThan(0);
    const primera = registro.audios[0]!;
    expect(primera.tipo).toContain('application/json');
    expect(primera.credenciales, 'sin Authorization ni cookies').toBe(false);
    const cuerpo = primera.cuerpo as { version: number; texto: string; velocidad: number };
    expect(Object.keys(cuerpo).sort()).toEqual(['texto', 'velocidad', 'version']);
    expect(cuerpo.version).toBe(1);
    expect(cuerpo.velocidad).toBe(1.25);
    expect(cuerpo.texto.length).toBeGreaterThan(0);
    expect(cuerpo.texto.length).toBeLessThanOrEqual(300);
    expect(normalizar(registro.audios.slice(0, 5).map((a) => (a.cuerpo as { texto: string }).texto).join(' ')), 'el título de <main> entre lo primero').toContain(titulo);
    for (const { cuerpo: otro } of registro.audios) expect((otro as { texto: string }).texto, 'nada del panel').not.toMatch(TEXTOS_PANEL);
    // La voz del dispositivo no habló.
    expect(await dicho(page)).toEqual([]);

    await page.getByTestId('btn-lector-detener').click();
    await expect(barra(page)).toHaveCount(0);
  });

  test('con la API al límite, el panel lo dice con honestidad y sugiere la voz del dispositivo', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await sembrarAccesibilidad(page, { voz: { velocidad: 1, motor: 'qtpillo', leer_seleccion: false } });
    await simularSintesis(page, undefined, FRASE_MS);
    await simularVozQtpillo(page, { problema: { status: 429, code: 'limite_voz' } });
    await page.goto(CIUDADANA ? PAGINA : '/entrar');
    const { dialogo } = await abrirPanel(page);
    await dialogo.getByTestId('btn-escuchar-pagina').click();
    const aviso = dialogo.getByTestId('lector-aviso');
    await expect(aviso).toHaveAttribute('role', 'status');
    await expect(aviso).toContainText('Usaste la voz de QTPillo muchas veces seguidas.');
    await expect(aviso).toContainText('elige la voz de tu dispositivo');
    await expect(dialogo).toBeVisible();
    expect(await dicho(page)).toEqual([]);
  });
});

test.describe('ajustes de accesibilidad en la cabecera del personal (/entrar)', () => {
  test.skip(() => !CON_BACKOFFICE, 'La superficie portal no tiene la interfaz del personal');

  test('el botón está junto al tema, abre el panel con la sección de voz, axe en tres modos y Escape devuelve el foco', async ({ page }) => {
    await page.goto('/entrar');
    await expect(page.getByTestId('etiqueta-entorno')).toHaveText('Backoffice · validación');
    const { boton, dialogo } = await abrirPanel(page);
    await expect(dialogo.getByTestId('btn-escuchar-pagina')).toBeVisible();
    await expect(dialogo.getByTestId('chk-leer-seleccion')).toBeVisible();
    const declaracion = dialogo.getByTestId('lnk-declaracion-accesibilidad');
    if (SUPERFICIE === 'backoffice') {
      await expect(declaracion).toHaveAttribute('href', `${PORTAL_URL}/accesibilidad`);
      await expect(declaracion).toHaveAttribute('target', '_blank');
      await expect(declaracion).toHaveAccessibleName('Declaración de accesibilidad (abre en otra pestaña)');
    } else {
      await expect(declaracion).toHaveAttribute('href', '/accesibilidad');
    }
    expect(await violacionesTresModos(page), 'axe con el panel abierto en la interfaz del personal').toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialogo).toHaveCount(0);
    await expect(boton).toBeFocused();
  });

  test('a 320 px la cabecera del personal no desborda: marca y entorno arriba, acciones debajo y a la vista', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/entrar');
    await expect(page.getByTestId('btn-accesibilidad')).toBeVisible();
    const medida = await page.evaluate(() => {
      const caja = (sel: string) => document.querySelector(sel)?.getBoundingClientRect() ?? null;
      return {
        scroll: document.documentElement.scrollWidth,
        ancho: document.documentElement.clientWidth,
        boton: caja('[data-testid="btn-accesibilidad"]'),
        tema: caja('qx-tema-toggle button'),
        marca: caja('[data-testid="marca"]'),
      };
    });
    expect(medida.scroll, 'sin desplazamiento horizontal').toBeLessThanOrEqual(medida.ancho);
    for (const nombre of ['boton', 'tema', 'marca'] as const) {
      const caja = medida[nombre];
      expect(caja, nombre).not.toBeNull();
      expect(caja!.right, `${nombre} dentro de la pantalla`).toBeLessThanOrEqual(medida.ancho);
      expect(caja!.left, `${nombre} dentro de la pantalla`).toBeGreaterThanOrEqual(0);
    }
    expect(medida.boton!.height, '44 px').toBeGreaterThanOrEqual(44);
    expect(medida.boton!.width, '44 px').toBeGreaterThanOrEqual(44);
  });
});
