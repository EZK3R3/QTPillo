import { readFileSync } from 'node:fs';

import { expect as expectBase, test, type Page } from '@playwright/test';

import {
  COORDENADA,
  INFRACCIONES_METRICAS,
  PLACA,
  UUID,
  celdasCsv,
  identificablesEnDom,
  impactoComoLaBase,
  interceptarMetricas,
  sesionSintetica,
  type OpcionesMetricas,
  type Registro,
} from './fixtures/metricas';
import { CLAVE_SESION, CONFIGURADO, violacionesTresModos } from './fixtures/portal-ciudadano';

/**
 * Vista «Infracciones y ciudadanía» de `/backoffice/metricas?vista=impacto` con la sesión sintética del validador y
 * PostgREST interceptado (`fixtures/metricas.ts`): `metricas_impacto` responde el ejemplo válido de
 * `metricas_impacto.v1` con el origen, el periodo y la ciudad pedidos; `infracciones` con un catálogo sintético; el
 * ranking por comunas con los datos sintéticos del mapa territorial (`territorios_geojson`, `mapa_territorial_reportes`).
 * Ninguna escritura llega al remoto.
 *
 * Comprueba: argumentos exactos (origen explícito, últimos 90 días de Bogotá, ciudad), indicadores con su n y el chip
 * «n pequeño», recorrido en Sankey SVG, infracciones, matrices, tramos con Wilson, placas solo como cantidades
 * (reincidencia agregada y el aviso A14 con el número de pares), comunas con la supresión por k, la atribución y el
 * enlace al mapa territorial con el mismo periodo y origen; `simulado` etiquetado en cada tarjeta y bloque sin ningún
 * `[data-origen="real"]`; fallo cerrado ante otro periodo o ciudad; CSV sin placas ni identificadores y con las
 * fórmulas neutralizadas; privacidad por nodo de texto; solo SVG; axe en claro, oscuro y contraste alto.
 */

const expect = expectBase.configure({ timeout: 20_000 });
/** Contra el build de producción el service worker despacharía las peticiones y `page.route` no las vería. */
test.use({ serviceWorkers: 'block' });
test.describe.configure({ timeout: 180_000 });

function diaBogota(instante: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instante);
}

/** Los últimos 90 días de Bogotá, hoy incluido: el rango con que abre la vista. */
function ultimos90Dias(): { desde: string; hasta: string } {
  const hasta = diaBogota(new Date());
  const [a, m, d] = hasta.split('-').map(Number) as [number, number, number];
  return { desde: new Date(Date.UTC(a, m - 1, d - 89)).toISOString().slice(0, 10), hasta };
}

async function abrir(page: Page, opciones: OpcionesMetricas = {}): Promise<{ registro: Registro; errores: string[] }> {
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errores.push(m.text());
  });
  page.on('pageerror', (e) => errores.push(e.message));
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [CLAVE_SESION, JSON.stringify(sesionSintetica('validador'))] as const);
  const registro = await interceptarMetricas(page, 'validador', opciones);
  await page.goto('/backoffice/metricas?vista=impacto');
  await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-vista', 'impacto');
  await expect(page.getByTestId('panel-impacto')).toBeVisible();
  return { registro, errores };
}

/** Descarga el CSV de una tabla (`<testid>-csv`) y devuelve su nombre y contenido. */
async function descargarCsv(page: Page, tabla: string): Promise<{ nombre: string; contenido: string }> {
  const descarga = page.waitForEvent('download');
  await page.getByTestId(`${tabla}-csv`).click();
  const archivo = await descarga;
  const ruta = await archivo.path();
  return { nombre: archivo.suggestedFilename(), contenido: readFileSync(ruta, 'utf8') };
}

/** Celdas de un CSV que parecen una placa, un uuid o una coordenada. */
function identificablesEnCsv(contenido: string): string[] {
  return celdasCsv(contenido)
    .flat()
    .filter((c) => PLACA.test(c) || UUID.test(c) || COORDENADA.test(c));
}

function sinFugas(registro: Registro, errores: string[]): void {
  expect(registro.escriturasNoPermitidas).toEqual([]);
  expect(registro.authRed).toEqual([]);
  expect(registro.sinFixture).toEqual([]);
  // Los errores de consola se evalúan ANTES de inyectar axe: axe-core dispara a propósito la CSP (connect-src).
  expect(errores).toEqual([]);
}

