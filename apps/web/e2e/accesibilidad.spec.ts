import { expect as expectBase, test, type Page } from '@playwright/test';

import {
  CLAVE_ACCESIBILIDAD,
  CONFIGURADO,
  PORCENTAJE,
  VOCABULARIO_MOTOR,
  historialSintetico,
  interceptarPortal,
  inyectarSesion,
  pintarPie,
  sembrarAccesibilidad,
  sembrarDecisionPrivacidad,
  violacionesTresModos,
  volcarDom,
} from './fixtures/portal-ciudadano';

/**
 * Ajustes de accesibilidad (reto1-accesibilidad-ciudadana, R3.2-R3.8; cierre R6.1 y R6.2), grupos A y B1: ningún inicio
 * de sesión real.
 *
 * - Panel «Ajustes de accesibilidad»: se abre desde la cabecera (escritorio) y desde «Más» (móvil), atrapa el foco, se
 *   cierra con Escape o «Cerrar» y devuelve el foco a quien lo abrió.
 * - Cada control fija su atributo `data-*` en `<html>`, se anuncia, se guarda en `qtpillo.accesibilidad` y persiste al
 *   recargar; «Restablecer» lo quita todo.
 * - Texto «máximo» a 320 px sin desplazamiento horizontal (WCAG 1.4.10) en `/` (con la franja y el pie) y en
 *   `/mis-reportes` (sesión sintética).
 * - Foco no tapado (WCAG 2.4.11, R3.5): en móvil, tabulando por `/` hasta el último enlace del pie, ningún elemento con
 *   foco queda cubierto por completo y ese enlace queda entero sobre la navegación fija inferior (`scroll-padding`).
 * - Lectura fácil: versión breve de `/como-funciona` y «Lo esencial» primero en un documento.
 * - «Escuchar esta página» con solo voces remotas: no habla y lo explica (`lector-sin-voz`).
 * axe (serias y críticas) en claro, oscuro y contraste alto.
 */

const expect = expectBase.configure({ timeout: 15_000 });
/** axe en cuatro combinaciones por pantalla (claro, oscuro y contraste alto en los dos) no cabe en los 30 s por defecto. */
test.describe.configure({ timeout: 120_000 });

/** Semilla de C3 para el peor caso de reflujo: texto máximo con contraste alto (bordes de 2 px). */
const TEXTO_MAXIMO_CONTRASTE_ALTO = { texto: 'maximo', contraste: 'alto' } as const;

const anuncios = (page: Page) => page.locator('.cdk-live-announcer-element');

/** true si el foco está dentro de un diálogo del CDK (panel u hoja). */
const focoEnDialogo = (page: Page) => page.evaluate(() => Boolean(document.activeElement?.closest('.cdk-overlay-container [role="dialog"]')));

/**
 * Desplazamiento horizontal de la página y, para diagnosticar, los elementos visibles que salen por la derecha sin un
 * contenedor que los recorte (el enlace «Ir al contenido» fuera de pantalla sale por la izquierda y no cuenta).
 */
async function desbordeHorizontal(page: Page): Promise<{ scroll: number; ancho: number; culpables: string[] }> {
  return page.evaluate(() => {
    const ancho = document.documentElement.clientWidth;
    const recortado = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        if (getComputedStyle(p).overflowX !== 'visible') return true;
      }
      return false;
    };
    const culpables: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
      const caja = el.getBoundingClientRect();
      if (caja.width < 1 || caja.height < 1 || caja.right <= ancho + 1 || recortado(el)) continue;
      const clase = typeof el.className === 'string' ? el.className.split(/\s+/)[0] : '';
      culpables.push(`${el.tagName.toLowerCase()}${el.dataset['testid'] ? `[${el.dataset['testid']}]` : ''}${clase ? `.${clase}` : ''} → ${Math.round(caja.right)} px`);
    }
    return { scroll: document.documentElement.scrollWidth, ancho, culpables: culpables.slice(0, 15) };
  });
}

async function sinDesbordeHorizontal(page: Page, momento: string): Promise<void> {
  const r = await desbordeHorizontal(page);
  expect(r.scroll, `${momento}: ancho del documento ${r.scroll} px en una ventana de ${r.ancho} px; salen: ${r.culpables.join(' | ') || '—'}`).toBeLessThanOrEqual(r.ancho);
}

