import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';
import type { DetallePublicado } from '@contratos/generated/ts/detalle_territorial.v1';

import { emularEsquema } from './fixtures/esquema';
import {
  GEOJSON_COMUNAS,
  agregadosRaizOculta,
  agregadosSinteticos,
  claveSesion,
  detalleSintetico,
  escenarioBarriosDensos,
  interceptarTerritorial,
  sesionSintetica,
  type Args,
} from './fixtures/mapa-territorial';

/**
 * MT-52, MT-60 a MT-71, MT-80 y DA-97 — mapa territorial (`/backoffice/mapa`) SIN datos reales y SIN iniciar sesión: la
 * sesión del validador se inyecta en localStorage con un JWT sintético y las cuatro RPC (`territorios_geojson`,
 * `mapa_territorial_reportes`, `resumen_territorial_reportes`, `detalle_territorial_reportes`) y el catálogo se responden
 * con los fixtures sintéticos de `fixtures/mapa-territorial.ts`. Comprueba la vista única (un enlace viejo con
 * `?vista=celdas` abre el mapa y pierde el parámetro), los orígenes (solo reales por defecto, insignia de origen y aviso
 * de mezcla en mapa, KPIs, tabla, detalle y tarjetas, nunca cero orígenes), la lectura estratégica (tarjetas, selección
 * desde un top y error del resumen aislado), el estado en la URL y su restauración, el detalle al hacer clic en una
 * región, lo no publicado con trama y nunca como 0, «Ver barrios y veredas» con migas, los rótulos de todos los
 * territorios sin solaparse (más al acercar), el CSV con metadatos y licencias, los errores MAPT-*, axe en claro y oscuro
 * y el ancho de 390 px. Ningún texto habla de privacidad. Nada viaja a hosts distintos de `self` y `*.supabase.co`, y
 * nada escribe.
 */

const expect = expectBase.configure({ timeout: 20_000 });
// Con un build de producción el service worker de Angular responde toda petición desde su propio contexto y
// `page.route` deja de verla: bloquearlo mantiene todo interceptado (con `ng serve` no hay service worker).
test.use({ serviceWorkers: 'block' });
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
/** Único host externo permitido: el proyecto Supabase (sin teselas ni mapa base: DA-15). */
const HOSTS_PERMITIDOS = /(^|\.)supabase\.co$/;
const AVISO_MEZCLA = 'Mezcla de orígenes: no son métricas oficiales';
const LUGARES_INSIGNIA = ['mapa', 'kpis', 'tabla'] as const;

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

const parametro = (page: Page, nombre: string): string | null => new URL(page.url()).searchParams.get(nombre);

/** El mapa dibujado con la respuesta y la geometría del mismo alcance: su resumen accesible nombra los n territorios. */
async function esperarMapa(page: Page, territorios: number): Promise<void> {
  const mapa = page.getByTestId('mapa-territorial');
  await expect(mapa.locator('svg').first()).toBeVisible();
  // El lienzo es el único `role="img"` accesible del mapa (los íconos de las insignias son aria-hidden).
  await expect(mapa.getByRole('img', { name: /^Mapa de / })).toHaveAttribute('aria-label', new RegExp(`: ${territorios} territorios\\.`));
}

