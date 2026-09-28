import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { Validator } from '@cfworker/json-schema';
import { expect as expectBase, test, type Page } from '@playwright/test';

import { VERIFICACION_INTEGRA } from '../src/app/funcionalidades/verificacion/verificacion.fixtures';
import {
  EXPEDIENTE_SINTETICO,
  aceptarAviso,
  avisoSintetico,
  interceptarCaptura,
  tomarFotoYRevisar,
  type ServidorCaptura,
} from './fixtures/captura-sintetica';
import {
  CLAVE_PUBLICA,
  CONFIGURADO,
  DECISION_MEDICION,
  REPORTE,
  UID,
  URL_SUPABASE,
  historialSintetico,
  interceptarPortal,
  inyectarSesion,
  sembrarDecisionPrivacidad,
  sesionPortal,
} from './fixtures/portal-ciudadano';

/**
 * Medición de uso anónima y opcional (DA-65; reto1-metricas-web R5.2 y R5.5; cierre R6.1 y R6.2), grupos A y B1: ningún
 * inicio de sesión real y ningún evento llega a la base (la RPC se intercepta y responde aquí).
 *
 * - Sin decisión (y con «Solo lo necesario») no sale ninguna petición a `rpc/registrar_eventos_uso` en la portada, las
 *   infracciones ni la verificación, aunque la página se oculte o se cierre.
 * - Sin decisión, una captura completa en `/reportar` (del aviso al envío confirmado, con sesión sintética y la base
 *   simulada de `fixtures/captura-sintetica.ts`) tampoco emite ninguna; con permiso, la misma captura emite su embudo.
 * - Con permiso: el lote sale al ocultarse la página con la clave pública en `apikey`, sin el JWT de la persona (con una
 *   clave `sb_publishable_…` no hay `Authorization`; con la anon heredada, `Authorization` es esa misma clave), sin
 *   cookies ni `Referer`; el cuerpo es `{ p_lote }` válido frente a `eventos_uso.v1`, con las rutas como patrón
 *   (`/mis-reportes/:id`, nunca el identificador) y sin identificadores de la persona ni del reporte; cada carga es
 *   una visita nueva.
 * - Retirar el permiso descarta lo pendiente: después no sale nada, ni al ocultarse ni al vencer el intervalo.
 */

const expect = expectBase.configure({ timeout: 15_000 });
/** axe en cuatro combinaciones por pantalla (claro, oscuro y contraste alto en los dos) no cabe en los 30 s por defecto. */
test.describe.configure({ timeout: 120_000 });
/** Cámara falsa de Chromium para la captura de «medición en la captura»; las demás pruebas no piden la cámara. */
test.use({ launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });
const RAIZ_MONOREPO = resolve(process.cwd(), '..', '..');
const ESQUEMA_EVENTOS = JSON.parse(readFileSync(resolve(RAIZ_MONOREPO, 'packages/contracts/schemas/eventos_uso.v1.json'), 'utf8')) as object;
const validador = new Validator(ESQUEMA_EVENTOS, '2020-12', false);
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID_EN_TEXTO = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** El intervalo de vaciado de la cola en memoria (`INTERVALO_VACIADO_MS`) más un margen. */
const ESPERA_INTERVALO_MS = 11_500;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'apikey, authorization, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
};

interface EnvioMedicion {
  readonly url: string;
  readonly cabeceras: Record<string, string>;
  readonly cuerpo: string;
}

/** Intercepta `rpc/registrar_eventos_uso` y responde como la base; devuelve cada envío con sus cabeceras y su cuerpo. */
async function vigilarMedicion(page: Page): Promise<EnvioMedicion[]> {
  const envios: EnvioMedicion[] = [];
  await page.route('**/rest/v1/rpc/registrar_eventos_uso**', async (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const cuerpo = peticion.postData() ?? '';
    envios.push({ url: peticion.url(), cabeceras: await peticion.allHeaders(), cuerpo });
    let aceptados = 0;
    try {
      aceptados = (JSON.parse(cuerpo) as { p_lote?: { eventos?: unknown[] } }).p_lote?.eventos?.length ?? 0;
    } catch {
      aceptados = 0;
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: CORS,
      body: JSON.stringify({ aceptados, descartados: 0, motivo: null }),
    });
  });
  return envios;
}