// ── Panel: abrir, cerrar y foco ─────────────────────────────────────────────────────────────
test.describe('panel de ajustes de accesibilidad: apertura, foco y cierre (R3.3)', () => {
  test('escritorio: desde la cabecera; foco en el título y atrapado; Escape y «Cerrar» devuelven el foco al botón; axe tres modos con el panel abierto', async ({ page, isMobile }) => {
    test.skip(isMobile, 'La cabecera de escritorio se prueba en el proyecto escritorio');
    await sembrarDecisionPrivacidad(page);
    await page.goto('/');
    const boton = page.getByTestId('btn-accesibilidad');
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(boton).toHaveAttribute('aria-haspopup', 'dialog');
    await boton.click();

    const dialogo = page.getByRole('dialog', { name: 'Ajustes de accesibilidad' });
    await expect(dialogo).toBeVisible();
    await expect(dialogo.getByTestId('panel-accesibilidad')).toBeVisible();
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    await expect(dialogo.getByRole('heading', { name: 'Ajustes de accesibilidad' })).toBeFocused();
    for (let i = 0; i < 24; i++) {
      await page.keyboard.press('Tab');
      expect(await focoEnDialogo(page), `Tab ${i + 1}: el foco sigue en el panel`).toBe(true);
    }
    expect(await violacionesTresModos(page)).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(dialogo).toHaveCount(0);
    await expect(boton).toBeFocused();
    await expect(boton).toHaveAttribute('aria-expanded', 'false');

    await boton.click();
    await expect(dialogo).toBeVisible();
    await page.getByTestId('btn-cerrar-accesibilidad').click();
    await expect(dialogo).toHaveCount(0);
    await expect(boton).toBeFocused();

    // «Declaración de accesibilidad» cierra el panel y navega.
    await boton.click();
    await page.getByTestId('lnk-declaracion-accesibilidad').click();
    await expect(page).toHaveURL(/\/accesibilidad$/);
    await expect(dialogo).toHaveCount(0);
  });

  test('móvil: desde «Más» como hoja inferior; Escape lo cierra y el foco vuelve a «Más»', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'La hoja «Más» es de la navegación móvil');
    await sembrarDecisionPrivacidad(page);
    await page.goto('/');
    const mas = page.getByTestId('nav-mas');
    await mas.click();
    await expect(page.getByTestId('hoja-mas')).toBeVisible();
    await page.getByTestId('mas-ajustes-accesibilidad').click();
    await expect(page.getByTestId('hoja-mas')).toHaveCount(0);

    const dialogo = page.getByRole('dialog', { name: 'Ajustes de accesibilidad' });
    await expect(dialogo).toBeVisible();
    const panel = dialogo.getByTestId('panel-accesibilidad');
    const caja = await panel.boundingBox();
    const vista = page.viewportSize();
    expect(caja && vista ? Math.abs(caja.y + caja.height - vista.height) : Number.NaN, 'anclado abajo').toBeLessThanOrEqual(2);
    await expect(dialogo.getByRole('heading', { name: 'Ajustes de accesibilidad' })).toBeFocused();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await focoEnDialogo(page), `Tab ${i + 1}: el foco sigue en el panel`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialogo).toHaveCount(0);
    await expect(mas).toBeFocused();
  });
});