test.describe('métricas · Infracciones y ciudadanía (metricas_impacto.v1)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env o PUBLIC_SUPABASE_URL (la clave de la sesión sintética sale de ahí)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('origen real por defecto con los últimos 90 días: KPIs, Sankey SVG, infracciones, matrices, tramos, placas agregadas, A14 y comunas con atribución y enlace al mapa; axe tres modos', async ({ page }) => {
    const { registro, errores } = await abrir(page);
    const panel = page.getByTestId('panel-impacto');
    await expect(panel).toHaveAttribute('data-origen', 'real');
    await expect(page.getByTestId('tab-vista-impacto')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('im-selector-origen')).toHaveValue('real');
    await expect(page.getByTestId('im-atajo-90')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('kpis-impacto')).toBeVisible();

    // Argumentos exactos: origen explícito, 90 días de Bogotá y, sin ciudad, sin p_ciudad_id.
    const rango = ultimos90Dias();
    expect(registro.impacto).toEqual([{ p_origen: 'real', p_desde: rango.desde, p_hasta: rango.hasta }]);
    expect(registro.impacto[0], 'sin ciudad, sin p_ciudad_id').not.toHaveProperty('p_ciudad_id');
    await expect(page.getByTestId('im-periodo')).toContainText('calculado el');
    await expect(page.getByTestId('im-sin-origen')).toContainText('2 reportes');

    // Indicadores: cifras exactas del periodo; aprobación entre decididos (6 de 9, sin el devuelto) con Wilson.
    await expect(page.getByTestId('kpi-im-reportes')).toContainText('18');
    await expect(page.getByTestId('kpi-im-autores')).toContainText('12');
    const aprobacion = page.getByTestId('kpi-im-aprobacion');
    await expect(aprobacion).toContainText('66,7 %');
    await expect(aprobacion).toContainText('6 de 9');
    await expect(aprobacion.getByTestId('chip-n-pequeno')).toBeVisible();
    await expect(page.getByTestId('kpi-im-infraccion')).toContainText('C.02');
    await expect(page.getByTestId('kpi-im-placas')).toBeVisible();

    // Recorrido Recibidos → banda → resultado en Sankey SVG con su tabla.
    const flujo = page.getByTestId('grafica-flujo');
    await expect(flujo.locator('svg').first()).toBeVisible();
    await expect(flujo.locator('canvas')).toHaveCount(0);
    await page.getByTestId('tabla-flujo-alternar').click();
    await expect(page.getByTestId('tabla-flujo').locator('table')).toContainText('Descartado por la IA');
    await expect(page.getByTestId('grafica-infracciones').locator('svg').first()).toBeVisible();
    await expect(page.getByTestId('tabla-infracciones')).toBeAttached();
    await expect(page.getByTestId('im-sin-propuesta')).toContainText('2');
    await expect(page.getByTestId('matriz-vehiculos')).toBeVisible();
    await expect(page.getByTestId('im-vehiculos-concordancia')).toContainText('coincide');
    await expect(page.getByTestId('matriz-decisiones')).toBeVisible();
    await expect(page.getByTestId('tabla-vias')).toBeVisible();

    // Participación: tramos con su intervalo de Wilson, cuentas, relato y avisos.
    await expect(page.getByTestId('intervalos-tramos')).toBeVisible();
    await expect(page.getByTestId('tabla-tramos')).toBeAttached();
    for (const grupo of ['im-cuentas', 'im-nuevos', 'im-relato']) await expect(page.getByTestId(grupo), grupo).toBeVisible();
    await expect(page.getByTestId('tabla-avisos')).toBeVisible();

    // Placas solo como cantidades: alcance, reincidencia agregada (1, 2, 3+) y el aviso A14 con el número de pares.
    await expect(page.getByTestId('im-placas-alcance')).toBeVisible();
    const reincidencia = page.getByTestId('tabla-reincidencia');
    await expect(reincidencia).toContainText('3');
    await expect(page.getByTestId('im-a14')).toHaveAttribute('data-pares', '1');
    await expect(page.getByTestId('im-a14')).toContainText('hostigamiento');

    // Comunas de Medellín: ranking HTML con la supresión por k, tabla con CSV, atribución y enlace al mapa territorial.
    const territorio = page.getByTestId('im-territorio');
    await expect(territorio).toHaveAttribute('data-origen', 'real');
    await expect(page.getByTestId('ranking-comunas')).toBeVisible();
    await expect(page.getByTestId('ranking-comunas').locator('li').first()).toBeVisible();
    await expect(page.getByTestId('im-territorio-k')).toHaveAttribute('data-k', '5');
    await expect(page.getByTestId('im-territorio-cuentas')).toBeVisible();
    await expect(territorio).toContainText(/GeoMedell[ií]n/);
    await expect(territorio).toContainText('CC BY-SA 4.0');
    const enlace = page.getByTestId('enlace-mapa-territorial');
    const href = new URL((await enlace.getAttribute('href')) ?? '', 'http://x');
    expect(href.pathname).toBe('/backoffice/mapa');
    expect(Object.fromEntries(href.searchParams)).toEqual({ nivel: '2', padre: 'M05001', desde: rango.desde, hasta: rango.hasta, origenes: 'real' });
    expect(registro.territorio.mapa).toEqual([{ p_ciudad_id: '05001', p_nivel: 2, p_desde: rango.desde, p_hasta: rango.hasta, p_origenes: ['real'] }]);
    expect(registro.territorio.geojson).toEqual([{ p_ciudad_id: '05001', p_nivel: 2 }]);

    // Nada simulado, nada identificable, solo SVG.
    await expect(page.getByTestId('im-aviso-simulado')).toHaveCount(0);
    await expect(panel.getByTestId('aviso-simulado')).toHaveCount(0);
    await expect(page.locator('[data-origen="simulado"]')).toHaveCount(0);
    expect(await identificablesEnDom(page)).toEqual([]);
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    expect(registro.continua, 'Evaluación no se abrió').toEqual([]);
    sinFugas(registro, errores);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('simulado: aviso, cada tarjeta y bloque etiquetados, ranking de comunas del mismo origen y ningún [data-origen="real"]; ciudad fuera de Medellín sin ranking', async ({ page }) => {
    const { registro, errores } = await abrir(page);
    await expect(page.getByTestId('kpis-impacto')).toBeVisible();

    await page.getByTestId('im-selector-origen').selectOption('simulado');
    await expect(page.getByTestId('im-aviso-simulado')).toBeVisible();
    await expect(page.getByTestId('panel-impacto')).toHaveAttribute('data-origen', 'simulado');
    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-origen', 'simulado');
    await expect(page.getByTestId('kpis-impacto')).toBeVisible();
    for (const kpi of ['kpi-im-reportes', 'kpi-im-autores', 'kpi-im-aprobacion', 'kpi-im-infraccion', 'kpi-im-placas']) {
      await expect(page.getByTestId(kpi).getByTestId('aviso-simulado'), kpi).toBeVisible();
      await expect(page.getByTestId(kpi), kpi).toContainText('(simulado)');
    }
    const bloques = page.getByTestId('panel-impacto').locator('section.bloque');
    expect(await bloques.count()).toBeGreaterThanOrEqual(5);
    for (const bloque of await bloques.all()) {
      await expect(bloque).toHaveAttribute('data-origen', 'simulado');
      await expect(bloque.getByTestId('aviso-simulado').first()).toBeVisible();
      await expect(bloque.locator('h3').first()).toContainText('(simulado)');
    }
    await expect(page.getByTestId('ranking-comunas')).toBeVisible();
    await expect(page.locator('[data-origen="real"]')).toHaveCount(0);

    const rango = ultimos90Dias();
    expect(registro.impacto.map((a) => a['p_origen'])).toEqual(['real', 'simulado']);
    expect(registro.territorio.mapa.map((a) => a['p_origenes'])).toEqual([['real'], ['simulado']]);
    const enlace = new URL((await page.getByTestId('enlace-mapa-territorial').getAttribute('href')) ?? '', 'http://x');
    expect(enlace.searchParams.get('origenes')).toBe('simulado');

    // Bogotá: la vista se relee con la ciudad; el ranking por comunas solo existe para Medellín.
    const lecturasTerritorio = registro.territorio.mapa.length;
    await page.getByTestId('im-selector-ciudad').selectOption('11001');
    await expect(page.getByTestId('im-territorio-no-aplica')).toBeVisible();
    await expect(page.getByTestId('ranking-comunas')).toHaveCount(0);
    await expect.poll(() => registro.impacto.at(-1)).toEqual({ p_origen: 'simulado', p_desde: rango.desde, p_hasta: rango.hasta, p_ciudad_id: '11001' });
    await expect(page.getByTestId('kpis-impacto')).toBeVisible();
    await expect(page.getByTestId('error-impacto')).toHaveCount(0);
    expect(registro.territorio.mapa, 'sin ranking no se consulta el mapa territorial').toHaveLength(lecturasTerritorio);

    expect(await identificablesEnDom(page)).toEqual([]);
    await expect(page.locator('canvas')).toHaveCount(0);
    sinFugas(registro, errores);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('fallo cerrado: otro periodo u otra ciudad que los pedidos → MET-CONTRATO y nada pintado', async ({ page }) => {
    await abrir(page, { impacto: (argumentos) => ({ cuerpo: { ...(impactoComoLaBase(argumentos).cuerpo as object), ciudad_id: '05001' } }) });
    await expect(page.getByTestId('error-impacto')).toContainText('MET-CONTRATO');
    await expect(page.getByTestId('kpis-impacto')).toHaveCount(0);
    await expect(page.getByTestId('grafica-flujo')).toHaveCount(0);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await interceptarMetricas(page, 'validador', { impacto: (argumentos) => ({ cuerpo: { ...(impactoComoLaBase(argumentos).cuerpo as object), desde: '2026-01-01' } }) });
    await page.reload();
    await expect(page.getByTestId('error-impacto')).toContainText('MET-CONTRATO');
    await expect(page.getByTestId('kpis-impacto')).toHaveCount(0);
  });

  test('CSV: el recorrido y los tramos salen con metadatos y sin identificables; una fórmula del catálogo se neutraliza en el de infracciones', async ({ page }) => {
    const formulas = ['=HIPERVINCULO("https://ejemplo.test";"clic")', '+SUMA(1;1)', '-1+1', '@hoja'];
    const catalogo = INFRACCIONES_METRICAS.map((i, k) => (k < formulas.length ? { ...i, descripcion: formulas[k]! } : i));
    const { registro, errores } = await abrir(page, { infracciones: catalogo });
    await expect(page.getByTestId('kpis-impacto')).toBeVisible();
    const rango = ultimos90Dias();

    const flujo = await descargarCsv(page, 'tabla-flujo');
    expect(flujo.nombre).toBe(`impacto-flujo-real-${rango.desde}-${rango.hasta}.csv`);
    expect(flujo.contenido.charCodeAt(0), 'BOM UTF-8').toBe(0xfeff);
    const lineasFlujo = celdasCsv(flujo.contenido);
    expect(lineasFlujo.some((l) => l[0] === '# Origen: Real')).toBe(true);
    expect(lineasFlujo.some((l) => l[0]?.startsWith('# Periodo: ') && l[0].includes(rango.desde))).toBe(true);
    expect(lineasFlujo.some((l) => l[0] === 'Banda sugerida por la IA')).toBe(true);
    expect(lineasFlujo.some((l) => l[0] === 'Descartar' && l[1] === 'Descartado por la IA' && l[2] === '3')).toBe(true);
    expect(identificablesEnCsv(flujo.contenido)).toEqual([]);

    const tramos = await descargarCsv(page, 'tabla-tramos');
    expect(tramos.nombre).toBe(`impacto-tramos-real-${rango.desde}-${rango.hasta}.csv`);
    expect(celdasCsv(tramos.contenido).some((l) => l[0] === 'Reportes por persona en el periodo')).toBe(true);
    expect(identificablesEnCsv(tramos.contenido)).toEqual([]);

    // Las descripciones del catálogo viajan al CSV: las que empiezan por =, +, - o @ salen con ' delante.
    const infracciones = await descargarCsv(page, 'tabla-infracciones');
    const celdas = celdasCsv(infracciones.contenido).flat();
    for (const formula of formulas) expect(celdas, formula).toContain(`'${formula}`);
    expect(celdas.filter((c) => /^[=+\-@]/.test(c)), 'ninguna celda empieza como una fórmula').toEqual([]);
    expect(identificablesEnCsv(infracciones.contenido)).toEqual([]);

    const comunas = await descargarCsv(page, 'tabla-comunas');
    expect(comunas.contenido).toMatch(/GeoMedell[ií]n/);
    expect(identificablesEnCsv(comunas.contenido)).toEqual([]);

    expect(registro.impacto).toHaveLength(1);
    sinFugas(registro, errores);
  });
});
