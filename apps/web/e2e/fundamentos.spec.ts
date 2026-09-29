import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { expect as expectBase, test, type Page } from '@playwright/test';

import { VERIFICACION_INTEGRA } from '../src/app/funcionalidades/verificacion/verificacion.fixtures';

/**
 * E1 — fundamentos que axe no mide: manifest §6.3, tipografía (Lato 400/700, mono en hashes, 16 px),
 * objetivo táctil de 44 px en la PWA y /verificar (diseno-marca §8 y §11), foco visible, movimiento
 * reducido y colores solo desde tokens --qx-*. Sin sesión: las rutas elegidas no crean sesión anónima
 * y /verificar/:expediente responde con un fixture sintético interceptado.
 */

const expect = expectBase.configure({ timeout: 15_000 });
const RAIZ_WEB = process.cwd();
/** Rutas sin sesión: las de la PWA, `/verificar` y las institucionales y legales de la interfaz ciudadana. */
const RUTAS_PUBLICAS = [
  '/',
  '/infracciones',
  '/infracciones/pico-y-placa',
  '/infracciones/transparencia',
  '/verificar',
  '/privacidad',
  '/privacidad/politica',
  '/terminos',
  '/derechos-de-autor',
  '/accesibilidad',
  '/como-funciona',
  '/transparencia',
  '/contacto',
  '/mapa-del-sitio',
  '/ingresar',
  '/crear-cuenta',
  '/recuperar-contrasena',
];
/**
 * Rutas donde se recorre el foco con Tab: la portada y las nuevas con formularios, documentos y listas de enlaces. Sin
 * decisión de privacidad sembrada: la franja y sus dos botones también se recorren.
 */
const RUTAS_FOCO = ['/', '/privacidad', '/terminos', '/accesibilidad', '/contacto', '/ingresar', '/crear-cuenta'];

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

const web = leerEnv(resolve(RAIZ_WEB, '.env'));
const configurado = Boolean(web['PUBLIC_SUPABASE_URL'] && web['PUBLIC_SUPABASE_ANON_KEY']);

function archivos(directorio: string): string[] {
  return readdirSync(directorio).flatMap((nombre) => {
    const ruta = join(directorio, nombre);
    return statSync(ruta).isDirectory() ? archivos(ruta) : [ruta];
  });
}