// ── Controles: atributos, anuncios y persistencia ───────────────────────────────────────────
test.describe('controles del panel: data-* en <html>, anuncio y persistencia (R3.2, R3.4-R3.6)', () => {
  test('/accesibilidad: cada control fija su atributo y se anuncia; todo persiste al recargar; «Restablecer» lo quita; axe tres modos', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.goto('/accesibilidad');
    await expect(page.getByTestId('pantalla-accesibilidad')).toBeVisible();
    const panel = page.getByTestId('ajustes-accesibilidad');
    const html = page.locator('html');
    for (const atributo of ['data-texto', 'data-contraste', 'data-espaciado', 'data-enlaces', 'data-movimiento', 'data-lectura-facil']) {
      await expect(html, `${atributo} sin preferencias`).not.toHaveAttribute(atributo, /.+/);
    }
    expect(await violacionesTresModos(page)).toEqual([]);

    await panel.getByTestId('opcion-texto-maximo').check();
    await expect(html).toHaveAttribute('data-texto', 'maximo');
    await expect(anuncios(page)).toContainText('Tamaño del texto: máximo.');

    for (const [control, atributo, valor, anuncio] of [
      ['chk-contraste', 'data-contraste', 'alto', 'Contraste alto activado.'],
      ['chk-espaciado', 'data-espaciado', 'amplio', 'Espaciado de lectura activado.'],
      ['chk-enlaces', 'data-enlaces', 'subrayados', 'Enlaces subrayados.'],
      ['chk-movimiento', 'data-movimiento', 'reducido', 'Movimiento reducido.'],
      ['chk-lectura-facil', 'data-lectura-facil', 'si', 'Lectura fácil activada.'],
    ] as const) {
      await panel.getByTestId(control).check();
      await expect(html, control).toHaveAttribute(atributo, valor);
      await expect(anuncios(page), control).toContainText(anuncio);
    }
    await panel.getByTestId('opcion-voz-lenta').check();
    await expect(anuncios(page)).toContainText('Velocidad de la voz: lenta.');

    const esperado = {
      esquema: 1,
      texto: 'maximo',
      contraste: 'alto',
      espaciado: 'amplio',
      enlaces: 'subrayados',
      movimiento: 'reducido',
      lectura_facil: true,
      voz: { velocidad: 0.75 },
    };
    expect(JSON.parse((await page.evaluate((k) => localStorage.getItem(k), CLAVE_ACCESIBILIDAD)) ?? 'null')).toEqual(esperado);

    await page.reload();
    await expect(page.getByTestId('pantalla-accesibilidad')).toBeVisible();
    for (const [atributo, valor] of [
      ['data-texto', 'maximo'],
      ['data-contraste', 'alto'],
      ['data-espaciado', 'amplio'],
      ['data-enlaces', 'subrayados'],
      ['data-movimiento', 'reducido'],
      ['data-lectura-facil', 'si'],
    ] as const) {
      await expect(html, `${atributo} tras recargar`).toHaveAttribute(atributo, valor);
    }
    await expect(panel.getByTestId('opcion-texto-maximo')).toBeChecked();
    await expect(panel.getByTestId('chk-contraste')).toBeChecked();
    await expect(panel.getByTestId('chk-lectura-facil')).toBeChecked();
    await expect(panel.getByTestId('opcion-voz-lenta')).toBeChecked();
    // Con todas las preferencias aplicadas la página sigue sin violaciones serias.
    expect(await violacionesTresModos(page)).toEqual([]);

    await panel.getByTestId('opcion-tema-oscuro').check();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('qtpillo.tema'))).toBe('oscuro');

    await panel.getByTestId('btn-restablecer-accesibilidad').click();
    await expect(anuncios(page)).toContainText('Restablecimos los ajustes iniciales.');
    for (const atributo of ['data-texto', 'data-contraste', 'data-espaciado', 'data-enlaces', 'data-movimiento', 'data-lectura-facil', 'data-theme']) {
      await expect(html, `${atributo} tras restablecer`).not.toHaveAttribute(atributo, /.+/);
    }
    expect(await page.evaluate((k) => [localStorage.getItem(k), localStorage.getItem('qtpillo.tema')], CLAVE_ACCESIBILIDAD)).toEqual([null, null]);
  });
});

// ── Reflujo a 320 px con texto máximo ───────────────────────────────────────────────────────
test.describe('texto «máximo» a 320 px sin desplazamiento horizontal (WCAG 1.4.10, R3.5)', () => {
  test.use({ viewport: { width: 320, height: 720 } });
  test.skip(({ isMobile }) => !isMobile, 'El reflujo a 320 px se prueba en el proyecto móvil');

  test('/ con la franja de privacidad, la portada completa y el pie desplegado', async ({ page }) => {
    await sembrarAccesibilidad(page, TEXTO_MAXIMO_CONTRASTE_ALTO);
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-texto', 'maximo');
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await sinDesbordeHorizontal(page, 'portada con la franja');

    await pintarPie(page);
    await expect(page.getByTestId('pie-portal')).toHaveAttribute('data-disposicion', 'plegable');
    for (const seccion of ['responsable', 'canales', 'politicas', 'interes']) {
      await page.getByTestId(`pie-seccion-${seccion}`).locator('summary').click();
    }
    await sinDesbordeHorizontal(page, 'pie con sus cuatro secciones abiertas');
  });

  test('B1 /mis-reportes con sesión sintética, siete reportes y el pie', async ({ page }) => {
    test.skip(!CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');
    await interceptarPortal(page, { perfil: 'con_correo', filas: historialSintetico() });
    await inyectarSesion(page, 'con_correo');
    await sembrarDecisionPrivacidad(page);
    await sembrarAccesibilidad(page, TEXTO_MAXIMO_CONTRASTE_ALTO);
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('item-reporte')).toHaveCount(7);
    await sinDesbordeHorizontal(page, 'historial');
    await pintarPie(page);
    await sinDesbordeHorizontal(page, 'historial con el pie');
    const dom = await volcarDom(page);
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    expect(dom).not.toMatch(PORCENTAJE);
  });
});

