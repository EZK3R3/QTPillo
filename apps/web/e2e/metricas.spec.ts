import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Page } from '@playwright/test';

import { CORRIDA_REGISTRADA, FIXTURE, RUTA_FIXTURE, interceptarMetricas, sesionSintetica, type Registro, type Rol } from './fixtures/metricas';
import { emularEsquema } from './fixtures/esquema';

/**
 * E1 y E2 — `/backoffice/metricas` SIN datos reales y SIN iniciar sesión: la sesión (validador o
 * administrador) se inyecta en localStorage con un JWT sintético y `rolGuard` lee `perfiles.rol` de la
 * intercepción. Todas las lecturas de PostgREST (RPC `evaluaciones_ultima`/`evaluaciones_serie`,
 * `configuraciones`, vistas en vivo, `evaluaciones_corridas`) responden con fixtures sintéticos; las RPC de
 * escritura (`registrar_evaluacion_corrida`, `retirar_evaluacion_corrida`) se responden y se registran para
 * comprobar cuántas veces y con qué se llamaron; cualquier otra escritura se aborta. Nada llega al remoto.
 *
 * Comprueba: origen explícito con `simulado` etiquetado en cada tarjeta y gráfica y ningún dato `real` en
 * pantalla; cada % con su n; metas (cumple / sin meta); estado vacío sin ceros con `real`; el validador no ve
 * Corridas; el administrador carga `fixtures/evaluacion_corrida.simulada.json`, ve la vista previa, registra
 * con una sola RPC, la segunda carga se reporta como «ya existía», un archivo inválido no llama a la base y
 * retirar exige motivo. axe en claro y oscuro.
 */

const expect = expectBase.configure({ timeout: 20_000 });
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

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
const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] ?? '';
const configurado = Boolean(URL_SUPABASE && web['PUBLIC_SUPABASE_ANON_KEY']);

async function abrirComo(page: Page, rol: Rol): Promise<{ registro: Registro; errores: string[] }> {
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errores.push(m.text());
  });
  page.on('pageerror', (e) => errores.push(e.message));
  const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [clave, JSON.stringify(sesionSintetica(rol))] as const);
  const registro = await interceptarMetricas(page, rol);
  await page.goto('/backoffice/metricas');
  await expect(page.getByTestId('pantalla-metricas')).toBeVisible();
  return { registro, errores };
}

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