interface Caja {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Regiones del mapa (ECharts SVG): los `path` visibles de mayor área, fuera de `<defs>`, una caja por región (una región
 * oculta dibuja además su trama encima, con la misma caja).
 */
async function regiones(page: Page): Promise<Caja[]> {
  return page
    .getByTestId('mapa-territorial')
    .locator('svg path')
    .evaluateAll((nodos) => {
      const cajas = nodos
        .filter((n) => !n.closest('defs'))
        .map((n) => {
          const r = n.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        })
        .filter((c) => c.w >= 12 && c.h >= 12);
      const mayor = Math.max(0, ...cajas.map((c) => c.w * c.h));
      const unicas = new Map<string, { x: number; y: number; w: number; h: number }>();
      for (const c of cajas.filter((c) => c.w * c.h >= mayor * 0.5)) unicas.set([c.x, c.y, c.w, c.h].map(Math.round).join(','), c);
      return [...unicas.values()];
    });
}

/**
 * Las comunas sintéticas son una cuadrícula 4 × 2 (fila 0 al sur): la comuna 1 es la región de abajo a la izquierda. Se
 * pulsa lejos del centro para no caer en su rótulo.
 */
async function clicEnComuna1(page: Page): Promise<void> {
  await expect.poll(async () => (await regiones(page)).length, { message: 'las 8 comunas dibujadas' }).toBe(8);
  const cajas = await regiones(page);
  const abajo = Math.max(...cajas.map((c) => c.y));
  const fila = cajas.filter((c) => c.y >= abajo - 2);
  const comuna1 = fila.reduce((a, b) => (b.x < a.x ? b : a));
  await page.mouse.click(comuna1.x + comuna1.w * 0.2, comuna1.y + comuna1.h * 0.8);
}

function higiene(registro: Awaited<ReturnType<typeof interceptarTerritorial>>, errores: string[]): void {
  expect(registro.escrituras, 'escrituras').toEqual([]);
  expect(registro.authRed, 'Auth por red').toEqual([]);
  expect(registro.sinFixture, 'recursos sin fixture').toEqual([]);
  expect(registro.noPrevistas, 'peticiones a Supabase que ninguna ruta atiende').toEqual([]);
  expect([...registro.hostsExternos].filter((h) => !HOSTS_PERMITIDOS.test(h)), 'hosts fuera de la CSP').toEqual([]);
  expect(errores, 'errores de consola').toEqual([]);
}

test.describe('mapa territorial con datos interceptados (MT-52, MT-60 a MT-71, MT-80)', () => {
  test.skip(() => !configurado, 'Falta PUBLIC_SUPABASE_URL (apps/web/.env o el entorno): de ahí sale la clave de la sesión');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio (el ancho de 390 px se prueba abajo)');

  test('por defecto: una sola vista, solo reales y comunas de Medellín; sin textos de privacidad, escrituras ni hosts externos', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);

    await page.goto('/backoffice/mapa');
    await expect(page.getByTestId('pantalla-mapa-vistas')).toBeVisible();
    await expect(page.getByTestId('rol-actual')).toHaveText('Validador');
    await expect(page.getByRole('tablist')).toHaveCount(0);
    await expect(page.locator('[data-testid^="tab-mapa-"]')).toHaveCount(0);
    const pantalla = page.getByTestId('pantalla-mapa-territorial');
    await expect(pantalla).toHaveAttribute('data-nivel', '2');
    await expect(pantalla).toHaveAttribute('data-origenes', 'real');
    await esperarMapa(page, 8);

    // Solo reales: casilla marcada, aviso de solo reales y ninguna insignia.
    await expect(page.getByTestId('filtro-origen-real')).toBeChecked();
    await expect(page.getByTestId('filtro-origen-simulado')).not.toBeChecked();
    await expect(page.getByTestId('filtro-origen-sin_origen')).not.toBeChecked();
    await expect(page.getByTestId('aviso-solo-reales')).toBeVisible();
    for (const lugar of LUGARES_INSIGNIA) {
      await expect(page.getByTestId(`insignia-origen-${lugar}`)).toHaveCount(0);
      await expect(page.getByTestId(`aviso-mezcla-${lugar}`)).toHaveCount(0);
    }

    // Argumentos exactos: geometrías del nivel 2 sin padre y agregados de los últimos 30 días de Bogotá, solo reales.
    expect(registro.geojson).toEqual([{ p_ciudad_id: '05001', p_nivel: 2 }]);
    expect(registro.mapa).toHaveLength(1);
    const args = registro.mapa[0]!;
    expect(Object.keys(args).sort()).toEqual(['p_ciudad_id', 'p_desde', 'p_hasta', 'p_nivel', 'p_origenes']);
    expect(args).toMatchObject({ p_ciudad_id: '05001', p_nivel: 2, p_origenes: ['real'] });
    const dias = (Date.parse(`${String(args['p_hasta'])}T00:00:00Z`) - Date.parse(`${String(args['p_desde'])}T00:00:00Z`)) / 86_400_000;
    expect(dias).toBe(29);
    // El resumen del alcance viaja con exactamente los mismos argumentos que el agregado.
    await expect.poll(() => registro.resumen.length).toBe(1);
    expect(registro.resumen[0]).toEqual(args);

    // KPIs y cifra por origen junto a la casilla.
    await expect(page.getByTestId('cifra-origen-real')).toHaveText('163');
    await expect(page.getByTestId('kpi-total')).toContainText('163');
    await expect(page.getByTestId('kpi-con-reportes')).toContainText('5 de 8');
    await expect(page.getByTestId('kpi-origenes')).toContainText('Reales 163');

    // Mapa SVG sin teselas ni imágenes; resumen accesible en español; atribución y licencias.
    const mapa = page.getByTestId('mapa-territorial');
    await expect(mapa.locator('img')).toHaveCount(0);
    await expect(mapa.locator('canvas')).toHaveCount(0);
    await expect(mapa.locator('[aria-label*="This is a chart"]')).toHaveCount(0);
    await expect(page.getByTestId('atribucion-mapa')).toBeVisible();
    await expect(page.getByTestId('licencia-conjunto')).toHaveText('CC BY-SA 4.0');
    await expect(page.getByTestId('licencia-conjunto')).toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/deed.es');
    for (const fuente of GEOJSON_COMUNAS.meta.fuentes) {
      await expect(page.getByTestId(`fuente-${fuente.codigo}`)).toHaveAttribute('href', fuente.url);
    }
    await expect(page.getByTestId('nota-modificaciones')).toContainText('Modificaciones');

    // Ningún texto de la pantalla habla de privacidad ni del umbral k (DA-97).
    await expect(page.getByTestId('lectura-estrategica')).toBeVisible();
    expect(await page.getByTestId('pantalla-mapa-vistas').innerText()).not.toMatch(/privacidad|k = |n < /i);
    await expect(page.getByTestId('kpi-con-reportes')).toContainText('1 comuna o corregimiento sin reportes');

    higiene(registro, errores);
  });