// ── Foco no tapado por la navegación fija del móvil ─────────────────────────────────────────
/** El elemento con foco: su caja, si es parte de una barra fija y cuántos puntos de una rejilla 3 × 3 le pertenecen. */
interface FocoMedido {
  readonly descripcion: string;
  readonly ultimo: boolean;
  readonly enBarra: boolean;
  readonly arriba: number;
  readonly abajo: number;
  readonly puntosVisibles: number;
  readonly navegacionDesde: number;
}

/**
 * Mide el foco tras dos cuadros (el desplazamiento que provoca el foco ya se aplicó). Un punto de la rejilla es visible
 * si `elementFromPoint` devuelve el propio elemento o algo suyo: así cuenta lo que realmente queda encima (navegación,
 * cabecera o cualquier capa), con su orden de apilamiento.
 */
async function medirFoco(page: Page): Promise<FocoMedido | null> {
  return page.evaluate(async () => {
    await new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok())));
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const caja = el.getBoundingClientRect();
    let visibles = 0;
    for (const fx of [0.1, 0.5, 0.9]) {
      for (const fy of [0.1, 0.5, 0.9]) {
        const x = caja.left + caja.width * fx;
        const y = caja.top + caja.height * fy;
        if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
        const encima = document.elementFromPoint(x, y);
        if (encima && (encima === el || el.contains(encima))) visibles++;
      }
    }
    const texto = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 32);
    return {
      descripcion: `${el.tagName.toLowerCase()}${el.dataset['testid'] ? `[${el.dataset['testid']}]` : ''} «${texto}»`,
      ultimo: el.hasAttribute('data-e2e-ultimo-del-pie'),
      enBarra: Boolean(el.closest('nav.nav-movil, header.cabecera')),
      arriba: caja.top,
      abajo: caja.bottom,
      puntosVisibles: visibles,
      navegacionDesde: document.querySelector('nav.nav-movil')?.getBoundingClientRect().top ?? window.innerHeight,
    };
  });
}

test.describe('foco no tapado por la navegación fija del móvil (WCAG 2.4.11, R3.5)', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test.skip(({ isMobile }) => !isMobile, 'La navegación fija inferior es de la interfaz móvil');

  test('/ tabulando hasta el último enlace del pie: ningún foco queda tapado y ese enlace queda entero sobre la navegación fija', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.goto('/');
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await pintarPie(page);
    // El último enlace del pie que se puede enfocar (con las secciones plegadas, el del operador tecnológico).
    const ultimo = await page.evaluate(() => {
      const enlaces = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="pie-portal"] a[href]')).filter((a) => a.checkVisibility());
      const final = enlaces.at(-1);
      final?.setAttribute('data-e2e-ultimo-del-pie', '');
      return final?.dataset['testid'] ?? null;
    });
    expect(ultimo, 'el pie tiene un último enlace visible').not.toBeNull();
    await page.evaluate(() => window.scrollTo(0, 0));

    const tapados: string[] = [];
    let final: FocoMedido | null = null;
    for (let i = 0; i < 200 && !final; i++) {
      await page.keyboard.press('Tab');
      const foco = await medirFoco(page);
      if (!foco) continue;
      if (!foco.enBarra && foco.puntosVisibles === 0) {
        tapados.push(`${foco.descripcion}: caja ${Math.round(foco.arriba)}-${Math.round(foco.abajo)} px, navegación desde ${Math.round(foco.navegacionDesde)} px`);
      }
      if (foco.ultimo) final = foco;
    }
    expect(final, `el Tab llega a ${ultimo}`).not.toBeNull();
    expect(tapados, 'ningún elemento con foco queda cubierto por completo').toEqual([]);

    const caja = await page.locator('[data-e2e-ultimo-del-pie]').boundingBox();
    const navegacion = await page.locator('nav.nav-movil').boundingBox();
    const borde = (caja?.y ?? Number.NaN) + (caja?.height ?? Number.NaN);
    test.info().annotations.push({
      type: 'foco sobre la navegación fija',
      description: `${ultimo}: borde inferior en ${borde.toFixed(1)} px; la navegación empieza en ${navegacion?.y.toFixed(1)} px (ventana de 844 px)`,
    });
    expect(borde, `${ultimo} termina sobre la navegación fija`).toBeLessThanOrEqual((navegacion?.y ?? Number.NaN) + 0.5);
    expect(final?.puntosVisibles, `${ultimo} se ve entero: nada lo cubre`).toBe(9);
  });
});

