import { expect as expectBase, test, type Page } from '@playwright/test';

import {
  CIUDADES_ACTIVAS,
  UID,
  interceptarMetricas,
  operacionComoLaBase,
  sesionSintetica,
  valorEjemplo,
  type OpcionesMetricas,
  type Registro,
} from './fixtures/metricas';
import { CLAVE_PUBLICA, CLAVE_SESION, CONFIGURADO, violacionesTresModos } from './fixtures/portal-ciudadano';

/**
 * Pestañas «Operación» y «Uso de la app» de `/backoffice/metricas` (reto1-metricas-web R5.5-R5.6; cierre R6.1), grupo
 * B1: sesión sintética del validador (JWT sin firma válida que nunca llega a la base) y PostgREST interceptado.
 * `metricas_operacion` y `metricas_uso` responden con los ejemplos válidos de `packages/contracts/examples/` (con el
 * origen, el rango y la ciudad pedidos, como la base), `ciudades` con dos ciudades activas y cualquier otra escritura
 * se aborta (`fixtures/metricas.ts`).
 *
 * - Operación: argumentos exactos (origen explícito, últimos 30 días de Bogotá, ciudad), tarjetas, gráficas SVG con su
 *   tabla, embudo con lo que sale antes de una persona, atajos de periodo que consultan al pulsarlos, `simulado`
 *   etiquetado y nunca mezclado con `real`, filtro de ciudad, y fallo cerrado ante otro origen o una forma inesperada
 *   (`MET-CONTRATO`).
 * - Uso de la app: rango pedido, rutas como patrón y aviso de que solo cuenta visitas que permitieron la medición.
 * - Pestañas con `?vista=` y teclado (cuatro vistas: Evaluación, Operación, Infracciones y ciudadanía, Uso de la app).
 *
 */

const expect = expectBase.configure({ timeout: 20_000 });
/** Contra el build de producción el service worker despacharía las peticiones y `page.route` no las vería. */
test.use({ serviceWorkers: 'block' });
/** axe en cuatro combinaciones por pantalla (claro, oscuro y contraste alto en los dos) no cabe en los 30 s por defecto. */
test.describe.configure({ timeout: 120_000 });

/** Día de Bogotá (`AAAA-MM-DD`) de un instante. */
function diaBogota(instante: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instante);
}

/** Rango inicial de las pestañas: los últimos 30 días de Bogotá, hoy incluido. */
function ultimos30Dias(): { desde: string; hasta: string } {
  const hasta = diaBogota(new Date());
  const [a, m, d] = hasta.split('-').map(Number) as [number, number, number];
  const desde = new Date(Date.UTC(a, m - 1, d - 29)).toISOString().slice(0, 10);
  return { desde, hasta };
}

/** `sub` del JWT de una cabecera `Authorization: Bearer <jwt>`; vacío si no lo es. */
function sujetoDelJwt(autorizacion: string): string {
  const carga = autorizacion.replace(/^Bearer /, '').split('.')[1] ?? '';
  try {
    return String((JSON.parse(Buffer.from(carga, 'base64url').toString('utf8')) as { sub?: unknown }).sub ?? '');
  } catch {
    return '';
  }
}

async function abrir(page: Page, vista: 'operacion' | 'uso', opciones: OpcionesMetricas = {}): Promise<Registro> {
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [CLAVE_SESION, JSON.stringify(sesionSintetica('validador'))] as const);
  const registro = await interceptarMetricas(page, 'validador', opciones);
  await page.goto(`/backoffice/metricas?vista=${vista}`);
  await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-vista', vista);
  return registro;
}

