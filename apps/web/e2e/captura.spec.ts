import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { emularEsquema } from './fixtures/esquema';
import { GALERIA_DEMO } from './fixtures/galeria';

/**
 * E5/E6 — captura en vivo contra qtpillo-development con el usuario e2e ciudadano.
 * Cámara falsa de Chromium, permisos concedidos y GPS de Medellín (±12 m). Cada prueba crea UN
 * reporte sintético (descripción «e2e sintético») y lo confirma en v_mis_reportes con la misma sesión.
 * Solo corre en el proyecto `movil` para no duplicar reportes en el remoto.
 */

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
const e2e = leerEnv(resolve(process.cwd(), '..', '..', '.env.web-e2e.local'));
const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] ?? '';
const ANON = web['PUBLIC_SUPABASE_ANON_KEY'] ?? '';
const EMAIL = e2e['E2E_CIUDADANO_EMAIL'] ?? '';
const CLAVE = e2e['E2E_CIUDADANO_PASSWORD'] ?? '';
const configurado = Boolean(URL_SUPABASE && ANON && EMAIL && CLAVE);
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Argumentos de crear_reporte tal como los envía el adaptador rpc (ingesta_reporte.v1 → p_*). */
interface CuerpoIngesta {
  readonly p_reporte_id: string;
  readonly p_origen_captura: string;
  readonly p_fingerprint_dispositivo: string;
  readonly p_tap: { readonly x: number; readonly y: number };
  readonly p_descripcion: string;
  readonly p_aviso_legal_id: string;
  readonly p_consentimiento_hash: string;
  readonly p_evidencias: readonly {
    readonly ruta_storage: string;
    readonly mime: string;
    readonly tamano_bytes: number;
    readonly ancho_px: number;
    readonly alto_px: number;
    readonly hash_cliente: string;
    readonly orden: number;
  }[];
  readonly p_capturado_en?: string;
  readonly p_metadatos_captura?: Record<string, unknown>;
}

interface PeticionCaptura {
  readonly tipo: 'subida' | 'ingesta';
  readonly url: string;
  readonly autorizacion: string;
  readonly cuerpo: CuerpoIngesta | null;
}

/** Entrada de la cola del dispositivo leída de IndexedDB, con el SHA-256 de cada Blob calculado en el navegador. */
interface EntradaIdb {
  readonly payload: {
    readonly reporte_id: string;
    readonly origen_captura: string;
    readonly evidencias: readonly { readonly ruta_storage: string; readonly hash_cliente: string; readonly tamano_bytes: number }[];
  };
  readonly blobs: readonly { readonly ruta: string; readonly bytes: number; readonly sha256: string }[];
}

let cliente: SupabaseClient;
let sesion: Session;

const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
type PasoCaptura = 'consentimiento' | 'captura' | 'revision' | 'recibo';

async function violacionesSerias(page: Page): Promise<string[]> {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

function rutaDeSubida(url: string): string {
  return decodeURIComponent(new URL(url).pathname.split('/object/evidencias-originales/')[1] ?? '');
}

/** Reclamos del JWT de una cabecera Authorization; nunca la clave anon. */
function reclamosJwt(autorizacion: string): Record<string, unknown> {
  const token = autorizacion.replace(/^Bearer\s+/i, '');
  expect(token).not.toBe(ANON);
  return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

/** Lee la entrada de `qtpillo-cola/entradas` (solo cuando la app ya creó la base). */
async function leerColaIdb(page: Page, reporteId: string): Promise<EntradaIdb | null> {
  return page.evaluate(async (id) => {
    const bd = await new Promise<IDBDatabase>((ok, mal) => {
      const apertura = indexedDB.open('qtpillo-cola');
      apertura.onsuccess = () => ok(apertura.result);
      apertura.onerror = () => mal(apertura.error);
    });
    try {
      const entrada = await new Promise<unknown>((ok, mal) => {
        const lectura = bd.transaction('entradas', 'readonly').objectStore('entradas').get(id);
        lectura.onsuccess = () => ok(lectura.result);
        lectura.onerror = () => mal(lectura.error);
      });
      if (!entrada) return null;
      const e = entrada as { payload: EntradaIdb['payload']; blobs: { ruta_storage: string; blob: Blob }[] };
      const hex = async (b: Blob) =>
        Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer())))
          .map((x) => x.toString(16).padStart(2, '0'))
          .join('');
      return {
        payload: e.payload,
        blobs: await Promise.all(e.blobs.map(async (b) => ({ ruta: b.ruta_storage, bytes: b.blob.size, sha256: await hex(b.blob) }))),
      };
    } finally {
      bd.close();
    }
  }, reporteId);
}