// ── Lectura fácil ───────────────────────────────────────────────────────────────────────────
test.describe('lectura fácil (R3.6)', () => {
  test('/como-funciona: versión breve con «Ver la guía completa»; sin la preferencia, la guía completa; axe tres modos', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.goto('/como-funciona');
    const guia = page.getByTestId('pantalla-como-funciona');
    await expect(guia).toHaveAttribute('data-version', 'completa');
    await expect(page.getByTestId('btn-guia-completa')).toHaveCount(0);
    await expect(page.getByTestId('guia-estados')).toBeVisible();
    await expect(page.locator('[data-testid^="guia-paso-"]')).toHaveCount(7);
    expect(await violacionesTresModos(page)).toEqual([]);

    await sembrarAccesibilidad(page, { lectura_facil: true });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-lectura-facil', 'si');
    await expect(guia).toHaveAttribute('data-version', 'breve');
    await expect(page.getByTestId('guia-esencial')).toBeVisible();
    await expect(page.getByTestId('guia-estados')).toHaveCount(0);
    await expect(page.locator('[data-testid^="guia-paso-"]')).toHaveCount(7);
    const alternar = page.getByTestId('btn-guia-completa');
    await expect(alternar).toHaveText('Ver la guía completa');
    await expect(alternar).toHaveAttribute('aria-expanded', 'false');
    expect(await violacionesTresModos(page)).toEqual([]);

    await alternar.click();
    await expect(guia).toHaveAttribute('data-version', 'completa');
    await expect(page.getByTestId('guia-estados')).toBeVisible();
    await expect(alternar).toHaveText('Ver solo la versión breve');
    await expect(alternar).toHaveAttribute('aria-expanded', 'true');
    expect(await volcarDom(page)).not.toMatch(VOCABULARIO_MOTOR);
  });

  test('un documento empieza por «Lo esencial», destacado, sin cambiar el orden del DOM', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.goto('/terminos');
    const esencial = page.getByTestId('documento-esencial');
    const version = page.getByTestId('documento-version');
    await expect(esencial).toBeVisible();
    const sinPreferencia = { esencial: (await esencial.boundingBox())?.y ?? 0, version: (await version.boundingBox())?.y ?? 0 };
    expect(sinPreferencia.esencial, 'sin lectura fácil, primero la ficha del documento').toBeGreaterThan(sinPreferencia.version);

    await sembrarAccesibilidad(page, { lectura_facil: true });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-lectura-facil', 'si');
    await expect(esencial).toBeVisible();
    const conPreferencia = { esencial: (await esencial.boundingBox())?.y ?? 0, version: (await version.boundingBox())?.y ?? 0 };
    expect(conPreferencia.esencial, 'con lectura fácil, «Lo esencial» va primero').toBeLessThan(conPreferencia.version);
    expect(await esencial.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('2px');
    // El orden del DOM no cambia: lo que lee un lector de pantalla es el mismo documento.
    const orden = await page.getByTestId('documento-legal').evaluate((doc) => Array.from(doc.children).map((c) => c.getAttribute('data-testid') ?? c.className));
    expect(orden.indexOf('documento-esencial')).toBeGreaterThan(0);
  });
});

// ── Lectura en voz ──────────────────────────────────────────────────────────────────────────
test.describe('«Escuchar esta página» sin voz local en español (R3.8)', () => {
  test('con solo voces remotas no habla, lo explica con la alternativa y no pinta la barra del lector', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await page.addInitScript(() => {
      const w = window as unknown as { __qxHablado: number };
      w.__qxHablado = 0;
      const voces = [
        { name: 'Voz remota en español', lang: 'es-CO', localService: false, default: true, voiceURI: 'remota-es' },
        { name: 'Remote English voice', lang: 'en-US', localService: false, default: false, voiceURI: 'remota-en' },
      ];
      const sintesis = {
        speaking: false,
        pending: false,
        paused: false,
        onvoiceschanged: null,
        getVoices: () => voces,
        speak: () => {
          w.__qxHablado += 1;
        },
        cancel: () => undefined,
        pause: () => undefined,
        resume: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => true,
      };
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => sintesis });
    });
    await page.goto('/accesibilidad');
    const panel = page.getByTestId('ajustes-accesibilidad');
    await panel.getByTestId('btn-escuchar-pagina').click();
    const aviso = panel.getByTestId('lector-sin-voz');
    await expect(aviso).toBeVisible();
    await expect(aviso).toHaveAttribute('role', 'status');
    await expect(aviso).toContainText('Tu dispositivo no tiene una voz en español que funcione sin internet.');
    await expect(aviso).toContainText('TalkBack en Android o VoiceOver en iPhone');
    expect(await page.evaluate(() => (window as unknown as { __qxHablado: number }).__qxHablado), 'ninguna llamada a speak()').toBe(0);
    await expect(page.locator('qx-barra-lector')).toHaveCount(0);
    await expect(page.locator('[data-leyendo]')).toHaveCount(0);
  });
});