/** La página pasa a segundo plano (`visibilitychange` con `visibilityState = hidden`): el recolector vacía su cola. */
async function ocultarPagina(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

/** Vuelve a primer plano (quita la sustitución de `visibilityState`). */
async function mostrarPagina(page: Page): Promise<void> {
  await page.evaluate(() => {
    delete (document as unknown as Record<string, unknown>)['visibilityState'];
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function cerrarPagina(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
}

interface LoteEnviado {
  readonly version: number;
  readonly visita_id: string;
  readonly cliente_version: string;
  readonly contexto: Record<string, string>;
  readonly eventos: { readonly tipo: string; readonly ruta: string }[];
}

test.describe('medición de uso (DA-65, R5.2)', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env: sin proyecto configurado la medición no existe');

  test('sin decisión y con «Solo lo necesario»: ninguna petición de medición en portada, infracciones y verificación', async ({ page }) => {
    const envios = await vigilarMedicion(page);
    await page.route('**/rest/v1/rpc/verificar_expediente', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(VERIFICACION_INTEGRA) }),
    );

    await page.goto('/');
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
    await page.locator('a[href="/infracciones"]').filter({ visible: true }).first().click();
    await expect(page.getByTestId('pantalla-infracciones')).toBeVisible();
    await page.goto(`/verificar/${VERIFICACION_INTEGRA.numero_expediente}`);
    await expect(page.getByTestId('resultado-integridad')).toBeVisible();
    await ocultarPagina(page);
    await cerrarPagina(page);
    await page.waitForTimeout(1500);
    expect(envios, 'sin decisión no se mide').toEqual([]);

    // «Solo lo necesario» tampoco mide.
    await page.goto('/');
    await page.getByTestId('btn-solo-necesario').click();
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);
    await page.locator('a[href="/infracciones"]').filter({ visible: true }).first().click();
    await expect(page.getByTestId('pantalla-infracciones')).toBeVisible();
    await page.goto('/verificar');
    await expect(page.getByTestId('input-expediente')).toBeVisible();
    await ocultarPagina(page);
    await cerrarPagina(page);
    await page.waitForTimeout(1500);
    expect(envios, 'con «Solo lo necesario» no se mide').toEqual([]);
  });

  test('B1 con permiso: lote válido con la clave pública, sin el JWT de la persona, sin cookies, Referer ni identificadores; rutas como patrón; cada carga, una visita', async ({ page }) => {
    await interceptarPortal(page, { perfil: 'anonima', filas: historialSintetico() });
    await inyectarSesion(page, 'anonima');
    await sembrarDecisionPrivacidad(page, DECISION_MEDICION);
    const envios = await vigilarMedicion(page);

    await page.goto('/');
    await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
    await expect(page.getByTestId('franja-privacidad')).toHaveCount(0);
    await page.getByTestId('pantalla-inicio').getByTestId('lnk-mis-reportes').click();
    await expect(page.getByTestId('item-reporte')).toHaveCount(7);
    await page.locator(`[data-testid="item-reporte"][data-reporte-id="${REPORTE.enRevision}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/mis-reportes/${REPORTE.enRevision}$`));
    await expect(page.getByTestId('pantalla-detalle-reporte')).toHaveAttribute('data-estado-carga', 'listo');

    await ocultarPagina(page);
    await expect.poll(() => envios.length, { message: 'el lote sale al ocultarse la página' }).toBeGreaterThan(0);
    await mostrarPagina(page);

    const sesion = sesionPortal('anonima');
    const lotes: LoteEnviado[] = [];
    for (const envio of envios) {
      expect(envio.url, 'la RPC de medición, sin parámetros en la URL').toBe(`${URL_SUPABASE}/rest/v1/rpc/registrar_eventos_uso`);
      const cabeceras = envio.cabeceras;
      // Comparaciones booleanas: la clave no se imprime aunque la prueba falle.
      expect(cabeceras['apikey'] === CLAVE_PUBLICA, 'apikey = la clave pública del proyecto').toBe(true);
      const autorizacion = cabeceras['authorization'];
      if (CLAVE_PUBLICA.startsWith('sb_publishable_')) expect(autorizacion, 'con sb_publishable_ no hay Authorization').toBeUndefined();
      else expect(autorizacion === `Bearer ${CLAVE_PUBLICA}`, 'Authorization es la clave anon, nunca la sesión').toBe(true);
      expect((autorizacion ?? '').includes(sesion.access_token), 'sin el JWT de la persona').toBe(false);
      expect(cabeceras['cookie'], 'sin cookies').toBeUndefined();
      expect(cabeceras['referer'], 'sin Referer (la URL puede llevar un identificador)').toBeUndefined();

      const cuerpo = JSON.parse(envio.cuerpo) as Record<string, unknown>;
      expect(Object.keys(cuerpo)).toEqual(['p_lote']);
      const resultado = validador.validate(cuerpo['p_lote']);
      expect(resultado.valid, `eventos_uso.v1: ${JSON.stringify(resultado.errors.slice(0, 3))}`).toBe(true);
      for (const prohibido of [REPORTE.enRevision, UID.anonima, sesion.access_token, sesion.refresh_token, 'example.com', 'QTP-']) {
        expect(envio.cuerpo.includes(prohibido), `el lote no lleva «${prohibido.slice(0, 12)}…»`).toBe(false);
      }
      lotes.push(cuerpo['p_lote'] as LoteEnviado);
    }

    const rutas = new Set(lotes.flatMap((l) => l.eventos.map((e) => e.ruta)));
    expect([...rutas], 'rutas como patrón').toEqual(expect.arrayContaining(['/', '/mis-reportes', '/mis-reportes/:id']));
    expect([...rutas].filter((r) => UUID_EN_TEXTO.test(r)), 'ninguna ruta con un identificador').toEqual([]);
    const vistas = lotes.flatMap((l) => l.eventos.filter((e) => e.tipo === 'vista').map((e) => e.ruta));
    expect(vistas).toEqual(expect.arrayContaining(['/', '/mis-reportes', '/mis-reportes/:id']));
    const visita = lotes[0]?.visita_id ?? '';
    expect(visita).toMatch(UUID_V4);
    expect(new Set(lotes.map((l) => l.visita_id)), 'una sola visita por carga').toEqual(new Set([visita]));
    expect(lotes[0]?.cliente_version).toMatch(/^qtpillo-pwa\//);
    expect(Object.keys(lotes[0]?.contexto ?? {}).sort()).toEqual(['modo', 'pantalla', 'plataforma', 'superficie']);

    // Una carga nueva es una visita nueva: otro identificador aleatorio, nada guardado en el dispositivo.
    const enviados = envios.length;
    await page.reload();
    await expect(page.getByTestId('pantalla-detalle-reporte')).toHaveAttribute('data-estado-carga', 'listo');
    await ocultarPagina(page);
    await expect.poll(() => envios.length).toBeGreaterThan(enviados);
    const nuevas = envios.slice(enviados).map((e) => (JSON.parse(e.cuerpo) as { p_lote: LoteEnviado }).p_lote.visita_id);
    expect(nuevas.every((v) => UUID_V4.test(v) && v !== visita), 'otra visita tras recargar').toBe(true);
    const almacen = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    for (const v of [visita, ...nuevas]) expect(almacen.includes(v), 'el identificador de la visita no se guarda').toBe(false);
  });

  test('retirar el permiso descarta lo pendiente: no sale nada al ocultarse ni al vencer el intervalo', async ({ page }) => {
    test.setTimeout(60_000);
    await sembrarDecisionPrivacidad(page, DECISION_MEDICION);
    const envios = await vigilarMedicion(page);

    await page.goto('/privacidad');
    await expect(page.getByTestId('privacidad-eleccion')).toHaveAttribute('data-estado', 'permitida');
    // Control: con permiso, ocultar la página envía lo registrado (la medición estaba activa). Se deja llegar lo que
    // aún esté en vuelo (Web Vitals también informa al ocultarse) antes de contar.
    await ocultarPagina(page);
    await expect.poll(() => envios.length, { message: 'con permiso se mide' }).toBeGreaterThan(0);
    await page.waitForTimeout(1000);
    await mostrarPagina(page);
    const antes = envios.length;

    // Eventos nuevos en la cola (dos vistas por navegación de la app) y, antes de que venza el intervalo, se retira el permiso.
    await page.getByTestId('enlace-politica').click();
    await expect(page.getByTestId('pantalla-privacidad-politica')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('pantalla-privacidad')).toBeVisible();
    await page.getByTestId('btn-eleccion-solo-necesario').click();
    await expect(page.getByTestId('privacidad-eleccion')).toHaveAttribute('data-estado', 'solo_necesario');
    expect(envios.length, 'nada salió antes de retirar el permiso (el intervalo no venció)').toBe(antes);

    await ocultarPagina(page);
    await cerrarPagina(page);
    await page.waitForTimeout(ESPERA_INTERVALO_MS);
    expect(envios.length, 'lo pendiente se descartó al retirar el permiso').toBe(antes);
    expect(await page.evaluate(() => localStorage.getItem('qtpillo.privacidad'))).toMatch(/"medicion":false\}$/);
  });
});

