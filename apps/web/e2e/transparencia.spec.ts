import { readFileSync } from 'node:fs';

import { expect as expectBase, test, type Page, type Route } from '@playwright/test';

import { valorEjemplo } from './fixtures/metricas';
import {
  CLAVE_PUBLICA,
  CONFIGURADO,
  PORCENTAJE,
  VOCABULARIO_MOTOR,
  interceptarPortal,
  inyectarSesion,
  sembrarDecisionPrivacidad,
  violacionesTresModos,
  volcarDom,
} from './fixtures/portal-ciudadano';
import { SUPERFICIE } from './fixtures/superficie';

/**
 * `/transparencia` (reto1-metricas-web R5.3; cierre R6.1), grupo A: sin sesión, y el resumen «El piloto en cifras» de la
 * bandeja del backoffice, grupo B1: sesión sintética del validador con PostgREST interceptado, sin inicios de sesión.
 * `estadisticas_publicas()` se intercepta y responde con el ejemplo válido de `estadisticas_publicas.v1` (k = 5, cifras
 * suprimidas por privacidad en `por_codigo` y `por_mes`), así que nada depende de las cifras reales.
 *
 * - Cifras ocultas por privacidad como «oculta por privacidad» (nunca cero ni «menos de k»: la supresión complementaria
 *   oculta también cifras grandes) y sin barra, nota de redondeo a múltiplos de 5, «X de Y» íntegros, mediana en horas,
 *   sin porcentajes ni vocabulario del motor. Aprobados y rechazados se explican como la decisión de una persona sobre
 *   el reporte, nunca sobre la infracción.
 * - Datos abiertos: CSV RFC 4180 (cabecera, CRLF, columna `suprimido`) y JSON con la fuente, las condiciones y la
 *   instantánea tal cual, generados en el navegador sin otra petición.
 * - Estados honestos: sin instantánea, todo suprimido y forma inesperada (`TRA-CONTRATO`).
 * - En la bandeja del backoffice, «El piloto en cifras» va arriba de los filtros y de la lista, llega diferido con una
 *   sola lectura, sin porcentajes ni vocabulario del motor, y «Ver métricas» lleva a `/backoffice/metricas`. Que no se
 *   pida nada antes de tiempo lo cubre `bandeja.component.spec.ts` (`DeferBlockBehavior.Manual`).
 *
 */

const expect = expectBase.configure({ timeout: 15_000 });
/** axe en cuatro combinaciones por pantalla (claro, oscuro y contraste alto en los dos) no cabe en los 30 s por defecto. */
test.describe.configure({ timeout: 120_000 });

interface Cifra {
  n: number | null;
  suprimido: boolean;
}

interface EstadisticasPublicas {
  version: number;
  generado_en: string;
  k: number;
  totales: Record<string, Cifra>;
  ultimos_30_dias: Record<string, Cifra>;
  mediana_horas_decision_90d: number | null;
  integridad: { expedientes: Cifra; integros: Cifra };
  por_codigo: ({ codigo: string } & Cifra)[];
  por_mes: { mes: string; recibidos: Cifra; aprobados: Cifra }[];
}

const EJEMPLO = valorEjemplo<EstadisticasPublicas>('estadisticas_publicas.v1');
const DIA = EJEMPLO.generado_en.slice(0, 10);

interface RegistroCifras {
  /** Método de cada llamada a `estadisticas_publicas` (la RPC; supabase-js la llama con POST). */
  readonly llamadas: string[];
  /** `Authorization` de cada llamada: sin sesión, nunca un JWT de persona. */
  readonly autorizaciones: string[];
  /** Cualquier otra escritura a PostgREST desde las pantallas públicas. */
  readonly otrasEscrituras: string[];
}