  test('un enlace guardado con ?vista=celdas abre el mapa territorial y el parámetro desaparece sin aviso', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);
    await page.goto('/backoffice/mapa?vista=celdas&origenes=real,simulado');
    await esperarMapa(page, 8);
    await expect.poll(() => parametro(page, 'vista')).toBeNull();
    expect(parametro(page, 'origenes')).toBe('real,simulado');
    await expect(page.getByTestId('aviso-url-corregida')).toHaveCount(0);
    await expect(page.getByTestId('pantalla-mapa')).toHaveCount(0);
    higiene(registro, errores);
  });

  test('lectura estratégica: tarjetas con cifra y por qué importa; un territorio del top se selecciona en el mapa', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);
    await page.goto('/backoffice/mapa');
    await esperarMapa(page, 8);

    const panel = page.getByTestId('lectura-estrategica');
    await expect(panel.getByRole('heading', { name: 'Lectura estratégica', level: 2 })).toBeVisible();
    await expect(panel.locator('.tarjetas > li')).toHaveCount(10);
    await expect(page.getByTestId('cifra-focos')).toHaveText('2');
    await expect(page.getByTestId('cifra-mejoran')).toHaveText('1');
    await expect(page.getByTestId('cifra-concentracion')).toHaveText('3 de 8');
    await expect(page.getByTestId('cifra-infracciones')).toHaveText('C.02');
    await expect(page.getByTestId('cifra-cuando')).toHaveText('18–19 h');
    await expect(page.getByTestId('cifra-gestion')).toHaveText('50');
    await expect(page.getByTestId('cifra-predominante')).toHaveText('C.02');
    await expect(page.getByTestId('cifra-vehiculos')).toHaveText('Moto');
    await expect(page.getByTestId('cifra-sin-reportes')).toHaveText('1 de 8');
    await expect(page.getByTestId('cifra-calidad')).toHaveText('5');
    await expect(page.getByTestId('tabla-horas-cuando').locator('tbody tr')).toHaveCount(24);
    await expect(panel.getByText('Por qué importa:')).toHaveCount(10);

    // Un territorio del top de focos selecciona la región, abre su detalle y queda marcado.
    const foco = page.getByTestId('tarjeta-focos-M05001-C01');
    await expect(foco).toContainText('Comuna sintética 1');
    await expect(foco).toContainText('+15');
    await foco.click();
    await expect.poll(() => parametro(page, 'sel')).toBe('M05001-C01');
    await expect(foco).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('detalle-n')).toHaveText('45');

    // Con otro origen el panel lleva la insignia de mezcla y el resumen se vuelve a pedir con los mismos argumentos.
    await page.getByTestId('filtro-origen-simulado').check();
    await expect(page.getByTestId('aviso-mezcla-estrategia')).toHaveText(AVISO_MEZCLA);
    await expect.poll(() => registro.resumen.at(-1)?.['p_origenes']).toEqual(['real', 'simulado']);
    expect(registro.resumen.at(-1)).toEqual(registro.mapa.at(-1));

    higiene(registro, errores);
  });

  test('el error del resumen deja sin datos solo sus tarjetas, con su código; el mapa sigue', async ({ page }) => {
    test.setTimeout(90_000);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page, {
      resumen: () => ({ error: { status: 400, cuerpo: { code: '22023', message: 'rango_fechas_invalido', details: null, hint: null } } }),
    });
    await page.goto('/backoffice/mapa');
    await esperarMapa(page, 8);
    for (const id of ['infracciones', 'cuando', 'gestion', 'vehiculos']) {
      await expect(page.getByTestId(`error-tarjeta-${id}`)).toContainText('MAPT-FILTRO');
    }
    await expect(page.getByTestId('cifra-focos')).toHaveText('2');
    await expect(page.getByTestId('error-mapa-territorial')).toHaveCount(0);
    expect(registro.noPrevistas).toEqual([]);
  });

  test('rótulos: el nombre de cada barrio sin solaparse; al acercar aparecen los que no cabían', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErroresConsola(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page, escenarioBarriosDensos());
    await page.goto('/backoffice/mapa?nivel=3&padre=M05001-C14&origenes=real,simulado');
    await esperarMapa(page, 108);
    const mapa = page.getByTestId('mapa-territorial');

    /** Rótulos dibujados (texto del SVG) con su caja en pantalla. */
    const rotulos = () =>
      mapa.locator('svg text').evaluateAll((nodos) =>
        nodos
          .map((n) => ({ texto: n.textContent ?? '', caja: n.getBoundingClientRect(), visible: getComputedStyle(n).display !== 'none' && n.getAttribute('opacity') !== '0' }))
          .filter((r) => r.visible && /\d$/.test(r.texto))
          .map((r) => ({ texto: r.texto, x: r.caja.x, y: r.caja.y, w: r.caja.width, h: r.caja.height })),
      );
    const sinSolapes = (lista: Awaited<ReturnType<typeof rotulos>>) =>
      lista.every((a, i) => lista.every((b, j) => j <= i || a.x + a.w <= b.x + 0.5 || b.x + b.w <= a.x + 0.5 || a.y + a.h <= b.y + 0.5 || b.y + b.h <= a.y + 0.5));

    await expect.poll(async () => (await rotulos()).length, { message: 'rótulos dibujados' }).toBeGreaterThan(0);
    const iniciales = await rotulos();
    expect(iniciales.length, 'con 108 barrios no caben todos al encuadre inicial').toBeLessThan(108);
    expect(sinSolapes(iniciales), 'los rótulos visibles no se tocan').toBe(true);
    const carpeta = process.env['CAPTURAS_ROTULOS'];
    if (carpeta) mkdirSync(carpeta, { recursive: true });
    if (carpeta) await mapa.screenshot({ path: resolve(carpeta, 'rotulos-nivel3-inicial.png') });
    // El lienzo a la vista antes de medirlo: las coordenadas del ratón son las de la ventana.
    const lienzo = mapa.locator('svg').first();
    await lienzo.scrollIntoViewIfNeeded();
    const caja = await lienzo.boundingBox();

    // Acercar con la rueda sobre el centro del mapa: ECharts recalcula hideOverlap en cada zoom.
    await page.mouse.move(caja!.x + caja!.width / 2, caja!.y + caja!.height / 2);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -400);
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(600);
    const dentro = (r: { x: number; y: number; w: number; h: number }) => r.x >= caja!.x && r.y >= caja!.y && r.x + r.w <= caja!.x + caja!.width && r.y + r.h <= caja!.y + caja!.height;
    const acercados = await rotulos();
    const nuevos = acercados.filter((r) => !iniciales.some((i) => i.texto === r.texto));
    if (carpeta) await mapa.screenshot({ path: resolve(carpeta, 'rotulos-nivel3-acercado.png') });
    test.info().annotations.push({ type: 'rotulos', description: `iniciales ${iniciales.length}, tras acercar ${acercados.length} (nuevos ${nuevos.length})` });
    expect(sinSolapes(acercados), 'tras acercar, tampoco se tocan').toBe(true);
    expect(nuevos.length, 'al acercar aparecen nombres que antes no cabían').toBeGreaterThan(0);
    expect(acercados.filter(dentro).length, 'rótulos dentro del lienzo tras acercar').toBeGreaterThan(0);

    // Arrastrar también recalcula: siguen sin tocarse.
    await page.mouse.down();
    await page.mouse.move(caja!.x + caja!.width / 2 - 120, caja!.y + caja!.height / 2 - 80, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(600);
    expect(sinSolapes(await rotulos()), 'tras arrastrar, tampoco se tocan').toBe(true);
    if (carpeta) await mapa.screenshot({ path: resolve(carpeta, 'rotulos-nivel3-arrastrado.png') });

    higiene(registro, errores);
  });

  test('orígenes: Simulados añade la insignia y el aviso de mezcla en mapa, KPIs, tabla y detalle; sin Reales queda solo la insignia; nunca cero orígenes', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);
    await page.goto('/backoffice/mapa');
    await esperarMapa(page, 8);

    await page.getByTestId('filtro-origen-simulado').check();
    await expect.poll(() => parametro(page, 'origenes')).toBe('real,simulado');
    await expect.poll(() => registro.mapa.at(-1)?.['p_origenes']).toEqual(['real', 'simulado']);
    await expect(page.getByTestId('pantalla-mapa-territorial')).toHaveAttribute('data-origenes', 'real,simulado');
    for (const lugar of LUGARES_INSIGNIA) {
      await expect(page.getByTestId(`insignia-origen-${lugar}`)).toHaveText('Origen: Reales + Simulados');
      await expect(page.getByTestId(`aviso-mezcla-${lugar}`)).toHaveText(AVISO_MEZCLA);
    }
    await expect(page.getByTestId('aviso-solo-reales')).toHaveCount(0);
    await expect(page.getByTestId('cifra-origen-real')).toHaveText('125');
    await expect(page.getByTestId('cifra-origen-simulado')).toHaveText('38');
    await expect(page.getByTestId('kpi-origenes')).toContainText('Reales 125 · Simulados 38');

    // El detalle también lleva las dos insignias y el reparto por origen.
    await page.getByTestId('ranking-M05001-C01').click();
    await expect.poll(() => parametro(page, 'sel')).toBe('M05001-C01');
    await expect(page.getByTestId('detalle-n')).toHaveText('45');
    await expect(page.getByTestId('insignia-origen-detalle')).toHaveText('Origen: Reales + Simulados');
    await expect(page.getByTestId('aviso-mezcla-detalle')).toHaveText(AVISO_MEZCLA);
    await expect(page.getByTestId('detalle-origen')).toBeVisible();
    await expect.poll(() => registro.detalle.at(-1)).toMatchObject({ p_territorio_id: 'M05001-C01', p_origenes: ['real', 'simulado'] });

    // Sin Reales: un solo origen no real → insignia sin aviso de mezcla.
    await page.getByTestId('filtro-origen-real').uncheck();
    await expect.poll(() => parametro(page, 'origenes')).toBe('simulado');
    await expect.poll(() => registro.mapa.at(-1)?.['p_origenes']).toEqual(['simulado']);
    for (const lugar of [...LUGARES_INSIGNIA, 'detalle'] as const) {
      await expect(page.getByTestId(`insignia-origen-${lugar}`)).toHaveText('Origen: Simulados');
      await expect(page.getByTestId(`aviso-mezcla-${lugar}`)).toHaveCount(0);
    }

    // Nunca cero orígenes: la última casilla no se desmarca, se avisa y no se consulta nada.
    const consultas = registro.mapa.length;
    const ultima = page.getByTestId('filtro-origen-simulado');
    await ultima.click();
    await expect(ultima).toBeChecked();
    await expect(page.getByTestId('aviso-ultimo-origen')).toHaveText('Debe quedar al menos un origen marcado.');
    await page.waitForTimeout(800); // más que el retardo de 300 ms de los filtros
    expect(registro.mapa).toHaveLength(consultas);
    expect(parametro(page, 'origenes')).toBe('simulado');
    expect(registro.mapa.every((a) => Array.isArray(a['p_origenes']) && (a['p_origenes'] as unknown[]).length > 0)).toBe(true);

    higiene(registro, errores);
  });

  test('clic en una región abre el detalle; lo oculto lleva trama y nunca es 0; «Ver barrios y veredas», migas, nivel y métrica en la URL', async ({ page }) => {
    test.setTimeout(150_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);
    await page.goto('/backoffice/mapa');
    await esperarMapa(page, 8);

    // Lo no publicado: entrada de leyenda con trama, patrón en el SVG, «No publicado» en la tabla y fuera del ranking.
    const leyendaOculto = page.getByTestId('leyenda-suprimido');
    await expect(leyendaOculto).toContainText('No publicado');
    await expect(leyendaOculto).toContainText('2');
    await expect(leyendaOculto.locator('.muestra.trama')).toHaveCount(1);
    expect(await page.getByTestId('mapa-territorial').locator('svg pattern').count(), 'trama (decal) de las regiones ocultas').toBeGreaterThan(0);
    await page.getByTestId('tabla-territorios-alternar').click();
    const tabla = page.getByTestId('tabla-territorios');
    await expect(tabla.locator('tbody tr')).toHaveCount(8);
    for (const nombre of ['Comuna sintética 4', 'Comuna sintética 7']) {
      await expect(tabla.locator('tbody tr', { hasText: nombre })).toContainText('No publicado');
    }
    await expect(tabla.locator('tbody tr', { hasText: 'Comuna sintética 3' })).not.toContainText('No publicado');
    await expect(page.getByTestId('ranking-M05001-C04')).toHaveCount(0);
    await expect(page.getByTestId('ranking-M05001-C07')).toHaveCount(0);

    // Clic en la región de la comuna 1 → detalle y `sel` en la URL.
    await clicEnComuna1(page);
    await expect.poll(() => parametro(page, 'sel')).toBe('M05001-C01');
    await expect(page.getByTestId('detalle-territorio').locator('#titulo-detalle')).toHaveText('Comuna sintética 1');
    await expect(page.getByTestId('detalle-n')).toHaveText('45');
    await expect.poll(() => registro.detalle.at(-1)?.['p_territorio_id']).toBe('M05001-C01');

    // Un territorio sin cifras publicadas: el detalle solo dice que no hay desglose.
    await page.getByTestId('selector-territorio').selectOption('M05001-C04');
    await expect.poll(() => parametro(page, 'sel')).toBe('M05001-C04');
    await expect(page.getByTestId('detalle-territorio')).toHaveAttribute('data-suprimido', 'true');
    await expect(page.getByTestId('detalle-oculto')).toContainText('Cifras no publicadas');
    await expect(page.getByTestId('detalle-n')).toHaveCount(0);

    // «Ver barrios y veredas» desde el detalle de la comuna 1: nivel 3, padre en la URL, migas y nuevas geometrías.
    await page.getByTestId('ranking-M05001-C01').click();
    await expect(page.getByTestId('detalle-n')).toHaveText('45');
    const profundizar = page.getByTestId('btn-profundizar-detalle');
    await expect(profundizar).toContainText('Ver barrios y veredas');
    await profundizar.click();
    await expect.poll(() => [parametro(page, 'nivel'), parametro(page, 'padre'), parametro(page, 'sel')]).toEqual(['3', 'M05001-C01', null]);
    await expect(page.getByTestId('pantalla-mapa-territorial')).toHaveAttribute('data-nivel', '3');
    await esperarMapa(page, 4);
    await expect.poll(() => registro.geojson.at(-1)).toEqual({ p_ciudad_id: '05001', p_nivel: 3, p_padre_id: 'M05001-C01' });
    await expect.poll(() => registro.mapa.at(-1)).toMatchObject({ p_nivel: 3, p_padre_id: 'M05001-C01' });
    await expect(page.getByTestId('miga-1')).toHaveText('Valle de Aburrá');
    await expect(page.getByTestId('miga-2')).toHaveText('Medellín');
    await expect(page.getByTestId('miga-actual')).toHaveText('Comuna sintética 1');

    // Migas: volver a las comunas; el historial del navegador restaura la vista anterior.
    await page.getByTestId('miga-2').click();
    await expect.poll(() => [parametro(page, 'nivel'), parametro(page, 'padre')]).toEqual([null, null]);
    await expect(page.getByTestId('miga-actual')).toHaveText('Medellín');
    await esperarMapa(page, 8);
    await page.goBack();
    await expect.poll(() => [parametro(page, 'nivel'), parametro(page, 'padre')]).toEqual(['3', 'M05001-C01']);
    await expect(page.getByTestId('miga-actual')).toHaveText('Comuna sintética 1');
    await page.goForward();
    await expect.poll(() => parametro(page, 'nivel')).toBeNull();

    // Nivel 1 con el selector y métrica: la métrica solo recolorea (no consulta).
    await page.getByTestId('selector-nivel').selectOption('1');
    await expect.poll(() => parametro(page, 'nivel')).toBe('1');
    await expect(page.getByTestId('miga-actual')).toHaveText('Valle de Aburrá');
    await esperarMapa(page, 3);
    const consultas = registro.mapa.length;
    await page.getByTestId('metrica-densidad').check();
    await expect.poll(() => parametro(page, 'metrica')).toBe('densidad');
    await page.waitForTimeout(800);
    expect(registro.mapa, 'la métrica no vuelve a consultar').toHaveLength(consultas);

    higiene(registro, errores);
  });

  test('el estado completo se restaura desde la URL; un parámetro inválido vuelve a su defecto con aviso y nunca viaja', async ({ page }) => {
    test.setTimeout(120_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);

    await page.goto(
      '/backoffice/mapa?nivel=3&padre=M05001-C01&metrica=densidad&desde=2026-08-01&hasta=2026-08-31' +
        '&origenes=real,simulado&estados=aprobado&codigos=C.02&vehiculos=moto&sel=M05001-C01-B1403',
    );
    await esperarMapa(page, 4);
    expect(registro.mapa[0]).toEqual({
      p_ciudad_id: '05001',
      p_nivel: 3,
      p_padre_id: 'M05001-C01',
      p_desde: '2026-08-01',
      p_hasta: '2026-08-31',
      p_origenes: ['real', 'simulado'],
      p_estados: ['aprobado'],
      p_codigos: ['C.02'],
      p_tipos_vehiculo: ['moto'],
    });
    await expect(page.getByTestId('metrica-densidad')).toBeChecked();
    await expect(page.getByTestId('filtro-origen-simulado')).toBeChecked();
    await expect(page.getByTestId('filtro-t-desde')).toHaveValue('2026-08-01');
    await expect(page.getByTestId('filtro-t-hasta')).toHaveValue('2026-08-31');
    await expect(page.getByTestId('contador-filtros')).toHaveText('3');
    await expect(page.getByTestId('miga-actual')).toHaveText('Comuna sintética 1');
    await expect(page.getByTestId('detalle-territorio').locator('#titulo-detalle')).toHaveText('Barrio de ejemplo 3');
    await expect.poll(() => registro.detalle[0]).toMatchObject({ p_territorio_id: 'M05001-C01-B1403', p_origenes: ['real', 'simulado'], p_estados: ['aprobado'] });
    higiene(registro, errores);

    // Parámetros inválidos: se usan los valores por defecto, se avisa y lo inválido nunca llega a la base.
    const otra = await page.context().newPage();
    const erroresOtra = capturarErroresConsola(otra);
    await inyectarSesion(otra);
    const registroOtra = await interceptarTerritorial(otra);
    await otra.goto('/backoffice/mapa?origenes=real,mixto&nivel=7');
    await expect(otra.getByTestId('aviso-url-corregida')).toContainText('Orígenes: solo los reales.');
    await expect(otra.getByTestId('pantalla-mapa-territorial')).toHaveAttribute('data-origenes', 'real');
    await expect(otra.getByTestId('pantalla-mapa-territorial')).toHaveAttribute('data-nivel', '2');
    await esperarMapa(otra, 8);
    await expect.poll(() => [parametro(otra, 'origenes'), parametro(otra, 'nivel')]).toEqual([null, null]);
    expect(registroOtra.mapa.length).toBeGreaterThan(0);
    expect(registroOtra.mapa.every((a) => JSON.stringify(a['p_origenes']) === '["real"]' && a['p_nivel'] === 2)).toBe(true);
    higiene(registroOtra, erroresOtra);
  });

  test('nivel 1 con la raíz sin publicar (caso defensivo): total, concentración y orígenes «No publicado»; fuera del área sin porcentaje', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page, { mapa: (a: Args) => (Number(a['p_nivel']) === 1 ? agregadosRaizOculta(a) : agregadosSinteticos(a)) });

    await page.goto('/backoffice/mapa?nivel=1&origenes=real,simulado');
    await esperarMapa(page, 3);
    const total = page.getByTestId('kpi-total');
    await expect(total).toContainText('No publicado');
    await expect(total).toContainText('Periodo anterior no publicado');
    await expect(page.getByTestId('kpi-concentracion')).toContainText('No publicado');
    await expect(page.getByTestId('kpi-origenes')).toContainText('No publicado');
    const fuera = page.getByTestId('kpi-fuera');
    await expect(fuera).toContainText('6');
    await expect(fuera).toContainText('Sin porcentaje: el total de la ciudad no está publicado');
    await expect(fuera).not.toContainText('%');
    await expect(page.getByTestId('kpi-con-reportes')).toContainText('2 de 3');
    await expect(page.getByTestId('cifra-origen-real')).toHaveText('no publicado');
    await expect(page.getByTestId('cifra-origen-simulado')).toHaveText('no publicado');
    await page.getByTestId('tabla-territorios-alternar').click();
    await expect(page.getByTestId('tabla-territorios').locator('tbody tr', { hasText: 'Bello (sintético)' })).toContainText('No publicado');
    expect(registro.mapa.at(-1)).toMatchObject({ p_nivel: 1, p_origenes: ['real', 'simulado'] });

    higiene(registro, errores);
  });

  test('CSV con metadatos, orígenes, aviso de mezcla, licencias y lo no publicado como texto, nunca 0', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);
    await page.goto('/backoffice/mapa?origenes=real,simulado');
    await esperarMapa(page, 8);

    const [descarga] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-descargar-csv').click()]);
    const args = registro.mapa.at(-1)!;
    const { p_desde: desde, p_hasta: hasta } = args as { p_desde: string; p_hasta: string };
    expect(descarga.suggestedFilename()).toBe(`mapa-territorial_05001_n2_${desde}_${hasta}.csv`);
    const texto = readFileSync(await descarga.path(), 'utf8');
    expect(texto.charCodeAt(0), 'BOM UTF-8 para las hojas de cálculo').toBe(0xfeff);
    const lineas = texto.slice(1).split('\r\n');

    expect(lineas[0]).toBe('# Mapa territorial QTPillo: reportes agregados por territorio');
    expect(lineas).toContain('# Orígenes: Reales, Simulados');
    expect(lineas).toContain('# Insignia: Origen: Reales + Simulados');
    expect(lineas).toContain(`# AVISO: ${AVISO_MEZCLA}`);
    expect(lineas.some((l) => l.startsWith(`# Periodo: ${desde} a ${hasta} (anterior: `))).toBe(true);
    expect(lineas).toContain('# Umbral de publicación: k = 5; toda cifra entre 1 y 4, y la que la revelaría, sale como «no publicado»');
    for (const f of GEOJSON_COMUNAS.meta.fuentes) {
      expect(lineas.some((l) => l.startsWith(`# Fuente: ${f.atribucion} · ${f.conjunto}. Licencia ${f.licencia}`)), `fuente ${f.codigo}`).toBe(true);
    }
    expect(lineas.some((l) => l.startsWith('# Modificaciones:'))).toBe(true);
    expect(lineas).toContain('# Licencia del conjunto derivado: CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/deed.es)');
    expect(lineas).toContain('id,territorio,reportes,reportes_periodo_anterior,variacion,densidad_km2,tasa_aprobacion,tasa_descarte,codigo_principal,participacion_principal,origenes');

    // Una fila por territorio; lo no publicado sale como texto (nunca 0) y el 0 publicado sale como 0.
    const respuesta = agregadosSinteticos(args);
    const filas = new Map(lineas.filter((l) => l.startsWith('M05001-')).map((l) => [l.split(',')[0]!, l.split(',')]));
    expect(filas.size).toBe(respuesta.territorios.length);
    for (const t of respuesta.territorios) {
      const celdas = filas.get(t.id)!;
      expect(celdas[2], `reportes de ${t.id}`).toBe(t.suprimido ? 'no publicado' : String(t.n));
      expect(celdas[3], `periodo anterior de ${t.id}`).toBe(t.suprimido_anterior ? 'no publicado' : String(t.n_anterior));
      expect(celdas.at(-1)).toBe('real+simulado');
    }

    higiene(registro, errores);
  });

  test('una cifra publicada entre 1 y k-1 no se dibuja (MAPT-FORMA)', async ({ page }) => {
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page, {
      mapa: (a: Args) => {
        const m = agregadosSinteticos(a);
        return { ...m, territorios: m.territorios.map((t, i) => (i === 0 ? { ...t, n: 3, suprimido: false } : t)) };
      },
    });
    await page.goto('/backoffice/mapa');
    await expect(page.getByTestId('error-mapa-territorial')).toContainText('MAPT-FORMA');
    await expect(page.getByTestId('mapa-territorial')).toHaveCount(0);
    await expect(page.getByTestId('kpis-territoriales')).toHaveCount(0);
    expect(registro.noPrevistas).toEqual([]);
  });

  test('sin rol de validación la base responde 42501 y se muestra MAPT-AUT', async ({ page }) => {
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page, {
      mapa: () => ({
        error: { status: 403, cuerpo: { code: '42501', message: 'mapa_territorial_no_autorizado: el mapa es de validacion y administracion', details: null, hint: null } },
      }),
    });
    await page.goto('/backoffice/mapa');
    await expect(page.getByTestId('error-mapa-territorial')).toContainText('MAPT-AUT');
    await expect(page.getByTestId('mapa-territorial')).toHaveCount(0);
    expect(registro.noPrevistas).toEqual([]);
  });

  test('con el detalle abierto, su insignia es la de sus propios orígenes hasta que llega el detalle de los nuevos (W-02)', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    // El detalle pedido con más de un origen se retiene hasta que la prueba lo libera.
    const retenido: { liberar: () => void } = { liberar: () => undefined };
    const registro = await interceptarTerritorial(page, {
      detalle: async (a, contexto) => {
        if ((a['p_origenes'] as unknown[]).length > 1) await new Promise<void>((resolver) => (retenido.liberar = resolver));
        return detalleSintetico(a, contexto.propiedades, contexto.ultimoMapa);
      },
    });
    await page.goto('/backoffice/mapa?sel=M05001-C01');
    await esperarMapa(page, 8);
    await expect(page.getByTestId('detalle-n')).toHaveText('45');
    await expect(page.getByTestId('insignia-origen-detalle')).toHaveCount(0);

    await page.getByTestId('filtro-origen-simulado').check();
    await expect.poll(() => registro.detalle.length).toBe(2);
    // El mapa ya muestra los orígenes nuevos; el detalle sigue mostrando sus datos (solo reales) y su propia insignia.
    await expect(page.getByTestId('aviso-mezcla-mapa')).toHaveText(AVISO_MEZCLA);
    await expect(page.getByTestId('detalle-n')).toHaveText('45');
    await expect(page.getByTestId('insignia-origen-detalle')).toHaveCount(0);
    await expect(page.getByTestId('aviso-mezcla-detalle')).toHaveCount(0);

    retenido.liberar();
    await expect(page.getByTestId('insignia-origen-detalle')).toHaveText('Origen: Reales + Simulados');
    await expect(page.getByTestId('aviso-mezcla-detalle')).toHaveText(AVISO_MEZCLA);
    expect(registro.detalle.at(-1)).toMatchObject({ p_territorio_id: 'M05001-C01', p_origenes: ['real', 'simulado'] });

    higiene(registro, errores);
  });

  test('una semana sin cifra en la serie del detalle se distingue de una semana con 0 (W-03)', async ({ page }) => {
    test.setTimeout(90_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page, {
      detalle: (a, contexto) => {
        const publicado = detalleSintetico(a, contexto.propiedades, contexto.ultimoMapa) as DetallePublicado;
        return {
          ...publicado,
          serie_semanal: [
            { semana: '2026-08-24', n: 8, suprimido: false },
            { semana: '2026-08-31', n: 0, suprimido: false },
            { semana: '2026-09-07', n: null, suprimido: true },
            { semana: '2026-09-14', n: 15, suprimido: false },
            { semana: '2026-09-21', n: 5, suprimido: false },
          ],
        };
      },
    });
    await page.goto('/backoffice/mapa?sel=M05001-C01');
    await esperarMapa(page, 8);
    await expect(page.getByTestId('detalle-n')).toHaveText('45');

    // En la gráfica la semana sin cifra lleva una barra con trama y el rótulo «Sin cifra»; la de 0 no lleva barra ni rótulo.
    const serie = page.getByTestId('grafica-serie-territorio');
    await expect(serie.locator('svg').first()).toBeVisible();
    await expect(serie.locator('svg text', { hasText: /^Sin cifra$/ })).toHaveCount(1);
    expect(await serie.locator('svg pattern').count(), 'trama de la semana sin cifra').toBeGreaterThan(0);

    // En la tabla: «No publicado» frente a 0.
    await page.getByTestId('tabla-serie-territorio-alternar').click();
    const filas = page.getByTestId('tabla-serie-territorio').locator('tbody tr');
    await expect(filas).toHaveCount(5);
    await expect(filas.nth(1)).not.toContainText('No publicado');
    await expect(filas.nth(1).locator('td').last()).toHaveText('0');
    await expect(filas.nth(2)).toContainText('No publicado');

    higiene(registro, errores);
  });

  test('axe sin violaciones serias en claro y oscuro (con detalle y mezcla) y a 390 px sin desplazamiento horizontal del mapa', async ({ page }) => {
    test.setTimeout(150_000);
    const errores = capturarErroresConsola(page);
    await inyectarSesion(page);
    const registro = await interceptarTerritorial(page);
    await page.goto('/backoffice/mapa?origenes=real,simulado&sel=M05001-C01');
    await esperarMapa(page, 8);
    await expect(page.getByTestId('detalle-n')).toHaveText('45');

    await emularEsquema(page, 'light');
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'light');

    // 390 px: el mapa se crea con el alto móvil al abrir, así que se recarga con la ventana ya estrecha.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await esperarMapa(page, 8);
    await expect(page.getByTestId('detalle-n')).toHaveText('45');
    for (const testid of ['pantalla-mapa-territorial', 'kpis-territoriales', 'filtros-territoriales', 'detalle-territorio', 'lectura-estrategica']) {
      const desborde = await page.getByTestId(testid).evaluate((el) => ({
        interno: el.scrollWidth - el.clientWidth,
        derecha: el.getBoundingClientRect().right - window.innerWidth,
      }));
      expect(desborde.interno, `${testid} sin desplazamiento horizontal propio`).toBeLessThanOrEqual(1);
      expect(desborde.derecha, `${testid} dentro de los 390 px`).toBeLessThanOrEqual(1);
    }
    const documento = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    test.info().annotations.push({ type: 'desborde-documento-390px', description: `${documento} px (la navegación del backoffice es ajena a este change)` });
    expect(await violacionesSerias(page)).toEqual([]);

    higiene(registro, errores);
  });
});