test.describe('métricas del reto con datos interceptados (E1, E2)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env (la clave del almacenamiento de la sesión sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('el validador ve la última corrida por origen explícito: real vacío sin ceros; simulado etiquetado en cada tarjeta y gráfica, con n y metas; sin Corridas', async ({ page }) => {
    test.setTimeout(120_000);
    const { registro, errores } = await abrirComo(page, 'validador');

    // Origen real por defecto: el fixture no tiene corridas reales → estado vacío, sin porcentajes.
    await expect(page.getByTestId('selector-origen')).toHaveValue('real');
    await expect(page.getByTestId('selector-particion')).toHaveValue('test');
    await expect(page.getByTestId('estado-vacio-metricas')).toBeVisible();
    await expect(page.getByTestId('aviso-simulado')).toHaveCount(0);
    await expect(page.locator('[data-testid^="tarjeta-metrica-"]')).toHaveCount(0);
    expect(await page.locator('[role="tabpanel"]').innerText()).not.toMatch(/\d+,\d\s*%/);
    expect(registro.lecturasEvaluaciones).toEqual([{ rpc: 'rpc/evaluaciones_ultima', origen: 'real' }]);

    // Simulado: aviso global, un badge por tarjeta y por gráfica, títulos con «(simulado)», cada % con su n.
    await page.getByTestId('selector-origen').selectOption('simulado');
    await expect(page.getByTestId('aviso-simulado-global')).toBeVisible();
    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-origen', 'simulado');
    await expect(page.getByTestId('procedencia-corrida')).toContainText('Simulado');

    const tarjetas = page.locator('[data-testid^="tarjeta-metrica-"]');
    await expect(tarjetas).toHaveCount(7);
    for (const tarjeta of await tarjetas.all()) {
      await expect(tarjeta.getByTestId('aviso-simulado')).toBeVisible();
      await expect(tarjeta).toHaveAttribute('data-origen', 'simulado');
      await expect(tarjeta.locator('h3')).toContainText('(simulado)');
      await expect(tarjeta).toContainText(/\(n = \d/);
    }
    const integridad = page.getByTestId('tarjeta-metrica-integridad-tasa_integridad');
    await expect(integridad).toContainText('100,0 % (n = 45)');
    await expect(integridad.getByTestId('meta-cumple')).toContainText('≥ 100,0 %');
    await expect(page.getByTestId('tarjeta-metrica-ocr-exactitud').getByTestId('sin-meta')).toBeVisible();
    await expect(page.getByTestId('tarjeta-metrica-latencia-p95_ms')).toContainText('4.200 ms (n = 45)');

    for (const grafica of ['grafica-fraude', 'grafica-clasificacion']) {
      const figura = page.getByTestId(grafica);
      await expect(figura).toBeVisible();
      await expect(figura.getByTestId('aviso-simulado')).toBeVisible();
      await expect(figura.locator('figcaption')).toContainText('(simulado)');
      await expect(figura.locator('svg').first()).toBeVisible();
    }
    // La lista de latencias por etapa es HTML (no ECharts): cifras explícitas, badge y título con sufijo.
    const latencias = page.getByTestId('lista-latencias');
    await expect(latencias).toBeVisible();
    await expect(latencias.getByTestId('aviso-simulado')).toBeVisible();
    await expect(latencias.locator('h3')).toContainText('(simulado)');
    await expect(latencias).toContainText('p50');
    await expect(latencias).toContainText('p95');
    // Meta de latencia p95 · clasificacion_vlm ≤ 5.000 ms frente a 2.500 ms: cumple.
    await expect(page.getByTestId('metas-latencia').getByTestId('meta-cumple')).toContainText('2.500 ms');
    await expect(page.getByTestId('metas-fraude').getByTestId('sin-meta')).toBeVisible();

    // La tabla accesible de la gráfica muestra las mismas cifras con su n y «—» donde no es calculable.
    await page.getByTestId('tabla-fraude-alternar').click();
    const tablaFraude = page.getByTestId('tabla-fraude').locator('table');
    await expect(tablaFraude).toBeVisible();
    await expect(tablaFraude).toContainText('Recaptura');
    await expect(tablaFraude).toContainText('84,2 %');
    await expect(tablaFraude).toContainText('—');

    // Nunca se pidió real y simulado a la vez ni quedó nada con data-origen="real".
    expect(registro.lecturasEvaluaciones.map((l) => l.origen)).toEqual(['real', 'simulado']);
    await expect(page.locator('[data-origen="real"]')).toHaveCount(0);

    // El validador no tiene la sección Corridas.
    await expect(page.getByTestId('tab-metricas-corridas')).toHaveCount(0);
    await expect(page.getByTestId('seccion-corridas')).toHaveCount(0);

    // Evolución con la serie simulada.
    await page.getByTestId('tab-metricas-evolucion').click();
    await expect(page.getByTestId('grafica-serie-fraude')).toBeVisible();
    await expect(page.getByTestId('grafica-serie-fraude').getByTestId('aviso-simulado')).toBeVisible();
    expect(registro.lecturasEvaluaciones.at(-1)).toEqual({ rpc: 'rpc/evaluaciones_serie', origen: 'simulado' });

    // En vivo no tiene variante simulada.
    await page.getByTestId('tab-metricas-en-vivo').click();
    await expect(page.getByTestId('en-vivo-solo-real')).toBeVisible();
    await expect(page.locator('[data-testid^="vivo-"]')).toHaveCount(0);

    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
    // Los errores de consola se evalúan ANTES de inyectar axe: axe-core dispara a propósito la CSP (connect-src).
    expect(errores).toEqual([]);

    await page.getByTestId('tab-metricas-resumen').click();
    await expect(page.getByTestId('grafica-fraude')).toBeVisible();
    await emularEsquema(page, 'light');
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('el administrador registra la corrida simulada con una sola RPC, la segunda carga se reporta como existente, un archivo inválido no llama a la base y retirar exige motivo', async ({ page }) => {
    test.setTimeout(120_000);
    const { registro, errores } = await abrirComo(page, 'administrador');

    await expect(page.getByTestId('tab-metricas-corridas')).toBeVisible();
    await page.getByTestId('tab-metricas-corridas').click();
    await expect(page.getByTestId('seccion-corridas')).toBeVisible();
    await expect(page.getByTestId('corridas-vacias')).toBeVisible();

    // Archivo inválido: errores en pantalla y ninguna RPC.
    await page.getByTestId('cargar-corrida').setInputFiles({
      name: 'invalida.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 2, origen_dato: 'mixto' })),
    });
    await expect(page.getByTestId('errores-corrida')).toBeVisible();
    await expect(page.getByTestId('errores-corrida')).toContainText('/version');
    await expect(page.getByTestId('vista-previa-corrida')).toHaveCount(0);
    await expect(page.getByTestId('btn-registrar-corrida')).toHaveCount(0);
    expect(registro.registros).toEqual([]);

    // Corrida simulada válida: vista previa con el origen destacado y registro con UNA llamada.
    await page.getByTestId('cargar-corrida').setInputFiles(RUTA_FIXTURE);
    const previa = page.getByTestId('vista-previa-corrida');
    await expect(previa).toBeVisible();
    await expect(previa).toHaveAttribute('data-origen', 'simulado');
    await expect(previa.getByTestId('aviso-simulado')).toBeVisible();
    await expect(previa).toContainText('ds-2026-09-v1');
    await expect(page.getByTestId('errores-corrida')).toHaveCount(0);

    await page.getByTestId('btn-registrar-corrida').click();
    await expect(page.getByTestId('dialogo-confirmacion')).toBeVisible();
    await expect(page.getByTestId('dialogo-aviso')).toContainText(/simulada/i);
    await page.getByTestId('dialogo-confirmar').click();
    await expect(page.getByTestId('aviso-corrida')).toContainText('Corrida registrada');
    expect(registro.registros).toHaveLength(1);
    expect(registro.registros[0]).toEqual(FIXTURE);
    await expect(page.getByTestId(`fila-corrida-${CORRIDA_REGISTRADA}`)).toBeVisible();
    await expect(page.getByTestId(`fila-corrida-${CORRIDA_REGISTRADA}`).getByTestId('aviso-simulado')).toBeVisible();

    // La misma corrida otra vez: la base devuelve el mismo id y la pantalla dice que ya existía.
    await page.getByTestId('cargar-corrida').setInputFiles(RUTA_FIXTURE);
    await page.getByTestId('btn-registrar-corrida').click();
    await page.getByTestId('dialogo-confirmar').click();
    await expect(page.getByTestId('aviso-corrida')).toContainText('ya existía');
    expect(registro.registros).toHaveLength(2);
    await expect(page.getByTestId(`fila-corrida-${CORRIDA_REGISTRADA}`)).toHaveCount(1);

    // Retirar: sin motivo el botón está deshabilitado; con motivo, confirmación y RPC con el motivo.
    await page.getByTestId('retirar-corrida').first().click();
    await expect(page.getByTestId('formulario-retiro')).toBeVisible();
    await expect(page.getByTestId('btn-confirmar-retiro')).toBeDisabled();
    await page.getByTestId('motivo-retiro').fill('Corrida sintética del e2e: se retira al terminar la prueba.');
    await expect(page.getByTestId('btn-confirmar-retiro')).toBeEnabled();
    await page.getByTestId('btn-confirmar-retiro').click();
    await expect(page.getByTestId('dialogo-confirmacion')).toBeVisible();
    await page.getByTestId('dialogo-confirmar').click();
    await expect(page.getByTestId('aviso-corrida')).toContainText('Corrida retirada');
    expect(registro.retiros).toEqual([{ p_corrida_id: CORRIDA_REGISTRADA, p_motivo: 'Corrida sintética del e2e: se retira al terminar la prueba.' }]);
    await expect(page.getByTestId(`fila-corrida-${CORRIDA_REGISTRADA}`)).toContainText('Retirada');
    await expect(page.getByTestId('retirar-corrida').first()).toBeDisabled();

    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(errores).toEqual([]);

    await emularEsquema(page, 'light');
    expect(await violacionesSerias(page)).toEqual([]);
    await emularEsquema(page, 'dark');
    expect(await violacionesSerias(page)).toEqual([]);
  });
});