/** Intercepta `rpc/estadisticas_publicas` con `cuerpo` (por defecto el ejemplo válido) y vigila el resto de PostgREST. */
async function interceptarCifras(page: Page, cuerpo: unknown = EJEMPLO): Promise<RegistroCifras> {
  const registro: RegistroCifras = { llamadas: [], autorizaciones: [], otrasEscrituras: [] };
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (/\/rest\/v1\//.test(url.pathname) && !/\/rpc\/estadisticas_publicas$/.test(url.pathname) && !['GET', 'HEAD', 'OPTIONS'].includes(r.method())) {
      registro.otrasEscrituras.push(`${r.method()} ${url.pathname}`);
    }
  });
  await page.route('**/rest/v1/rpc/estadisticas_publicas**', async (route: Route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' } });
    }
    registro.llamadas.push(peticion.method());
    registro.autorizaciones.push(peticion.headers()['authorization'] ?? '');
    return route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(cuerpo) });
  });
  return registro;
}

/** Instantánea con todas las cifras suprimidas (pocos reportes reales: lo esperado en el remoto de desarrollo). */
function todoSuprimido(): EstadisticasPublicas {
  const suprimida = (): Cifra => ({ n: null, suprimido: true });
  const periodo = () => Object.fromEntries(Object.keys(EJEMPLO.totales).map((k) => [k, suprimida()]));
  return {
    ...EJEMPLO,
    totales: periodo(),
    ultimos_30_dias: periodo(),
    mediana_horas_decision_90d: null,
    integridad: { expedientes: suprimida(), integros: suprimida() },
    por_codigo: EJEMPLO.por_codigo.map((f) => ({ codigo: f.codigo, ...suprimida() })),
    por_mes: EJEMPLO.por_mes.map((m) => ({ mes: m.mes, recibidos: suprimida(), aprobados: suprimida() })),
  };
}

