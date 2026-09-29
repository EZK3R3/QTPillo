import { expect as expectBase, test, type Locator, type Page } from '@playwright/test';

import {
  CORRIDA_REGISTRADA,
  FIXTURE,
  RUTA_FIXTURE,
  UID,
  continuaComoLaBase,
  identificablesEnDom,
  interceptarMetricas,
  rpcInexistente,
  sesionSintetica,
  type OpcionesMetricas,
  type Registro,
  type Rol,
} from './fixtures/metricas';
import { CLAVE_SESION, CONFIGURADO, violacionesTresModos } from './fixtures/portal-ciudadano';

/**
 * `/backoffice/metricas`, vista Evaluación, SIN datos reales y SIN iniciar sesión: la sesión (validador o administrador)
 * se inyecta en localStorage con un JWT sintético y `rolGuard` lee `perfiles.rol` de la intercepción. Todas las lecturas
 * de PostgREST responden con fixtures sintéticos (`fixtures/metricas.ts`): `evaluaciones_corridas` por rutas JSON del
 * `payload` (benchmark y detectores en sombra), `metricas_evaluacion_continua` con el ejemplo válido del contrato (o 404
 * PGRST202), `evaluaciones_ultima`/`evaluaciones_serie`, metas y vistas en vivo; las RPC de escritura
 * (`registrar_evaluacion_corrida`, `retirar_evaluacion_corrida`) se responden y se registran; cualquier otra escritura se
 * aborta. Nada llega al remoto.
 *
 * Comprueba: Resumen por defecto con origen real (KPIs y mapa de evidencia con medición, sin ceros de relleno: cada celda
 * sin medición dice por qué), aviso de sesgo de verificación, lecturas por ruta JSON sin el `payload` completo; Benchmark
 * (real sin corridas → estado vacío; simulado con las cifras de la corrida y cada % con su n); Detectores en sombra
 * (curva SVG, corte que cambia la matriz 2×2, insignias); Producción (histograma SVG, AUC, intervalos, simulador de
 * umbrales que solo cambia lo que debe) y su respaldo acotado a `MET-NO-DISPONIBLE`; `simulado` etiquetado en cada
 * tarjeta y bloque sin ningún `[data-origen="real"]`; teclado de las pestañas y un solo `tabpanel`; privacidad por nodo
 * de texto; solo SVG (ningún `<canvas>`); axe en claro, oscuro y contraste alto. Corridas del administrador: una sola
 * RPC de registro, «ya existía», archivo inválido sin llamada y retiro con motivo.
 */

const expect = expectBase.configure({ timeout: 20_000 });
/** Contra el build de producción el service worker despacharía las peticiones y `page.route` no las vería. */
test.use({ serviceWorkers: 'block' });
/** axe en cuatro combinaciones por pantalla no cabe en los 30 s por defecto. */
test.describe.configure({ timeout: 180_000 });

/** Día de Bogotá (`AAAA-MM-DD`) de un instante. */
function diaBogota(instante: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instante);
}

/** Los últimos `dias` días de Bogotá, hoy incluido (el rango con que abre cada vista). */
function ultimosDias(dias: number): { desde: string; hasta: string } {
  const hasta = diaBogota(new Date());
  const [a, m, d] = hasta.split('-').map(Number) as [number, number, number];
  return { desde: new Date(Date.UTC(a, m - 1, d - (dias - 1))).toISOString().slice(0, 10), hasta };
}

interface Apertura {
  readonly registro: Registro;
  readonly errores: string[];
}

async function abrirComo(page: Page, rol: Rol, opciones: OpcionesMetricas = {}, ruta = '/backoffice/metricas'): Promise<Apertura> {
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errores.push(m.text());
  });
  page.on('pageerror', (e) => errores.push(e.message));
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [CLAVE_SESION, JSON.stringify(sesionSintetica(rol))] as const);
  const registro = await interceptarMetricas(page, rol, opciones);
  await page.goto(ruta);
  await expect(page.getByTestId('pantalla-metricas')).toBeVisible();
  return { registro, errores };
}

/** Espera a que ninguna celda del mapa ni KPI del Resumen siga pendiente. */
async function esperarResumen(page: Page): Promise<void> {
  await expect(page.getByTestId('kpis-evaluacion')).toBeVisible();
  await expect(page.locator('[data-testid^="evidencia-"][data-estado]')).toHaveCount(48);
  await expect(page.locator('[data-estado="pendiente"]')).toHaveCount(0);
}