test.describe('medición de la verificación pública', () => {
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env: sin proyecto configurado la medición no existe');

  test('el número de /verificar/:expediente viaja como patrón, nunca el número', async ({ page }) => {
    const numero = VERIFICACION_INTEGRA.numero_expediente;
    await sembrarDecisionPrivacidad(page, DECISION_MEDICION);
    const envios = await vigilarMedicion(page);
    await page.route('**/rest/v1/rpc/verificar_expediente', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(VERIFICACION_INTEGRA) }),
    );
    await page.goto(`/verificar/${numero}`);
    await expect(page.getByTestId('resultado-integridad')).toBeVisible();
    await ocultarPagina(page);
    await expect.poll(() => envios.length).toBeGreaterThan(0);
    const texto = envios.map((e) => e.cuerpo).join('\n');
    expect(texto.includes(numero), 'el número de expediente no viaja').toBe(false);
    const eventos = envios.flatMap((e) => (JSON.parse(e.cuerpo) as { p_lote: LoteEnviado }).p_lote.eventos);
    expect(eventos.map((ev) => ev.ruta)).toContain('/verificar/:expediente');
    for (const envio of envios) expect(validador.validate((JSON.parse(envio.cuerpo) as { p_lote: unknown }).p_lote).valid).toBe(true);
  });
});