test.describe('/transparencia: cifras públicas con supresión por k (R5.3)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env: sin proyecto configurado las cifras no se consultan');

  test('tarjetas, «oculta por privacidad» en lo suprimido, íntegros «X de Y», mediana, barras con su tabla; sin % ni vocabulario del motor; una sola lectura; axe tres modos', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    const registro = await interceptarCifras(page);
    await page.goto('/transparencia');
    await expect(page.getByTestId('pantalla-transparencia')).toBeVisible();
    await expect(page.getByTestId('cifra-recibidos')).toBeVisible();

    await expect(page.getByTestId('cifra-recibidos')).toContainText('148');
    await expect(page.getByTestId('cifra-recibidos')).toContainText('Últimos 30 días: 95.');
    await expect(page.getByTestId('cifra-aprobados')).toContainText('71');
    await expect(page.getByTestId('cifra-decididos-por-persona')).toContainText('96');
    await expect(page.getByTestId('cifra-no-verificables')).toContainText('31');
    await expect(page.getByTestId('cifra-integridad')).toContainText('148 de 148');
    await expect(page.getByTestId('cifra-mediana-decision')).toContainText('18,5 horas');
    // Quien revisa aprueba o no el reporte como evidencia; la infracción la establece la autoridad de tránsito.
    await expect(page.getByTestId('cifra-aprobados')).toContainText('Una persona aprobó el reporte.');
    await expect(page.getByTestId('cifra-rechazados')).toContainText('Una persona revisó el reporte y decidió que no sigue adelante.');
    await expect(page.locator('main'), 'ninguna cifra atribuye a quien revisa la confirmación de una infracción').not.toContainText(/confirm\S* la infracci/i);

    // Una cifra oculta (por k o por supresión complementaria) dice «oculta por privacidad», nunca 0 ni «menos de k» (la
    // complementaria también oculta cifras grandes), y no pinta barra: ni siquiera una pista vacía que se lea como cero.
    const k = String(EJEMPLO.k);
    for (const testid of ['codigo-c14', 'codigo-otros']) {
      await expect(page.getByTestId(testid), testid).toHaveAttribute('data-suprimida', 'true');
      await expect(page.getByTestId(testid), testid).toContainText('oculta por privacidad');
      await expect(page.getByTestId(testid), testid).not.toContainText('menos de');
      await expect(page.getByTestId(testid).locator('.pista'), testid).toHaveCount(0);
    }
    await expect(page.getByTestId('codigo-c02')).toContainText('40');
    await expect(page.getByTestId('codigo-c02').locator('.pista'), 'una cifra publicada conserva su barra').toHaveCount(1);
    await expect(page.getByTestId('mes-2026-07')).toContainText('Recibidos: oculta por privacidad');
    await expect(page.getByTestId('mes-2026-07').locator('.pista'), 'julio: recibidos y aprobados ocultos, sin barras').toHaveCount(0);
    await expect(page.getByTestId('mes-2026-09')).toContainText('Recibidos: 87');
    await expect(page.getByTestId('mes-2026-09').locator('.pista'), 'septiembre: recibidos y aprobados publicados, dos barras').toHaveCount(2);
    await expect(page.getByTestId('nota-k')).toContainText(`no publicamos una cifra con menos de ${k} reportes`);
    await expect(page.getByTestId('nota-k')).toContainText('redondeadas al múltiplo de 5 más cercano');
    await expect(page.getByTestId('nota-redondeo')).toContainText('Cifras aproximadas, redondeadas a múltiplos de 5.');
    await expect(page.getByTestId('cifras-generado')).toContainText('Cálculo del');
    await page.getByTestId('tabla-codigos').locator('summary').click();
    await expect(page.getByTestId('tabla-codigos').locator('tbody tr')).toHaveCount(EJEMPLO.por_codigo.length);

    const dom = await volcarDom(page);
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    expect(await page.locator('main').innerText()).not.toMatch(PORCENTAJE);
    expect(registro.llamadas, 'una sola lectura de la instantánea').toHaveLength(1);
    // Sin sesión: la clave pública (o nada con `sb_publishable_`), nunca el JWT de una persona. Comparación booleana: la
    // clave no se imprime aunque la prueba falle.
    expect(registro.autorizaciones.every((a) => a === '' || a === `Bearer ${CLAVE_PUBLICA}`), 'sin sesión de persona').toBe(true);
    expect(registro.otrasEscrituras).toEqual([]);
    for (const [testid, ruta] of [
      ['lnk-asi-cuidamos', '/infracciones/transparencia'],
      ['lnk-como-funciona', '/como-funciona'],
      ['lnk-centro-privacidad', '/privacidad'],
    ] as const) {
      await expect(page.getByTestId(testid), testid).toHaveAttribute('href', ruta);
    }
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('datos abiertos: CSV RFC 4180 con la columna «suprimido» y JSON con fuente, condiciones e instantánea, sin otra petición', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    const registro = await interceptarCifras(page);
    await page.goto('/transparencia');
    await expect(page.getByTestId('datos-abiertos-ficha')).toBeVisible();
    await expect(page.getByTestId('lnk-derechos-datos')).toHaveAttribute('href', '/derechos-de-autor');

    const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-descargar-csv').click()]);
    expect(csv.suggestedFilename()).toBe(`cifras-publicas-qtpillo-${DIA}.csv`);
    const textoCsv = readFileSync(await csv.path(), 'utf8');
    const lineas = textoCsv.split('\r\n');
    expect(textoCsv.endsWith('\r\n'), 'registros terminados en CRLF').toBe(true);
    expect(textoCsv.replace(/\r\n/g, '')).not.toMatch(/\n/);
    expect(lineas[0]).toBe('seccion,periodo,categoria,n,suprimido,generado_en,fuente');
    expect(lineas).toContain(`totales,piloto,recibidos,148,false,${EJEMPLO.generado_en},"QTPillo, piloto operado por Quipux"`);
    expect(lineas).toContain(`aprobados_por_codigo,piloto,C.14,,true,${EJEMPLO.generado_en},"QTPillo, piloto operado por Quipux"`);
    expect(lineas).toContain(`por_mes,2026-07,recibidos,,true,${EJEMPLO.generado_en},"QTPillo, piloto operado por Quipux"`);

    const [json] = await Promise.all([page.waitForEvent('download'), page.getByTestId('btn-descargar-json').click()]);
    expect(json.suggestedFilename()).toBe(`cifras-publicas-qtpillo-${DIA}.json`);
    const documento = JSON.parse(readFileSync(await json.path(), 'utf8')) as Record<string, unknown>;
    expect(documento).toMatchObject({
      fuente: 'QTPillo, piloto operado por Quipux',
      cita: 'Fuente: QTPillo, piloto operado por Quipux',
      politica: '/derechos-de-autor',
      contrato: 'estadisticas_publicas.v1',
      generado_en: EJEMPLO.generado_en,
    });
    expect(String(documento['condiciones'])).toContain('No contienen datos personales.');
    expect(documento['cifras'], 'la instantánea tal cual').toEqual(EJEMPLO);
    expect(registro.llamadas, 'las descargas no vuelven a pedir').toHaveLength(1);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => /cifras/.test(k))), 'nada de las cifras se guarda en el dispositivo').toEqual([]);
  });

  test('estados honestos: sin instantánea, todo suprimido y forma inesperada (TRA-CONTRATO) con «Intentar de nuevo»', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await interceptarCifras(page, null);
    await page.goto('/transparencia');
    await expect(page.getByTestId('cifras-sin-datos')).toContainText('Aún no hay cifras publicadas');
    await expect(page.getByTestId('btn-descargar-csv')).toBeDisabled();
    await expect(page.getByTestId('datos-abiertos-sin-datos')).toBeVisible();

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await interceptarCifras(page, todoSuprimido());
    await page.reload();
    await expect(page.getByTestId('cifras-suprimidas')).toContainText('Aún no hay suficientes datos');
    await expect(page.getByTestId('cifra-recibidos')).toHaveCount(0);
    expect(await page.locator('main').innerText(), 'nunca un cero en lugar de una cifra oculta').not.toMatch(/\b0 reportes\b/);

    // El ejemplo inválido del contrato (k = 3, `score_promedio` en la raíz, cifras publicadas bajo k): fallo cerrado.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await interceptarCifras(page, valorEjemplo('estadisticas_publicas.v1', 'invalido'));
    await page.reload();
    const error = page.getByTestId('cifras-error');
    await expect(error).toContainText('TRA-CONTRATO');
    await expect(page.getByTestId('btn-reintentar-cifras')).toBeVisible();
    await expect(page.getByTestId('cifra-recibidos')).toHaveCount(0);
    const dom = await volcarDom(page);
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    expect(dom).not.toContain('71,4');
  });
});