test.describe('B1 métricas: Operación (metricas_operacion.v1)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('origen real por defecto con los últimos 30 días; tarjetas, gráficas SVG con su tabla, cola y custodia; con el JWT del personal; axe tres modos', async ({ page }) => {
    const registro = await abrir(page, 'operacion');
    await expect(page.getByTestId('tab-vista-operacion')).toHaveAttribute('aria-selected', 'true');
    const panel = page.getByTestId('panel-operacion');
    await expect(panel).toHaveAttribute('data-origen', 'real');
    await expect(page.getByTestId('op-recibidos')).toBeVisible();

    // Sin ciudad elegida, `p_ciudad_id` no viaja (la función lo toma por defecto como «todas las ciudades»).
    expect(registro.operacion).toEqual([{ p_origen: 'real', p_desde: ultimos30Dias().desde, p_hasta: ultimos30Dias().hasta }]);
    expect(registro.operacion[0], 'sin ciudad, sin p_ciudad_id').not.toHaveProperty('p_ciudad_id');
    // Las métricas del personal viajan con el JWT de su sesión (la base exige validación o administración), nunca con
    // la clave pública sola. Comparaciones booleanas: la clave no se imprime.
    expect(registro.autorizacionesMetricas.length).toBeGreaterThan(0);
    expect(registro.autorizacionesMetricas.some((a) => a === `Bearer ${CLAVE_PUBLICA}`), 'no como anon').toBe(false);
    expect(registro.autorizacionesMetricas.map((a) => sujetoDelJwt(a))).toEqual(registro.autorizacionesMetricas.map(() => UID.validador));
    for (const tarjeta of ['op-recibidos', 'op-en-revision', 'op-aprobados', 'op-descartados', 'op-cola', 'op-integridad']) {
      await expect(page.getByTestId(tarjeta), tarjeta).toHaveAttribute('data-origen', 'real');
    }
    await expect(page.getByTestId('op-aviso-simulado')).toHaveCount(0);
    for (const grafica of ['grafica-op-volumen', 'grafica-op-embudo', 'grafica-op-horario']) {
      await expect(page.getByTestId(grafica).locator('svg').first(), grafica).toBeVisible();
      await expect(page.getByTestId(grafica).locator('canvas'), grafica).toHaveCount(0);
    }
    for (const tabla of ['tabla-op-volumen', 'tabla-op-embudo', 'tabla-op-horario', 'tabla-op-tiempos', 'tabla-op-bandas', 'tabla-op-concordancia', 'tabla-op-plataformas', 'tabla-op-custodia']) {
      await expect(page.getByTestId(tabla), tabla).toBeAttached();
    }
    await expect(page.getByTestId('op-cola-detalle')).toContainText('pendientes');
    await expect(page.getByTestId('op-periodo')).toContainText('calculado el');
    // Embudo en pasos sucesivos: lo que sale antes de una persona y lo que sigue esperando, en palabras.
    await expect(page.getByTestId('op-embudo-salidas')).toContainText('Salen antes de una persona');
    await expect(page.getByTestId('op-embudo-salidas')).toContainText('siguen esperando una decisión');
    await expect(page.getByTestId('op-atajo-30')).toHaveAttribute('aria-pressed', 'true');
    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(registro.authRed).toEqual([]);
    expect(registro.sinFixture).toEqual([]);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('atajos de periodo: consultan al pulsarlos con el origen y la ciudad del formulario y marcan el elegido', async ({ page }) => {
    const registro = await abrir(page, 'operacion');
    await expect(page.getByTestId('op-recibidos')).toBeVisible();
    for (const dias of [7, 30, 90, 365]) await expect(page.getByTestId(`op-atajo-${dias}`), String(dias)).toBeVisible();

    await page.getByTestId('op-selector-ciudad').selectOption('05001');
    await page.getByTestId('op-atajo-7').click();
    const hasta = diaBogota(new Date());
    const [a, m, d] = hasta.split('-').map(Number) as [number, number, number];
    const desde7 = new Date(Date.UTC(a, m - 1, d - 6)).toISOString().slice(0, 10);
    await expect.poll(() => registro.operacion.at(-1)).toEqual({ p_origen: 'real', p_desde: desde7, p_hasta: hasta, p_ciudad_id: '05001' });
    await expect(page.getByTestId('op-atajo-7')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('op-atajo-30')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('op-desde')).toHaveValue(desde7);
    expect(registro.escriturasNoPermitidas).toEqual([]);
  });

  test('simulado etiquetado y nunca mezclado con real; filtro de ciudad con las activas; rango inválido no llama a la base', async ({ page }) => {
    const registro = await abrir(page, 'operacion');
    await expect(page.getByTestId('op-recibidos')).toBeVisible();

    const ciudades = page.getByTestId('op-selector-ciudad').locator('option');
    await expect(ciudades).toHaveText(['Todas las ciudades', ...CIUDADES_ACTIVAS.map((c) => c.nombre)]);

    await page.getByTestId('op-selector-origen').selectOption('simulado');
    await page.getByTestId('op-selector-ciudad').selectOption('05001');
    await page.getByTestId('op-consultar').click();
    await expect(page.getByTestId('panel-operacion')).toHaveAttribute('data-origen', 'simulado');
    await expect(page.getByTestId('op-aviso-simulado')).toBeVisible();
    await expect(page.getByTestId('op-recibidos')).toHaveAttribute('data-origen', 'simulado');
    await expect(page.getByTestId('op-recibidos').getByTestId('aviso-simulado')).toHaveText('Simulado');
    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-origen', 'simulado');
    expect(registro.operacion.at(-1)).toMatchObject({ p_origen: 'simulado', p_ciudad_id: '05001' });

    // Rango al revés: se explica en el formulario y la base no se consulta.
    const llamadas = registro.operacion.length;
    await page.getByTestId('op-desde').fill('2026-09-27');
    await page.getByTestId('op-hasta').fill('2026-09-01');
    await page.getByTestId('op-consultar').click();
    await expect(page.getByTestId('op-error-filtro')).toContainText('La fecha inicial debe ser igual o anterior a la final.');
    expect(registro.operacion).toHaveLength(llamadas);
  });

  test('fallo cerrado: otro origen que el pedido o una forma fuera del contrato → MET-CONTRATO y nada pintado', async ({ page }) => {
    await abrir(page, 'operacion', { operacion: (argumentos) => ({ cuerpo: { ...(operacionComoLaBase(argumentos).cuerpo as object), origen: 'simulado' } }) });
    await expect(page.getByTestId('error-operacion')).toContainText('MET-CONTRATO');
    await expect(page.getByTestId('op-recibidos')).toHaveCount(0);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await interceptarMetricas(page, 'validador', { operacion: () => ({ cuerpo: valorEjemplo('metricas_operacion.v1', 'invalido') }) });
    await page.reload();
    await expect(page.getByTestId('error-operacion')).toContainText('MET-CONTRATO');
    await expect(page.getByTestId('op-recibidos')).toHaveCount(0);
  });
});