/** Las celdas sin medición o que no aplican dicen por qué en palabras, sin un cero de relleno. */
async function celdasSinMedicionHonestas(page: Page): Promise<string[]> {
  const problemas: string[] = [];
  const celdas = page.locator('[data-testid^="evidencia-"][data-estado="sin_medicion"], [data-testid^="evidencia-"][data-estado="no_aplica"]');
  for (const celda of await celdas.all()) {
    const testid = (await celda.getAttribute('data-testid')) ?? '';
    const texto = await celda.innerText();
    if (!/Sin medición|Sin meta|No aplica|No calculable/.test(texto)) problemas.push(`${testid}: sin la etiqueta de estado`);
    if (/(^|\s)0(,0)?\s*%/.test(texto)) problemas.push(`${testid}: cero de relleno`);
    if (texto.replace(/\s+/g, ' ').trim().length < 30) problemas.push(`${testid}: sin la razón`);
  }
  return problemas;
}

/** Recorre un deslizador con el teclado hasta `valor` (flechas: un punto por pulsación). */
async function moverDeslizador(deslizador: Locator, valor: number): Promise<void> {
  await deslizador.focus();
  const actual = Number(await deslizador.inputValue());
  const tecla = valor > actual ? 'ArrowRight' : 'ArrowLeft';
  for (let i = 0; i < Math.abs(valor - actual); i++) await deslizador.press(tecla);
  await expect(deslizador).toHaveValue(String(valor));
}

/** Aserciones comunes de «nada salió de la intercepción». */
function sinFugas(registro: Registro, errores: string[]): void {
  expect(registro.escriturasNoPermitidas).toEqual([]);
  expect(registro.authRed).toEqual([]);
  expect(registro.sinFixture).toEqual([]);
  expect(registro.payloadCompleto, 'nunca el payload completo').toEqual([]);
  // Los errores de consola se evalúan ANTES de inyectar axe: axe-core dispara a propósito la CSP (connect-src).
  expect(errores).toEqual([]);
}