test.describe('«El piloto en cifras» en la bandeja del backoffice', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env (la clave de la sesión sale de PUBLIC_SUPABASE_URL)');
  test.skip(() => SUPERFICIE === 'portal', 'La superficie portal no tiene backoffice');

  test('arriba de los filtros, una sola lectura diferida, sin % ni vocabulario del motor; «Ver métricas» lleva a /backoffice/metricas', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    await interceptarPortal(page, { perfil: 'validador', restoVacio: true });
    await inyectarSesion(page, 'validador');
    const registro = await interceptarCifras(page);
    await page.goto('/backoffice');
    await expect(page.getByTestId('bandeja')).toBeVisible();

    const resumen = page.getByTestId('resumen-cifras');
    await expect(resumen).toHaveAttribute('data-estado', 'lista');
    await expect(resumen.getByRole('heading', { name: 'El piloto en cifras' })).toBeVisible();
    await expect(page.getByTestId('resumen-cifra-recibidos')).toContainText('148');
    await expect(page.getByTestId('resumen-cifra-integros')).toContainText('148 de 148');
    expect(await resumen.innerText()).not.toMatch(PORCENTAJE);
    expect(await resumen.evaluate((el) => el.textContent ?? '')).not.toMatch(VOCABULARIO_MOTOR);
    expect(registro.llamadas, 'una sola lectura de las cifras').toHaveLength(1);
    expect(registro.otrasEscrituras).toEqual([]);

    const cajaResumen = await resumen.boundingBox();
    const cajaFiltros = await page.getByTestId('filtro-en_revision').boundingBox();
    expect(cajaResumen && cajaFiltros && cajaResumen.y + cajaResumen.height <= cajaFiltros.y, 'el resumen va arriba de los filtros').toBe(true);

    await page.getByTestId('lnk-resumen-cifras').click();
    await expect(page).toHaveURL(/\/backoffice\/metricas$/);
  });
});