test.describe('B1 métricas: Uso de la app (metricas_uso.v1)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('rango de 30 días, visitas y vistas por patrón de ruta, embudo de captura, vitales y aviso de medición opcional; axe tres modos', async ({ page }) => {
    const registro = await abrir(page, 'uso');
    await expect(page.getByTestId('tab-vista-uso')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('panel-uso')).toBeVisible();
    await expect(page.getByTestId('uso-aviso-medicion')).toBeVisible();
    expect(registro.uso).toEqual([{ p_desde: ultimos30Dias().desde, p_hasta: ultimos30Dias().hasta }]);

    // La tabla de una gráfica (`qx-tabla-datos`) está plegada tras «Ver como tabla»: se abre para leer sus filas.
    const vistas = page.getByTestId('tabla-uso-vistas');
    await page.getByTestId('tabla-uso-vistas-alternar').click();
    await expect(page.getByTestId('tabla-uso-vistas-alternar')).toHaveAttribute('aria-expanded', 'true');
    await expect(vistas).toContainText('/mis-reportes/:id');
    await expect(vistas).toContainText('/verificar/:expediente');
    expect(await vistas.innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    for (const tabla of ['tabla-uso-visitas', 'tabla-uso-reparto', 'tabla-uso-embudo', 'tabla-uso-vitales', 'tabla-uso-errores', 'tabla-uso-accesibilidad', 'tabla-uso-verificacion']) {
      await expect(page.getByTestId(tabla), tabla).toBeAttached();
    }
    for (const grafica of ['grafica-uso-visitas', 'grafica-uso-vistas', 'grafica-uso-embudo']) {
      await expect(page.getByTestId(grafica).locator('svg').first(), grafica).toBeVisible();
    }
    expect(registro.escriturasNoPermitidas).toEqual([]);
    expect(await violacionesTresModos(page)).toEqual([]);
  });
});

test.describe('B1 métricas: pestañas por ?vista= y teclado', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sintética sale de PUBLIC_SUPABASE_URL)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('flechas mueven el foco entre pestañas; Enter activa y reescribe ?vista=; un solo tabpanel visible', async ({ page }) => {
    const registro = await abrir(page, 'operacion');
    await expect(page.getByTestId('op-recibidos')).toBeVisible();
    await page.getByTestId('tab-vista-operacion').focus();
    // Orden de las cuatro vistas: Evaluación, Operación, Infracciones y ciudadanía, Uso de la app.
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('tab-vista-impacto')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('tab-vista-uso')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/[?&]vista=uso(&|$)/);
    await expect(page.getByTestId('panel-uso')).toBeVisible();
    await expect(page.getByTestId('panel-operacion')).toBeHidden();
    await expect(page.getByRole('tabpanel'), 'un solo panel de pestaña visible').toHaveCount(1);
    expect(registro.uso).toHaveLength(1);

    await page.keyboard.press('Home');
    await expect(page.getByTestId('tab-vista-evaluacion')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-vista', 'evaluacion');
    expect(registro.operacion, 'volver a una vista no repite la consulta').toHaveLength(1);
  });
});