test.describe('métricas del reto · Evaluación con datos interceptados', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env o PUBLIC_SUPABASE_URL (la clave del almacenamiento de la sesión sale de ahí)');
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('Resumen por defecto con origen real: KPIs y mapa de evidencia con medición, sin ceros de relleno, aviso de sesgo; lecturas por ruta JSON sin payload; Benchmark real vacío', async ({ page }) => {
    const { registro, errores } = await abrirComo(page, 'validador');

    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-vista', 'evaluacion');
    await expect(page.getByTestId('ev-selector-origen')).toHaveValue('real');
    await expect(page.getByTestId('selector-particion')).toHaveValue('test');
    await expect(page.getByTestId('tab-metricas-resumen')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('ev-atajo-90')).toHaveAttribute('aria-pressed', 'true');
    await esperarResumen(page);

    // KPIs: los seis, sin esqueletos; los que tienen medición la dicen con su n.
    const kpis = page.getByTestId('kpis-evaluacion');
    for (const kpi of ['kpi-integridad', 'kpi-sospecha', 'kpi-codigo', 'kpi-latencia', 'kpi-evidencia', 'kpi-sombra']) {
      await expect(kpis.getByTestId(kpi), kpi).toBeVisible();
    }
    // Integridad en vivo: 12 expedientes (conteo exacto de v_integridad_cadena), 100 % íntegros, meta del reto cumplida.
    await expect(kpis.getByTestId('kpi-integridad')).toContainText('100,0 %');
    await expect(kpis.getByTestId('kpi-integridad').getByTestId('meta-cumple')).toBeVisible();
    // Sospecha frente a la persona desde la evaluación continua del periodo.
    await expect(kpis.getByTestId('kpi-sospecha')).toContainText('Producción');
    await expect(kpis.getByTestId('kpi-sombra')).toContainText('0 de 3');
    await expect(kpis.getByTestId('kpi-evidencia')).toContainText(/\d+ de 12/);
    await expect(page.getByTestId('aviso-sesgo-verificacion')).toBeVisible();
    await expect(page.getByTestId('aviso-metas-incompletas')).toBeVisible();
    // El validador no tiene el enlace para publicar metas.
    await expect(page.getByTestId('enlace-publicar-metas')).toHaveCount(0);

    // Mapa de evidencia 12 × 4: mediciones reales en Producción y Base en vivo; Benchmark sin corridas reales lo dice.
    const mapa = page.getByTestId('mapa-evidencia');
    await expect(mapa).toHaveAttribute('data-origen', 'real');
    expect(await mapa.locator('[data-estado="medido"]:not([data-testid$="-meta"])').count()).toBeGreaterThanOrEqual(5);
    for (const celda of ['evidencia-fraude-sistema-produccion', 'evidencia-codigo-produccion', 'evidencia-latencia-p95-produccion', 'evidencia-integridad-vivo']) {
      await expect(page.getByTestId(celda), celda).toHaveAttribute('data-estado', 'medido');
    }
    await expect(page.getByTestId('evidencia-codigo-benchmark')).toHaveAttribute('data-estado', 'sin_medicion');
    await expect(page.getByTestId('evidencia-codigo-benchmark')).toContainText('Ninguna corrida reciente de este origen y partición la mide');
    await expect(page.getByTestId('evidencia-fraude-recaptura-produccion')).toHaveAttribute('data-estado', 'no_aplica');
    await expect(page.getByTestId('evidencia-fraude-recaptura-produccion')).toContainText('no etiqueta la categoría de fraude');
    expect(await celdasSinMedicionHonestas(page)).toEqual([]);
    await expect(page.getByTestId('ev-sin-origen')).toContainText('2');

    // Nada simulado con origen real.
    await expect(page.getByTestId('aviso-simulado')).toHaveCount(0);
    await expect(page.getByTestId('aviso-simulado-global')).toHaveCount(0);
    await expect(page.locator('[data-origen="simulado"]')).toHaveCount(0);

    // Lecturas al abrir: la evaluación continua con el origen y los últimos 90 días (sin ciudad, sin p_ciudad_id); el
    // benchmark (50 corridas no retiradas) y un detector por petición (limit 1, bloque no nulo con ->>), por ruta JSON.
    const noventa = ultimosDias(90);
    expect(registro.continua).toEqual([{ p_origen: 'real', p_desde: noventa.desde, p_hasta: noventa.hasta }]);
    const benchmark = registro.lecturasCorridas.filter((l) => l.tipo === 'benchmark');
    expect(benchmark).toHaveLength(1);
    expect(benchmark[0]).toMatchObject({ origen: 'real', particion: 'test', limit: '50', retiradas: 'is.null' });
    expect(benchmark[0]!.select).toContain('fraude:payload->resultados->fraude');
    const sombra = registro.lecturasCorridas.filter((l) => l.tipo === 'sombra');
    expect(sombra.map((l) => l.detector).sort()).toEqual(['ia_generada', 'recaptura', 'splicing']);
    for (const l of sombra) expect(l, l.detector ?? '').toMatchObject({ origen: 'real', particion: 'test', limit: '1', noNulo: 'not.is.null', retiradas: 'is.null' });
    expect(registro.lecturasEvaluaciones, 'la última corrida solo se pide al abrir Benchmark').toEqual([]);
    expect(registro.operacion, 'sin respaldo: la evaluación continua respondió').toEqual([]);
    expect(await identificablesEnDom(page)).toEqual([]);
    await expect(page.locator('canvas')).toHaveCount(0);

    // Benchmark con real: ninguna corrida → estado vacío honesto, sin porcentajes ni tarjetas.
    await page.getByTestId('tab-metricas-benchmark').click();
    await expect(page.getByTestId('estado-vacio-metricas')).toBeVisible();
    await expect(page.locator('[data-testid^="tarjeta-metrica-"]')).toHaveCount(0);
    expect(await page.getByRole('tabpanel').innerText()).not.toMatch(/\d+,\d\s*%/);
    expect(registro.lecturasEvaluaciones).toEqual([{ rpc: 'rpc/evaluaciones_ultima', origen: 'real' }]);

    sinFugas(registro, errores);
    await page.getByTestId('tab-metricas-resumen').click();
    await esperarResumen(page);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('Producción con origen real: histograma SVG, AUC, intervalos de la sospecha y simulador de umbrales (el bajo cambia lo descartado; el alto solo la etiqueta)', async ({ page }) => {
    const { registro, errores } = await abrirComo(page, 'validador');
    await esperarResumen(page);

    await page.getByTestId('tab-metricas-produccion').click();
    const panel = page.getByTestId('panel-produccion');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('data-origen', 'real');
    await expect(page.getByTestId('produccion-sesgo')).toBeVisible();
    await expect(page.getByTestId('prod-universo')).toContainText('18');
    await expect(page.getByTestId('triage-auc')).toBeVisible();
    await expect(page.getByTestId('triage-auc')).toContainText(/IC|n = /);
    await expect(page.getByTestId('prod-umbrales')).toContainText('40');
    await expect(page.getByTestId('prod-umbrales')).toContainText('70');
    const triage = page.getByTestId('grafica-triage');
    await expect(triage.locator('svg').first()).toBeVisible();
    await expect(triage.locator('canvas')).toHaveCount(0);
    await expect(page.getByTestId('intervalos-sospecha')).toBeVisible();
    await expect(page.getByTestId('intervalos-sospecha')).toContainText(/Precisión/);
    await expect(page.getByTestId('matriz-codigos')).toBeVisible();
    await expect(page.getByTestId('tabla-etapas')).toBeAttached();
    await expect(page.getByTestId('tabla-senales')).toBeAttached();
    await expect(page.getByTestId('produccion-respaldo')).toHaveCount(0);

    // Simulador: umbrales vigentes del perfil (40 y 70). Con el bajo en 40 nada decidido queda por debajo.
    const bajo = page.getByTestId('sim-bajo');
    const alto = page.getByTestId('sim-alto');
    await expect(bajo).toHaveValue('40');
    await expect(alto).toHaveValue('70');
    await expect(page.getByTestId('sim-aprobaciones-perdidas')).toHaveText('0');
    await expect(page.getByTestId('sim-trabajo-ahorrado')).toHaveText('0');
    await expect(page.getByTestId('sim-restablecer')).toBeDisabled();
    const carga = await page.getByTestId('sim-carga').innerText();

    // Bajo en 50: los dos rechazos por manipulación (scores 44 y 48) ya no llegarían a una persona; ninguna aprobación se pierde.
    await moverDeslizador(bajo, 50);
    await expect(bajo).toHaveAttribute('aria-valuetext', '50 puntos');
    await expect(page.getByTestId('sim-trabajo-ahorrado')).toHaveText('2');
    await expect(page.getByTestId('sim-aprobaciones-perdidas')).toHaveText('0');
    await expect(page.getByTestId('sim-carga')).not.toHaveText(carga);
    // Bajo en 65: además se descartarían las dos aprobaciones con score 61.
    await moverDeslizador(bajo, 65);
    await expect(page.getByTestId('sim-aprobaciones-perdidas')).toHaveText('2');
    await expect(page.getByTestId('sim-restablecer')).toBeEnabled();

    // El alto solo cambia la etiqueta entre «revisar» y «aceptar»: lo descartado y la carga no se mueven.
    const antes = {
      perdidas: await page.getByTestId('sim-aprobaciones-perdidas').innerText(),
      ahorrado: await page.getByTestId('sim-trabajo-ahorrado').innerText(),
      carga: await page.getByTestId('sim-carga').innerText(),
      sinVerificar: await page.getByTestId('sim-sin-verificar').innerText(),
      nota: await page.getByTestId('sim-nota-alto').innerText(),
    };
    await moverDeslizador(alto, 80);
    await expect(page.getByTestId('sim-nota-alto')).not.toHaveText(antes.nota);
    await expect(page.getByTestId('sim-aprobaciones-perdidas')).toHaveText(antes.perdidas);
    await expect(page.getByTestId('sim-trabajo-ahorrado')).toHaveText(antes.ahorrado);
    await expect(page.getByTestId('sim-carga')).toHaveText(antes.carga);
    await expect(page.getByTestId('sim-sin-verificar')).toHaveText(antes.sinVerificar);

    await page.getByTestId('sim-restablecer').click();
    await expect(bajo).toHaveValue('40');
    await expect(alto).toHaveValue('70');
    await expect(page.getByTestId('sim-trabajo-ahorrado')).toHaveText('0');

    // Solo simula: ninguna escritura, una sola lectura de la evaluación continua.
    expect(registro.continua).toHaveLength(1);
    expect(registro.autorizacionesMetricas.every((a) => a.startsWith('Bearer ') && a.includes('.'))).toBe(true);
    const sujeto = JSON.parse(Buffer.from(registro.autorizacionesMetricas[0]!.split('.')[1]!, 'base64url').toString('utf8')) as { sub?: string };
    expect(sujeto.sub, 'la RPC viaja con el JWT de la sesión del personal').toBe(UID.validador);
    expect(await identificablesEnDom(page)).toEqual([]);
    await expect(page.locator('canvas')).toHaveCount(0);
    sinFugas(registro, errores);
    expect(await violacionesTresModos(page)).toEqual([]);
  });

  test('respaldo acotado: sin la función (404 PGRST202) Producción cae a metricas_operacion; otro error (MET-CONTRATO) se muestra y no cae', async ({ page }) => {
    const { registro } = await abrirComo(page, 'validador', { continua: rpcInexistente('metricas_evaluacion_continua') });
    await esperarResumen(page);
    await page.getByTestId('tab-metricas-produccion').click();
    await expect(page.getByTestId('produccion-respaldo')).toBeVisible();
    await expect(page.getByTestId('aviso-produccion-respaldo')).toContainText('metricas_evaluacion_continua');
    await expect(page.getByTestId('prod-respaldo-sospecha')).toBeVisible();
    await expect(page.getByTestId('prod-respaldo-codigo')).toBeVisible();
    await expect(page.getByTestId('grafica-triage')).toHaveCount(0);
    await expect(page.getByTestId('simulador-umbrales')).toHaveCount(0);
    const noventa = ultimosDias(90);
    expect(registro.continua).toEqual([{ p_origen: 'real', p_desde: noventa.desde, p_hasta: noventa.hasta }]);
    expect(registro.operacion, 'el respaldo pide lo mismo a metricas_operacion').toEqual([{ p_origen: 'real', p_desde: noventa.desde, p_hasta: noventa.hasta }]);
    // Las celdas de Producción del mapa salen del respaldo y lo dicen.
    await expect(page.getByTestId('evidencia-fraude-sistema-produccion')).toContainText('metricas_operacion');
    await expect(page.getByTestId('evidencia-latencia-p95-produccion')).toContainText('evaluación continua');
    expect(registro.escriturasNoPermitidas).toEqual([]);

    // Otro error: la base responde otro origen que el pedido → MET-CONTRATO, sin respaldo ni cifras.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    const otro = await interceptarMetricas(page, 'validador', {
      continua: (argumentos) => ({ cuerpo: { ...(continuaComoLaBase(argumentos).cuerpo as object), origen: 'simulado' } }),
    });
    await page.reload();
    await page.getByTestId('tab-metricas-produccion').click();
    await expect(page.getByTestId('error-produccion')).toContainText('MET-CONTRATO');
    await expect(page.getByTestId('produccion-respaldo')).toHaveCount(0);
    await expect(page.getByTestId('prod-universo')).toHaveCount(0);
    expect(otro.continua).toHaveLength(1);
    expect(otro.operacion, 'MET-CONTRATO no cae al respaldo').toEqual([]);
  });

  test('simulado: aviso global, cada tarjeta, gráfica y bloque etiquetados y ningún [data-origen="real"]; Benchmark con la corrida (n y metas); sombra con curva, corte y matriz; Evolución y En vivo', async ({ page }) => {
    const { registro, errores } = await abrirComo(page, 'validador');
    await esperarResumen(page);

    await page.getByTestId('ev-selector-origen').selectOption('simulado');
    await expect(page.getByTestId('aviso-simulado-global')).toBeVisible();
    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-origen', 'simulado');
    await esperarResumen(page);

    // Resumen: cada KPI con medición lleva la insignia; cada celda medida del mapa también; nada real.
    await expect(page.getByTestId('mapa-evidencia')).toHaveAttribute('data-origen', 'simulado');
    for (const kpi of ['kpi-integridad', 'kpi-codigo', 'kpi-latencia', 'kpi-sospecha', 'kpi-evidencia', 'kpi-sombra']) {
      await expect(page.getByTestId(kpi).getByTestId('aviso-simulado'), kpi).toBeVisible();
    }
    // La columna Meta es la meta publicada (sin origen); las mediciones son las de Benchmark, Producción y Base en vivo.
    const medidas = page.locator('[data-testid^="evidencia-"][data-estado="medido"]:not([data-testid$="-meta"])');
    expect(await medidas.count()).toBeGreaterThanOrEqual(5);
    for (const celda of await medidas.all()) {
      await expect(celda.getByTestId('aviso-simulado'), (await celda.getAttribute('data-testid')) ?? '').toBeVisible();
    }
    // Base en vivo no tiene variante simulada: no aplica.
    await expect(page.getByTestId('evidencia-integridad-vivo')).toHaveAttribute('data-estado', 'no_aplica');
    // Benchmark del Resumen: la corrida simulada (F1 de recaptura desde vp/fp/fn con su n).
    await expect(page.getByTestId('evidencia-fraude-recaptura-benchmark')).toHaveAttribute('data-estado', 'medido');
    expect(await celdasSinMedicionHonestas(page)).toEqual([]);
    await expect(page.locator('[data-origen="real"]')).toHaveCount(0);

    // Todas las lecturas tras el cambio piden simulado; ninguna se repite con real.
    const noventa = ultimosDias(90);
    expect(registro.continua).toEqual([
      { p_origen: 'real', p_desde: noventa.desde, p_hasta: noventa.hasta },
      { p_origen: 'simulado', p_desde: noventa.desde, p_hasta: noventa.hasta },
    ]);
    expect(registro.lecturasCorridas.filter((l) => l.tipo !== 'lista').map((l) => l.origen)).toEqual(['real', 'real', 'real', 'real', 'simulado', 'simulado', 'simulado', 'simulado']);

    // Producción simulada: insignia en cada bloque y en el simulador.
    await page.getByTestId('tab-metricas-produccion').click();
    await expect(page.getByTestId('panel-produccion')).toHaveAttribute('data-origen', 'simulado');
    for (const tarjeta of ['prod-universo', 'prod-sospecha', 'triage-auc', 'prod-codigo', 'prod-latencia']) {
      await expect(page.getByTestId(tarjeta).getByTestId('aviso-simulado'), tarjeta).toBeVisible();
    }
    await expect(page.getByTestId('simulador-umbrales').getByTestId('aviso-simulado')).toBeVisible();
    await expect(page.getByTestId('simulador-umbrales')).toHaveAttribute('data-origen', 'simulado');
    for (const bloque of await page.getByTestId('panel-produccion').locator('section.bloque').all()) {
      await expect(bloque.getByTestId('aviso-simulado').first()).toBeVisible();
    }

    // Detectores en sombra: curva SVG, insignias, corte declarado 0,5 y matriz 2×2 que cambia con el corte.
    await page.getByTestId('tab-metricas-sombra').click();
    const recaptura = page.getByTestId('sombra-recaptura');
    await expect(recaptura.getByTestId('insignia-sombra')).toBeVisible();
    await expect(recaptura.getByTestId('insignia-no-oficial')).toBeVisible();
    await expect(recaptura.getByTestId('aviso-simulado').first()).toBeVisible();
    await expect(page.getByTestId('grafica-curva-recaptura').locator('svg').first()).toBeVisible();
    await expect(page.getByTestId('grafica-curva-recaptura').getByTestId('aviso-simulado')).toBeVisible();
    await expect(page.getByTestId('selector-corte')).toHaveValue('0.5');
    const matriz = page.getByTestId('matriz-confusion-recaptura');
    await expect(matriz).toContainText('24');
    const conCorteDeclarado = await matriz.innerText();
    await page.getByTestId('selector-corte').selectOption('0.3');
    await expect(matriz).not.toHaveText(conCorteDeclarado);
    await expect(matriz).toContainText('14');
    await expect(matriz).not.toContainText('24');
    await expect(page.getByTestId('sombra-ia_generada').getByTestId('insignia-sombra')).toBeVisible();
    await expect(page.getByTestId('intervalos-candidatos-ia')).toBeVisible();
    await expect(page.getByTestId('sombra-splicing-localizacion')).toBeVisible();
    await expect(page.getByTestId('lista-excluidos')).toBeVisible();
    await expect(page.locator('[data-testid$="-vacio"][data-testid^="sombra-"]')).toHaveCount(0);

    // Benchmark: la última corrida simulada, con «(simulado)» en cada tarjeta y gráfica y cada % con su n.
    await page.getByTestId('tab-metricas-benchmark').click();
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
    // Latencias por etapa: mancuernas p50–p95 en HTML (no ECharts) con cifras explícitas, badge y título con sufijo.
    const latencias = page.getByTestId('lista-latencias');
    await expect(latencias).toBeVisible();
    await expect(latencias.getByTestId('aviso-simulado')).toBeVisible();
    await expect(latencias.locator('h3')).toContainText('(simulado)');
    await expect(latencias).toContainText('p50');
    await expect(latencias).toContainText('p95');
    await expect(latencias.getByTestId('intervalos-latencias')).toHaveAttribute('data-escala', 'log');
    await expect(latencias.locator('canvas')).toHaveCount(0);
    // Meta de latencia p95 · clasificacion_vlm ≤ 5.000 ms frente a 2.500 ms: cumple.
    await expect(page.getByTestId('metas-latencia').getByTestId('meta-cumple')).toContainText('2.500 ms');
    await expect(page.getByTestId('metas-fraude').getByTestId('sin-meta')).toBeVisible();
    await page.getByTestId('tabla-fraude-alternar').click();
    const tablaFraude = page.getByTestId('tabla-fraude').locator('table');
    await expect(tablaFraude).toBeVisible();
    await expect(tablaFraude).toContainText('Recaptura');
    await expect(tablaFraude).toContainText('84,2 %');
    await expect(tablaFraude).toContainText('—');
    expect(registro.lecturasEvaluaciones).toEqual([{ rpc: 'rpc/evaluaciones_ultima', origen: 'simulado' }]);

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

    // Nunca se mezcló real con simulado en pantalla.
    await expect(page.locator('[data-origen="real"]')).toHaveCount(0);
    expect(await identificablesEnDom(page)).toEqual([]);
    await expect(page.locator('canvas')).toHaveCount(0);
    sinFugas(registro, errores);

    for (const pestana of ['tab-metricas-sombra', 'tab-metricas-benchmark'] as const) {
      await page.getByTestId(pestana).click();
      await expect(page.getByRole('tabpanel')).toHaveCount(1);
      expect(await violacionesTresModos(page), pestana).toEqual([]);
    }
  });

  test('teclado: las cuatro pestañas de vista se recorren con flechas, Inicio y Fin (con vuelta) y Enter activa; las secciones de la evaluación también; siempre un solo tabpanel', async ({ page }) => {
    const { registro, errores } = await abrirComo(page, 'validador');
    await esperarResumen(page);
    await expect(page.getByRole('tabpanel')).toHaveCount(1);

    await page.getByTestId('tab-vista-evaluacion').focus();
    for (const vista of ['operacion', 'impacto', 'uso', 'evaluacion']) {
      await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId(`tab-vista-${vista}`), vista).toBeFocused();
    }
    await page.keyboard.press('End');
    await expect(page.getByTestId('tab-vista-uso')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('tab-vista-impacto')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/[?&]vista=impacto(&|$)/);
    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-vista', 'impacto');
    await expect(page.getByTestId('tab-vista-impacto')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('panel-impacto')).toBeVisible();
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await expect(page.getByRole('tabpanel')).toHaveAttribute('id', 'panel-vista-impacto');

    await page.keyboard.press('Home');
    await expect(page.getByTestId('tab-vista-evaluacion')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).not.toHaveURL(/vista=/);
    await expect(page.getByTestId('pantalla-metricas')).toHaveAttribute('data-vista', 'evaluacion');
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    expect(registro.continua, 'volver a Evaluación no repite la consulta').toHaveLength(1);

    // Secciones de la evaluación: flechas con vuelta y clic para activar.
    await page.getByTestId('tab-metricas-resumen').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('tab-metricas-en-vivo')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(page.getByTestId('tab-metricas-resumen')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('tab-metricas-produccion')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('tab-metricas-produccion')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toHaveCount(1);
    await expect(page.getByRole('tabpanel')).toHaveAttribute('id', 'panel-produccion');
    sinFugas(registro, errores);
  });

  test('el administrador registra la corrida simulada con una sola RPC, la segunda carga se reporta como existente, un archivo inválido no llama a la base y retirar exige motivo', async ({ page }) => {
    const { registro, errores } = await abrirComo(page, 'administrador');
    await esperarResumen(page);
    await expect(page.getByTestId('enlace-publicar-metas')).toBeVisible();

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

    // Registrar y retirar releen el benchmark y la sombra por ruta JSON, nunca el payload completo.
    expect(registro.lecturasCorridas.filter((l) => l.tipo === 'benchmark').length).toBeGreaterThanOrEqual(3);
    sinFugas(registro, errores);
    expect(await violacionesTresModos(page)).toEqual([]);
  });
});