async function esperarCarga(page: Page, ruta: string): Promise<void> {
  await page.goto(ruta, { waitUntil: 'networkidle' });
  // `networkidle` no garantiza que la pantalla lazy ya esté pintada: con muchos workers sobre `ng serve`,
  // <main> puede seguir vacío. Se espera a que la ruta pinte su título antes de medir.
  await expect(page.locator('main h1').first()).toBeAttached();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

/** Objetivos interactivos visibles por debajo de 44 × 44 px. */
async function objetivosPequenos(page: Page): Promise<{ pequenos: string[]; enLinea: string[]; fueraDePantalla: string[] }> {
  return page.evaluate(() => {
    const MINIMO = 44 - 0.5;
    const selector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="tab"], [role="switch"], [role="button"]';
    const pequenos: string[] = [];
    const enLinea: string[] = [];
    const fueraDePantalla: string[] = [];
    const describir = (el: HTMLElement, caja: DOMRect) =>
      `${el.tagName.toLowerCase()}${el.dataset['testid'] ? `[${el.dataset['testid']}]` : ''} «${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 32)}» ${Math.round(caja.width)}×${Math.round(caja.height)}`;
    const normalizar = (texto: string | null) => (texto ?? '').replace(/\s+/g, ' ').trim();
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
      const estilo = getComputedStyle(el);
      if (estilo.display === 'none' || estilo.visibility === 'hidden') continue;
      let caja = el.getBoundingClientRect();
      // Casillas y radios: el objetivo táctil es su <label>.
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        const etiqueta = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`) : null);
        if (etiqueta) caja = etiqueta.getBoundingClientRect();
      }
      // Elementos visualmente ocultos (enlace «Ir al contenido» sin foco, textos para lector de pantalla).
      if (caja.width <= 1 || caja.height <= 1) continue;
      // Fuera de la pantalla hasta recibir foco (enlace «Ir al contenido», left: -999px): no se puede tocar.
      // Es un atajo de teclado; se lista aparte (anotación) y no se mide como objetivo táctil.
      if (caja.right <= 0 || caja.bottom <= 0) {
        fueraDePantalla.push(describir(el, caja));
        continue;
      }
      // Excepción «en línea» de WCAG 2.5.8: un enlace dentro de una frase se mide con la línea de texto. Es frase el
      // párrafo, elemento de lista, definición o celda con más texto que el propio enlace (p. ej. «Normas: [Ley 1581 de
      // 2012], [Decreto 1377 de 2013]»). Un bloque que es solo el enlace, aunque sea un párrafo, no es una frase: el
      // enlace se mide. Los exceptuados se listan aparte (anotación) para revisarlos.
      if (el.tagName === 'A' && estilo.display === 'inline') {
        const bloque = el.closest('p, li, dd, td');
        if (bloque && normalizar(bloque.textContent).length > normalizar(el.textContent).length) {
          enLinea.push(describir(el, caja));
          continue;
        }
      }
      if (caja.width < MINIMO || caja.height < MINIMO) pequenos.push(describir(el, caja));
    }
    return { pequenos, enLinea, fueraDePantalla };
  });
}

/** Duración máxima (s) de transiciones y animaciones calculadas en la página. */
async function duracionMaxima(page: Page): Promise<number> {
  return page.evaluate(() => {
    const segundos = (valor: string) => {
      const v = valor.trim();
      return v.endsWith('ms') ? Number.parseFloat(v) / 1000 : Number.parseFloat(v);
    };
    let maximo = 0;
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const estilo = getComputedStyle(el);
      for (const valor of [...estilo.transitionDuration.split(','), ...estilo.animationDuration.split(',')]) {
        const s = segundos(valor);
        if (Number.isFinite(s) && s > maximo) maximo = s;
      }
    }
    return maximo;
  });
}

test.describe('fundamentos: manifest y documento (E1)', () => {
  test('el manifest enlazado es el de diseno-marca §6.3, en es-CO, y sus íconos existen con su tamaño', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es-CO');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#211C33');
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(href).toBe('manifest.webmanifest');

    const respuesta = await request.get(`/${href}`);
    expect(respuesta.ok()).toBe(true);
    const manifest = (await respuesta.json()) as Record<string, unknown> & { icons: { src: string; sizes: string; type: string; purpose?: string }[] };
    expect(manifest).toMatchObject({
      name: 'QTPillo — Foto-detección ciudadana',
      short_name: 'QTPillo',
      description: 'Reporta una infracción de tránsito con evidencia verificable.',
      lang: 'es-CO',
      start_url: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#211C33',
      theme_color: '#211C33',
    });
    expect(manifest.icons).toEqual([
      { src: '/icons/isologo-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/isologo-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/isologo-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ]);
    for (const icono of manifest.icons) {
      const png = await request.get(icono.src);
      expect(png.ok(), icono.src).toBe(true);
      const bytes = await png.body();
      expect(bytes.subarray(1, 4).toString('ascii'), icono.src).toBe('PNG');
      expect(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icono.src).toBe(icono.sizes);
    }
  });
});

test.describe('fundamentos: tipografía (E1)', () => {
  test('Lato como familia base a 16 px, títulos en 700, cuerpo en 400 y ningún otro peso en las pantallas públicas', async ({ page }) => {
    for (const ruta of ['/', '/infracciones', '/verificar']) {
      await esperarCarga(page, ruta);
      const medida = await page.evaluate(() => {
        const html = getComputedStyle(document.documentElement);
        const h1 = document.querySelector('h1');
        // Texto de cuerpo: el párrafo visible más largo de <main> (los antetítulos cortos pueden ir en 700).
        const parrafos = Array.from(document.querySelectorAll<HTMLElement>('main p')).filter((el) => el.getClientRects().length);
        const p = parrafos.sort((a, b) => (b.textContent ?? '').length - (a.textContent ?? '').length)[0] ?? null;
        const pesos = new Set<string>();
        let minimo = Number.POSITIVE_INFINITY;
        for (const el of Array.from(document.querySelectorAll<HTMLElement>('body *'))) {
          const tieneTexto = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim());
          const caja = el.getBoundingClientRect();
          // Solo texto visible: se descartan los textos para lector de pantalla (1 × 1 px) y lo que está fuera de la pantalla.
          if (!tieneTexto || !el.getClientRects().length || caja.width <= 1 || caja.height <= 1 || caja.right <= 0) continue;
          const estilo = getComputedStyle(el);
          pesos.add(estilo.fontWeight);
          minimo = Math.min(minimo, Number.parseFloat(estilo.fontSize));
        }
        return {
          familia: html.fontFamily,
          tamano: html.fontSize,
          h1: h1 ? getComputedStyle(h1).fontWeight : null,
          p: p ? { peso: getComputedStyle(p).fontWeight, tamano: getComputedStyle(p).fontSize } : null,
          pesos: [...pesos].sort(),
          minimo,
        };
      });
      expect(medida.familia.split(',')[0]?.replace(/["']/g, '').trim(), ruta).toBe('Lato');
      expect(medida.tamano, ruta).toBe('16px');
      expect(medida.h1, ruta).toBe('700');
      expect(medida.p?.peso, ruta).toBe('400');
      // diseno-marca §4.2: cuerpo 16 px, «pequeño» 14 px y «micro» 12 px; los 16 px de mínimo rigen para los
      // campos de formulario (prueba siguiente). Ningún texto visible baja de la escala.
      expect(medida.minimo, ruta).toBeGreaterThanOrEqual(12);
      expect(medida.pesos.filter((peso) => peso !== '400' && peso !== '700'), ruta).toEqual([]);
    }
  });

  test('los campos de formulario no bajan de 16 px (sin zoom automático en iOS)', async ({ page }) => {
    await esperarCarga(page, '/infracciones/pico-y-placa');
    const tamanos = await page.locator('input:visible, select:visible, textarea:visible').evaluateAll((els) =>
      els.map((el) => `${(el as HTMLElement).dataset['testid'] ?? el.tagName} ${getComputedStyle(el).fontSize}`),
    );
    expect(tamanos.length).toBeGreaterThan(0);
    expect(tamanos.filter((t) => Number.parseFloat(t.split(' ').pop() ?? '0') < 16)).toEqual([]);
  });

  test('los hashes y números de expediente del documento de verificación van en mono', async ({ page }) => {
    test.skip(!configurado, 'Falta apps/web/.env: sin entorno la app muestra «no disponible» antes de consultar');
    await page.route('**/rest/v1/rpc/verificar_expediente', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(VERIFICACION_INTEGRA) }),
    );
    await page.goto('/verificar/QTP-2026-000342');
    await expect(page.getByTestId('resultado-integridad')).toBeVisible();
    const familias = await page.getByTestId('hash-valor').evaluateAll((els) => els.map((el) => getComputedStyle(el).fontFamily));
    expect(familias.length).toBeGreaterThanOrEqual(6);
    for (const familia of familias) expect(familia.split(',')[0]?.replace(/["']/g, '').trim()).toBe('JetBrains Mono');
  });
});

test.describe('fundamentos: tipografía del propio origen (D3)', () => {
  test('Lato 400/700 cargada desde este servidor en woff2 (@fontsource); ninguna fuente ni hoja de estilo de terceros', async ({ page }) => {
    const fuentes: { url: string; estado: number }[] = [];
    const externas: string[] = [];
    page.on('response', (r) => {
      if (r.request().resourceType() === 'font') fuentes.push({ url: r.url(), estado: r.status() });
    });
    page.on('request', (r) => {
      if (/(^|\.)fonts\.(googleapis|gstatic)\.com$/.test(new URL(r.url()).hostname)) externas.push(r.url());
    });
    await esperarCarga(page, '/');
    const pesos = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.family.replace(/["']/g, '') === 'Lato' && f.status === 'loaded').map((f) => f.weight);
    });
    expect(new Set(pesos)).toEqual(new Set(['400', '700']));
    expect(externas, 'ninguna petición a Google Fonts').toEqual([]);
    const origen = new URL(page.url()).origin;
    expect(fuentes.length).toBeGreaterThan(0);
    for (const fuente of fuentes) {
      expect(new URL(fuente.url).origin, fuente.url).toBe(origen);
      expect(fuente.url, 'woff2: los navegadores con woff2 no piden el respaldo .woff').toMatch(/\.woff2(\?|$)/);
      expect(fuente.estado, fuente.url).toBe(200);
    }
    const hojas = await page.evaluate(() => [...document.styleSheets].map((s) => s.href).filter((h): h is string => Boolean(h)));
    for (const hoja of hojas) expect(new URL(hoja).origin, hoja).toBe(origen);
  });
});

test.describe('fundamentos: barra de navegación móvil a 320 px (R1.3)', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test.skip(({ isMobile }) => !isMobile, 'La barra inferior es de la interfaz móvil');

  test('cuatro enlaces y «Más»: cinco controles de al menos 44 × 44 px dentro de la pantalla y sin solaparse', async ({ page }) => {
    await esperarCarga(page, '/');
    const barra = page.locator('nav.nav-movil');
    await expect(barra.getByTestId('nav-mas')).toBeVisible();
    const controles = await barra.locator('li > a, li button').evaluateAll((els) =>
      els.map((el) => {
        const caja = el.getBoundingClientRect();
        return { nombre: (el.textContent ?? '').trim(), izquierda: caja.left, derecha: caja.right, ancho: caja.width, alto: caja.height };
      }),
    );
    expect(controles.map((c) => c.nombre)).toEqual(['Inicio', 'Reportar', 'Mis reportes', 'Infracciones', 'Más']);
    for (const c of controles) {
      expect(c.ancho, `${c.nombre}: ancho`).toBeGreaterThanOrEqual(43.5);
      expect(c.alto, `${c.nombre}: alto`).toBeGreaterThanOrEqual(43.5);
      expect(c.izquierda, `${c.nombre}: dentro de la pantalla`).toBeGreaterThanOrEqual(0);
      expect(c.derecha, `${c.nombre}: dentro de la pantalla`).toBeLessThanOrEqual(320);
    }
    for (let i = 1; i < controles.length; i++) {
      expect(controles[i]!.izquierda, `${controles[i]!.nombre} no se monta sobre ${controles[i - 1]!.nombre}`).toBeGreaterThanOrEqual(controles[i - 1]!.derecha - 0.5);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});

test.describe('fundamentos: objetivo táctil de 44 px en la PWA y /verificar (E1)', () => {
  for (const ruta of RUTAS_PUBLICAS) {
    test(`${ruta}: todo control interactivo mide al menos 44 × 44 px`, async ({ page }) => {
      await esperarCarga(page, ruta);
      const { pequenos, enLinea, fueraDePantalla } = await objetivosPequenos(page);
      if (enLinea.length) test.info().annotations.push({ type: 'enlaces en línea (WCAG 2.5.8)', description: enLinea.join(' | ') });
      if (fueraDePantalla.length) test.info().annotations.push({ type: 'fuera de pantalla hasta recibir foco', description: fueraDePantalla.join(' | ') });
      expect(pequenos).toEqual([]);
    });
  }
});

test.describe('fundamentos: foco y movimiento (E1)', () => {
  for (const ruta of RUTAS_FOCO) {
    test(`${ruta}: el foco de teclado siempre es visible con el anillo --qx-focus-ring`, async ({ page }, info) => {
      test.skip(info.project.name !== 'escritorio', 'La navegación con Tab se prueba en escritorio');
      await esperarCarga(page, ruta);
      const sinAnillo: string[] = [];
      let recorridos = 0;
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press('Tab');
        const foco = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const estilo = getComputedStyle(el);
          const anillo = /0px 0px 0px 3px/.test(estilo.boxShadow);
          const contorno = estilo.outlineStyle !== 'none' && Number.parseFloat(estilo.outlineWidth) >= 2;
          return { visible: el.matches(':focus-visible') && (anillo || contorno), nombre: `${el.tagName.toLowerCase()} ${el.dataset['testid'] ?? ''} «${(el.textContent ?? '').trim().slice(0, 24)}»` };
        });
        if (!foco) continue;
        recorridos++;
        if (!foco.visible) sinAnillo.push(foco.nombre);
      }
      expect(recorridos).toBeGreaterThanOrEqual(8);
      expect(sinAnillo).toEqual([]);
    });
  }

  test.describe('sin preferencia de movimiento', () => {
    test.use({ reducedMotion: 'no-preference' });
    test('la portada tiene transiciones o animaciones (control de la prueba siguiente)', async ({ page }) => {
      await esperarCarga(page, '/');
      expect(await duracionMaxima(page)).toBeGreaterThan(0.05);
    });
  });

  test.describe('con prefers-reduced-motion', () => {
    test.use({ reducedMotion: 'reduce' });
    for (const ruta of ['/', '/infracciones', '/verificar']) {
      test(`${ruta}: ninguna transición ni animación dura más de 1 ms`, async ({ page }) => {
        await esperarCarga(page, ruta);
        expect(await duracionMaxima(page)).toBeLessThanOrEqual(0.001);
      });
    }
  });
});

test.describe('fundamentos: tokens --qx-* en el código (E1, estático)', () => {
  const COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\bhwb\(/;

  test('los componentes no declaran colores literales: todo color sale de un token --qx-*', () => {
    const fuentes = archivos(join(RAIZ_WEB, 'src', 'app')).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts') && !f.endsWith('.fixtures.ts'));
    expect(fuentes.length).toBeGreaterThan(50);
    const hallazgos: string[] = [];
    for (const archivo of fuentes) {
      readFileSync(archivo, 'utf8')
        .split(/\r?\n/)
        .forEach((linea, i) => {
          if (COLOR.test(linea)) hallazgos.push(`${relative(RAIZ_WEB, archivo)}:${i + 1}: ${linea.trim()}`);
        });
    }
    // styles.css: un literal de color solo puede estar en la definición de un token.
    readFileSync(join(RAIZ_WEB, 'src', 'styles.css'), 'utf8')
      .split(/\r?\n/)
      .forEach((linea, i) => {
        if (COLOR.test(linea) && !/^\s*--[a-z0-9-]+\s*:/.test(linea)) hallazgos.push(`src/styles.css:${i + 1}: ${linea.trim()}`);
      });
    expect(hallazgos).toEqual([]);
  });

  test('familias y pesos tipográficos salen de tokens (Lato 400/700 y mono)', () => {
    const fuentes = [
      ...archivos(join(RAIZ_WEB, 'src', 'app')).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')),
      join(RAIZ_WEB, 'src', 'styles.css'),
    ];
    const hallazgos: string[] = [];
    for (const archivo of fuentes) {
      readFileSync(archivo, 'utf8')
        .split(/\r?\n/)
        .forEach((linea, i) => {
          const familia = /font-family:(?!\s*(?:var\(--qx-font|inherit))/.test(linea);
          const peso = /font-weight:(?!\s*(?:var\(--qx-weight-|inherit))/.test(linea);
          if (familia || peso) hallazgos.push(`${relative(RAIZ_WEB, archivo)}:${i + 1}: ${linea.trim()}`);
        });
    }
    expect(hallazgos).toEqual([]);
    const tokens = readFileSync(join(RAIZ_WEB, 'src', 'styles', 'tokens.css'), 'utf8');
    expect(tokens).toMatch(/--qx-font:\s*'Lato'/);
    expect(tokens).toMatch(/--qx-font-mono:\s*'JetBrains Mono'/);
    const pesos = [...tokens.matchAll(/--qx-weight-[a-z]+:\s*(\d+)/g)].map((m) => m[1]);
    expect(new Set(pesos)).toEqual(new Set(['400', '700']));
  });
});