test.use({
  permissions: ['camera', 'geolocation'],
  geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 },
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test.describe('captura en vivo (E5, E6)', () => {
  test.describe.configure({ mode: 'serial' });

  test.skip(() => !configurado, 'Falta apps/web/.env o .env.web-e2e.local');
  test.skip(({ browserName }) => browserName !== 'chromium', 'La cámara falsa es de Chromium');
  test.skip(({ isMobile }) => !isMobile, 'Solo en el proyecto móvil: cada corrida crea reportes reales en el remoto');

  test.beforeAll(async () => {
    cliente = createClient(URL_SUPABASE, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await cliente.auth.signInWithPassword({ email: EMAIL, password: CLAVE });
    if (error || !data.session) throw new Error(`No se pudo iniciar la sesión e2e: ${error?.message ?? 'sin sesión'}`);
    sesion = data.session;
  });

  /** `alPaso` se invoca con la pantalla estable de cada paso (p. ej. para pasar axe) sin cambiar el recorrido. */
  async function prepararHastaRevision(page: Page, alPaso?: (paso: PasoCaptura) => Promise<void>) {
    await prepararHastaCaptura(page, alPaso);

    // Paso 2: cámara activa, GPS visible, disparador bloqueado hasta tocar el vehículo
    await expect(page.getByTestId('visor-camara')).toHaveAttribute('data-camara', 'activa', { timeout: 20_000 });
    // El visor en vivo ocupa el ancho útil de la pantalla (diseno-marca §8.1).
    const pantalla = page.viewportSize();
    const visor = await page.getByTestId('visor-camara').boundingBox();
    expect(visor?.width ?? 0).toBeGreaterThanOrEqual(0.85 * (pantalla?.width ?? Number.POSITIVE_INFINITY));
    expect(visor?.height ?? 0).toBeGreaterThanOrEqual(300);
    await expect(page.getByTestId('estado-gps')).toHaveAttribute('data-estado', 'listo', { timeout: 20_000 });
    await expect(page.getByTestId('estado-gps')).toContainText('±12 m');
    await expect(page.getByTestId('contador-fotos')).toHaveText('0 de 3');
    // Galería (DA-61): solo con PUBLIC_CAPTURA_GALERIA=demo existe un selector de archivos, y nunca con `capture`.
    await expect(page.locator('input[type="file"]')).toHaveCount(GALERIA_DEMO ? 1 : 0);
    await expect(page.locator('input[type="file"][capture]')).toHaveCount(0);
    await expect(page.getByTestId('btn-disparar')).toBeDisabled();
    await expect(page.getByTestId('instruccion-captura')).toHaveText('Toca el vehículo antes de disparar');

    await page.getByTestId('zona-tap').click({ position: { x: 140, y: 160 } });
    await expect(page.getByTestId('reticulo')).toBeVisible();
    await expect(page.getByTestId('btn-disparar')).toBeEnabled();
    await alPaso?.('captura');
    await page.getByTestId('btn-disparar').click();
    await expect(page.getByTestId('contador-fotos')).toHaveText('1 de 3');
    await expect(page.getByTestId('btn-disparar')).toBeDisabled(); // el tap se pide otra vez

    // Paso 3: revisión (en ningún modo hay selector de archivos: la galería vive solo en el paso de captura)
    await page.getByTestId('btn-revisar').click();
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '3');
    await expect(page.getByTestId('miniaturas').locator('img')).toHaveCount(1);
    await page.getByTestId('input-descripcion').fill('e2e sintético');
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await alPaso?.('revision');
  }

  /** Sesión e2e inyectada, `/reportar`, consentimiento aceptado y paso 2 visible. */
  async function prepararHastaCaptura(page: Page, alPaso?: (paso: PasoCaptura) => Promise<void>) {
    const ref = new URL(URL_SUPABASE).hostname.split('.')[0];
    await page.addInitScript(
      ([clave, valor]) => {
        if (!localStorage.getItem(clave)) localStorage.setItem(clave, valor);
      },
      [`sb-${ref}-auth-token`, JSON.stringify(sesion)] as const,
    );
    await page.goto('/reportar');

    // Paso 1: consentimiento (contexto nuevo: nunca aceptado en este dispositivo)
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '1', { timeout: 30_000 });
    await expect(page.getByTestId('btn-consentir')).toBeVisible();
    // Línea de enlaces del consentimiento (R2.13): los Términos y la Política, en línea, sin cambiar el flujo.
    await expect(page.getByTestId('consentimiento-terminos')).toHaveAttribute('href', '/terminos');
    await expect(page.getByTestId('consentimiento-politica')).toHaveAttribute('href', '/privacidad/politica');
    await alPaso?.('consentimiento');
    await page.getByTestId('btn-consentir').click();
    const consentimiento = await page.evaluate(() => localStorage.getItem('qtpillo.consentimiento'));
    expect(JSON.parse(consentimiento ?? '{}')).toMatchObject({
      aviso_legal_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });

    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2');
  }

  async function contarEnMisReportes(reporteId: string): Promise<number> {
    const { data, error } = await cliente.from('v_mis_reportes').select('reporte_id, estado').eq('reporte_id', reporteId);
    expect(error).toBeNull();
    return data?.length ?? 0;
  }

  test('consentimiento → tap → disparo → revisión → envío → recibo', async ({ page }) => {
    const peticiones: PeticionCaptura[] = [];
    page.on('request', (r) => {
      if (r.method() !== 'POST') return;
      const url = r.url();
      const tipo = url.includes('/storage/v1/object/evidencias-originales/') ? 'subida' : url.includes('/rest/v1/rpc/crear_reporte') ? 'ingesta' : null;
      if (tipo) {
        peticiones.push({ tipo, url, autorizacion: r.headers()['authorization'] ?? '', cuerpo: tipo === 'ingesta' ? (r.postDataJSON() as CuerpoIngesta) : null });
      }
    });

    await prepararHastaRevision(page);
    await page.getByTestId('btn-enviar').click();

    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'enviado', { timeout: 45_000 });
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '4');
    await expect(recibo).toContainText('Recibimos tu reporte');
    await expect(recibo.getByTestId('badge-estado')).toBeVisible();
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
    expect(reporteId).toMatch(UUID_V4);
    test.info().annotations.push({ type: 'reporte_id', description: reporteId });

    expect(await contarEnMisReportes(reporteId)).toBe(1);
    await expect(page.getByTestId('cola-pendientes')).toHaveCount(0);

    // E5: el original sube directo a Storage con el JWT del ciudadano, a <uid>/<reporte_id>/<uuid v4>.jpg, y después se ingiere.
    const subidas = peticiones.filter((p) => p.tipo === 'subida');
    const ingestas = peticiones.filter((p) => p.tipo === 'ingesta');
    expect(subidas).toHaveLength(1);
    expect(ingestas).toHaveLength(1);
    expect(peticiones.findIndex((p) => p.tipo === 'subida')).toBeLessThan(peticiones.findIndex((p) => p.tipo === 'ingesta'));
    const ruta = rutaDeSubida(subidas[0]?.url ?? 'http://sin-subida.invalid/');
    const [uidRuta, reporteRuta, archivo = ''] = ruta.split('/');
    expect(uidRuta).toBe(sesion.user.id);
    expect(reporteRuta).toBe(reporteId);
    expect(archivo).toMatch(/\.jpg$/);
    expect(archivo.replace(/\.jpg$/, '')).toMatch(UUID_V4);
    for (const p of peticiones) expect(reclamosJwt(p.autorizacion)).toMatchObject({ sub: sesion.user.id, role: 'authenticated' });

    // E5: la ingesta (PuertoIngesta rpc) lleva ingesta_reporte.v1 dentro de los límites de limites_captura().
    const { data: limites, error: errorLimites } = await cliente.rpc('limites_captura');
    expect(errorLimites).toBeNull();
    const { max_px_lado: maxLado, max_bytes: maxBytes } = limites as { max_px_lado: number; max_bytes: number };
    const aceptado = JSON.parse((await page.evaluate(() => localStorage.getItem('qtpillo.consentimiento'))) ?? '{}') as {
      aviso_legal_id?: string;
      sha256?: string;
    };
    const cuerpo = ingestas[0]?.cuerpo;
    expect(cuerpo).toMatchObject({
      p_reporte_id: reporteId,
      p_origen_captura: 'live',
      p_descripcion: 'e2e sintético',
      p_aviso_legal_id: aceptado.aviso_legal_id,
      p_consentimiento_hash: aceptado.sha256,
    });
    expect(cuerpo?.p_fingerprint_dispositivo).toMatch(/^[0-9a-f]{16,64}$/);
    for (const eje of [cuerpo?.p_tap.x, cuerpo?.p_tap.y]) {
      expect(eje).toBeGreaterThanOrEqual(0);
      expect(eje).toBeLessThanOrEqual(1);
    }
    expect(cuerpo?.p_evidencias).toHaveLength(1);
    const evidencia = cuerpo?.p_evidencias[0];
    expect(evidencia).toMatchObject({ ruta_storage: ruta, mime: 'image/jpeg', orden: 1 });
    expect(evidencia?.hash_cliente).toMatch(/^[0-9a-f]{64}$/);
    expect(Math.max(evidencia?.ancho_px ?? Number.POSITIVE_INFINITY, evidencia?.alto_px ?? Number.POSITIVE_INFINITY)).toBeLessThanOrEqual(maxLado);
    expect(evidencia?.tamano_bytes ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(maxBytes);
  });

  test('sin conexión: se guarda en el dispositivo y se envía una sola vez al volver la red', async ({ page, context }) => {
    const rutasSubidas: string[] = [];
    const estadosIngesta: number[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes('/storage/v1/object/evidencias-originales/')) rutasSubidas.push(rutaDeSubida(r.url()));
    });
    page.on('response', (r) => {
      if (r.request().method() === 'POST' && r.url().includes('/rest/v1/rpc/crear_reporte')) estadosIngesta.push(r.status());
    });

    await prepararHastaRevision(page);
    await (context as BrowserContext).setOffline(true);
    await page.getByTestId('btn-enviar').click();

    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'pendiente', { timeout: 20_000 });
    await expect(recibo).toContainText('Guardado en tu dispositivo');
    const cola = page.getByTestId('cola-pendientes');
    await expect(cola).toHaveAttribute('data-cantidad', '1');
    await expect(cola).toContainText('Guardado en tu dispositivo. Se enviará cuando haya conexión.');
    await expect(cola).not.toContainText(/error/i);
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
    expect(reporteId).toMatch(UUID_V4);
    test.info().annotations.push({ type: 'reporte_id', description: reporteId });

    // E6: antes de volver la red, la captura está en IndexedDB con sus bytes, su huella y su ruta definitiva.
    const enDispositivo = await leerColaIdb(page, reporteId);
    expect(enDispositivo?.payload.reporte_id).toBe(reporteId);
    expect(enDispositivo?.payload.origen_captura).toBe('live');
    expect(enDispositivo?.blobs).toHaveLength(1);
    const guardado = enDispositivo?.blobs[0];
    const declarada = enDispositivo?.payload.evidencias[0];
    expect(guardado?.ruta).toBe(declarada?.ruta_storage);
    expect(guardado?.ruta.split('/').slice(0, 2)).toEqual([sesion.user.id, reporteId]);
    // E5: la huella del payload es el SHA-256 de los bytes exactos guardados (los mismos que se suben).
    expect(guardado?.bytes).toBeGreaterThan(0);
    expect(guardado?.sha256).toBe(declarada?.hash_cliente);
    expect(guardado?.bytes).toBe(declarada?.tamano_bytes);

    await (context as BrowserContext).setOffline(false);
    await expect(cola).toHaveCount(0, { timeout: 60_000 });
    expect(await contarEnMisReportes(reporteId)).toBe(1);

    // E6: sin duplicar — un único 2xx de crear_reporte, todas las subidas a la misma ruta y la entrada fuera de IndexedDB.
    expect(estadosIngesta.filter((s) => s >= 200 && s < 300)).toHaveLength(1);
    expect([...new Set(rutasSubidas)]).toEqual([guardado?.ruta]);
    expect(await leerColaIdb(page, reporteId)).toBeNull();
  });

  test('axe sin violaciones serias en claro y oscuro en consentimiento, visor, revisión y recibo, sin enviar nada (E1)', async ({ page }) => {
    // Nada llega al remoto: la subida del original y crear_reporte se abortan; cualquier otra escritura se registra.
    const abortadas: string[] = [];
    const otrasEscrituras: string[] = [];
    await page.route('**/storage/v1/object/evidencias-originales/**', async (route) => {
      abortadas.push('subida');
      await route.abort('blockedbyclient');
    });
    await page.route('**/rest/v1/rpc/crear_reporte', async (route) => {
      abortadas.push('crear_reporte');
      await route.abort('blockedbyclient');
    });
    page.on('request', (r) => {
      if (['GET', 'HEAD', 'OPTIONS'].includes(r.method())) return;
      const url = r.url();
      if (url.includes('/storage/v1/object/evidencias-originales/') || url.includes('/rest/v1/rpc/crear_reporte') || url.includes('/rest/v1/rpc/limites_captura')) return;
      if (/\/(rest|storage|auth)\/v1\//.test(url)) otrasEscrituras.push(`${r.method()} ${new URL(url).pathname}`);
    });

    const violaciones: Record<string, string[]> = {};
    const auditar = async (paso: PasoCaptura) => {
      for (const esquema of ['light', 'dark'] as const) {
        await emularEsquema(page, esquema);
        expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(esquema === 'dark');
        violaciones[`${paso}/${esquema === 'light' ? 'claro' : 'oscuro'}`] = await violacionesSerias(page);
      }
      await emularEsquema(page, 'light');
    };

    await prepararHastaRevision(page, auditar);
    await page.getByTestId('btn-enviar').click();
    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'pendiente', { timeout: 30_000 });
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '4');
    await auditar('recibo');

    const pasos = ['consentimiento', 'captura', 'revision', 'recibo'].flatMap((p) => [`${p}/claro`, `${p}/oscuro`]);
    expect(Object.keys(violaciones).sort()).toEqual([...pasos].sort());
    expect(violaciones).toEqual(Object.fromEntries(pasos.map((p) => [p, []])));
    expect(abortadas).toContain('subida');
    expect(otrasEscrituras).toEqual([]);
  });

  test('galería (modo demo, DA-61): archivo sin EXIF → paridad → escenario → vehículo → revisión → envío declarado galeria', async ({ page }) => {
    test.skip(!GALERIA_DEMO, 'Solo con PUBLIC_CAPTURA_GALERIA=demo en el build servido (ver e2e/fixtures/galeria.ts)');
    const ingestas: CuerpoIngesta[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes('/rest/v1/rpc/crear_reporte')) ingestas.push(r.postDataJSON() as CuerpoIngesta);
    });
    await prepararHastaCaptura(page);

    const entrada = page.getByTestId('input-galeria');
    await expect(entrada).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp,image/heic,image/heif');
    await expect(page.getByTestId('btn-subir-galeria')).toHaveText('Subir desde galería');
    await expect(page.getByTestId('insignia-modo-demo')).toHaveCount(0);
    // PNG sintético sin EXIF: la PWA lo convierte a JPEG y completa fecha y ubicación con el escenario.
    const png = await sharp({ create: { width: 1280, height: 960, channels: 3, background: { r: 96, g: 112, b: 128 } } }).png().toBuffer();
    await entrada.setInputFiles({ name: 'sintetica-e2e.png', mimeType: 'image/png', buffer: png });

    const galeria = page.getByTestId('paso-galeria');
    await expect(galeria).toHaveAttribute('data-estado', 'lista', { timeout: 30_000 });
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2');
    await expect(page.getByTestId('contador-paridad')).toHaveText('0 de 6 datos venían en la foto');
    await expect(page.locator('[data-campo="ubicacion"]')).toHaveAttribute('data-procedencia', 'ausente');
    await page.getByTestId('opcion-ubicacion-escenario').check();
    await page.getByTestId('select-escenario').selectOption('mde_centro_habil_pico');
    await expect(page.locator('[data-campo="ubicacion"]')).toHaveAttribute('data-procedencia', 'generado');
    await expect(page.locator('[data-campo="capturado_en"]')).toHaveAttribute('data-procedencia', 'generado');
    await expect(page.getByTestId('btn-usar-foto-galeria')).toBeDisabled();
    await page.getByTestId('galeria-imagen').getByTestId('zona-tap').click({ position: { x: 160, y: 150 } });
    await expect(page.getByTestId('btn-usar-foto-galeria')).toBeEnabled();
    // Sin scroll horizontal en el teléfono: la tabla de paridad y el selector de escenario caben en el ancho.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    for (const esquema of ['light', 'dark'] as const) {
      await emularEsquema(page, esquema);
      expect(await violacionesSerias(page), `galería/${esquema}`).toEqual([]);
    }
    await emularEsquema(page, 'light');
    await page.getByTestId('btn-usar-foto-galeria').click();

    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '3', { timeout: 30_000 });
    await expect(page.getByTestId('insignia-galeria')).toHaveText('Foto de galería');
    await page.getByTestId('input-descripcion').fill('e2e sintético');
    await page.getByTestId('btn-enviar').click();
    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'enviado', { timeout: 45_000 });
    await expect(page.getByTestId('recibo-galeria')).toBeVisible();
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
    test.info().annotations.push({ type: 'reporte_id', description: reporteId });
    expect(await contarEnMisReportes(reporteId)).toBe(1);

    const cuerpo = ingestas.at(-1);
    expect(cuerpo?.p_origen_captura).toBe('galeria');
    expect(cuerpo?.p_metadatos_captura).toMatchObject({
      via: 'galeria',
      archivo: { mime_origen: 'image/png', exif_presente: false, convertido: true },
      campos: { capturado_en: 'generado', ubicacion: 'generado' },
      escenario_demo: 'mde_centro_habil_pico',
      exif_escrito: { gps: true, orientation: 1 },
    });
    expect(cuerpo?.p_metadatos_captura).not.toHaveProperty('camara');
    expect(JSON.stringify(cuerpo?.p_metadatos_captura)).not.toMatch(/sintetica-e2e|6\.2502|75\.5685/);
    expect(new Date(cuerpo?.p_capturado_en ?? '').getTime()).toBeLessThanOrEqual(Date.now());
  });
});