// ── Medición en la captura ──────────────────────────────────────────────────────────────────
interface CapturaMedida {
  readonly servidor: ServidorCaptura;
  readonly envios: EnvioMedicion[];
  readonly reporteId: string;
}

/**
 * Desde la portada, «Reportar» y una captura completa hasta el recibo confirmado, con la sesión sintética y la base
 * simulada. `decision` siembra la decisión de privacidad; sin ella la franja queda sin responder. `vigilarMedicion` se
 * registra la última para que responda la medición antes que el resto de PostgREST interceptado.
 */
async function capturaCompleta(page: Page, decision?: string): Promise<CapturaMedida> {
  if (decision) await sembrarDecisionPrivacidad(page, decision);
  await interceptarPortal(page, { perfil: 'anonima', restoVacio: true });
  await inyectarSesion(page, 'anonima');
  const aviso = avisoSintetico('e2e-v1');
  const servidor = await interceptarCaptura(page, { vigente: aviso });
  const envios = await vigilarMedicion(page);

  await page.goto('/');
  await expect(page.getByTestId('pantalla-inicio')).toBeVisible();
  if (!decision) await expect(page.getByTestId('franja-privacidad'), 'la pregunta de privacidad sigue sin responder').toBeVisible();
  await page.getByTestId('btn-reportar').click();
  await expect(page).toHaveURL(/\/reportar$/);
  await aceptarAviso(page, aviso);
  await tomarFotoYRevisar(page);
  await page.getByTestId('btn-enviar').click();
  const recibo = page.getByTestId('recibo-reporte');
  await expect(recibo).toHaveAttribute('data-envio', 'enviado', { timeout: 30_000 });
  await expect(page.getByTestId('recibo-numero-expediente')).toHaveText(EXPEDIENTE_SINTETICO);
  expect(servidor.respuestas.map((r) => r.motivo), 'la base simulada confirmó el reporte').toEqual(['aceptado']);
  return { servidor, envios, reporteId: (await recibo.getAttribute('data-reporte-id')) ?? '' };
}

/** Pasos de los eventos `captura` de todos los lotes enviados. */
function pasosDeCaptura(envios: readonly EnvioMedicion[]): string[] {
  return envios.flatMap((e) =>
    (JSON.parse(e.cuerpo) as { p_lote: { eventos: { tipo: string; paso?: string }[] } }).p_lote.eventos
      .filter((ev) => ev.tipo === 'captura')
      .map((ev) => ev.paso ?? ''),
  );
}

test.describe('medición en la captura de /reportar (R5.2, R5.5)', () => {
  test.use({ permissions: ['camera', 'geolocation'], geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 } });
  test.skip(() => !CONFIGURADO, 'Falta apps/web/.env: sin proyecto configurado la medición no existe');
  test.skip(({ browserName }) => browserName !== 'chromium', 'La cámara falsa es de Chromium');
  test.skip(({ isMobile }) => !isMobile, 'La captura es de la PWA móvil');

  test('sin decisión: una captura completa, del aviso al envío confirmado, no emite ninguna petición de medición, ni al ocultar ni al cerrar la página', async ({ page }) => {
    const { servidor, envios } = await capturaCompleta(page);
    await ocultarPagina(page);
    await cerrarPagina(page);
    await page.waitForTimeout(1500);
    expect(envios, 'sin decisión no se mide').toEqual([]);
    expect(servidor.medicion, 'ninguna petición a registrar_eventos_uso salió de la página').toEqual([]);
    expect(await page.evaluate(() => localStorage.getItem('qtpillo.privacidad')), 'la captura no decide por la persona').toBeNull();
  });

  test('con permiso, la misma captura emite su embudo en lotes válidos, con la ruta como patrón y sin identificadores (control de la prueba anterior)', async ({ page }) => {
    const { envios, reporteId } = await capturaCompleta(page, DECISION_MEDICION);
    await ocultarPagina(page);
    await expect
      .poll(() => pasosDeCaptura(envios), { message: 'el embudo de la captura sale al ocultarse la página' })
      .toEqual(expect.arrayContaining(['abrir', 'aviso_aceptado', 'foto_tomada', 'envio_directo', 'envio_confirmado']));

    const lotes = envios.map((e) => JSON.parse(e.cuerpo) as { p_lote: LoteEnviado }).map((c) => c.p_lote);
    for (const lote of lotes) {
      const resultado = validador.validate(lote);
      expect(resultado.valid, `eventos_uso.v1: ${JSON.stringify(resultado.errors.slice(0, 3))}`).toBe(true);
    }
    const captura = lotes.flatMap((l) => l.eventos.filter((e) => e.tipo === 'captura'));
    expect(new Set(captura.map((e) => e.ruta)), 'la captura se mide con su ruta').toEqual(new Set(['/reportar']));
    const sesion = sesionPortal('anonima');
    for (const envio of envios) {
      for (const prohibido of [reporteId, UID.anonima, sesion.access_token, EXPEDIENTE_SINTETICO, 'e2e sintético']) {
        expect(envio.cuerpo.includes(prohibido), `el lote no lleva «${prohibido.slice(0, 12)}…»`).toBe(false);
      }
      expect((envio.cabeceras['authorization'] ?? '').includes(sesion.access_token), 'sin el JWT de la persona').toBe(false);
    }
  });
});
