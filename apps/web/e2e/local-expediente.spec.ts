import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect as expectBase, test, type Locator, type Page, type Request } from '@playwright/test';
import { createClient, type Session } from '@supabase/supabase-js';
import exifr from 'exifr';

import { emularEsquema } from './fixtures/esquema';
import { GALERIA_DEMO } from './fixtures/galeria';

/**
 * Recorrido LOCAL del expediente y la captura contra el Supabase local (`http://127.0.0.1:54321`) y, para la decisión
 * firmada, la API de custodia local. NUNCA corre contra qtpillo-development: se omite salvo `QX_E2E_LOCAL=1` con
 * `apps/web/.env` apuntando a loopback. Credenciales de los usuarios del seed local en `.env.web-e2e.local` (raíz), como
 * los demás specs. Datos sintéticos: la foto de calle lleva placas y peatones desenfocados y el EXIF de la galería es
 * inventado.
 *
 * - Captura en vivo con cámara falsa que contiene vehículos (`QX_E2E_VIDEO_FALSO`, .mjpeg): detector en el dispositivo
 *   (o marca manual si el modelo no está), lock-on, disparo, envío y recibo con número; el JPEG subido lleva el EXIF de
 *   la lista blanca y su SHA-256 es el `hash_cliente` declarado; `metadatos_captura` sin coordenadas.
 * - Galería (solo con `PUBLIC_CAPTURA_GALERIA=demo`): JPEG con EXIF completo (`QX_E2E_JPEG_EXIF`) → paridad 6 de 6 →
 *   vehículo → envío declarado `galeria` con procedencia `exif_archivo`.
 * - Sin la variable: no existe ningún `input[type=file]` en /reportar.
 * - Verificación pública `/verificar/<número>` sin sesión y sin datos personales.
 * - Backoffice (validador del seed): bandeja con números y leyenda, expediente en revisión con sus secciones, guía y
 *   cadena íntegra; decisión por la API local y evento `decision_registrada` con la firma verificada en el navegador
 *   (`QX_E2E_LOCAL_EN_REVISION=<reporte_id>`; la decisión es irreversible: un id por corrida).
 *
 * `QX_E2E_CAPTURAS` (carpeta) guarda las capturas; `QX_E2E_LOCAL_SALIDA` (archivo .json) los ids y números creados
 * para la verificación en base posterior.
 */

const expect = expectBase.configure({ timeout: 20_000 });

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
const credenciales = leerEnv(resolve(process.cwd(), '..', '..', '.env.web-e2e.local'));
const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] ?? '';
const ANON = web['PUBLIC_SUPABASE_ANON_KEY'] ?? '';
const API_URL = (web['PUBLIC_API_URL'] ?? '').replace(/\/+$/, '');
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
const LOCAL = process.env['QX_E2E_LOCAL'] === '1' && LOOPBACK.test(URL_SUPABASE.replace(/\/+$/, '')) && Boolean(ANON);
const MOTIVO_LOCAL = 'Solo con QX_E2E_LOCAL=1 y apps/web/.env apuntando al Supabase local (nunca contra el remoto)';

const VIDEO_FALSO = process.env['QX_E2E_VIDEO_FALSO'] ?? '';
const JPEG_EXIF = process.env['QX_E2E_JPEG_EXIF'] ?? '';
const CAPTURAS = process.env['QX_E2E_CAPTURAS'] ?? '';
const SALIDA = process.env['QX_E2E_LOCAL_SALIDA'] ?? '';
const EN_REVISION = process.env['QX_E2E_LOCAL_EN_REVISION'] ?? '';
const NUMERO_VERIFICAR = process.env['QX_E2E_LOCAL_VERIFICAR'] ?? '';

const NUMERO = /^QTP-\d{4}-\d{6}$/;
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
const CLASES = ['car', 'truck', 'bus', 'motorcycle', 'bicycle'];
/** GPS emulado del teléfono (Medellín) y el de la foto de galería: nunca en metadatos_captura. */
const COORDENADAS = /6\.244|75\.581|6\.250|75\.568|gps_lat|gps_lon|latitud|longitud|latitude|longitude/i;

async function violacionesSerias(page: Page): Promise<string[]> {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

async function axeClaroYOscuro(page: Page, pantalla: string): Promise<void> {
  for (const esquema of ['light', 'dark'] as const) {
    await emularEsquema(page, esquema);
    expect(await violacionesSerias(page), `${pantalla}/${esquema === 'light' ? 'claro' : 'oscuro'}`).toEqual([]);
  }
  await emularEsquema(page, 'light');
}

async function capturar(page: Page, nombre: string): Promise<void> {
  if (!CAPTURAS) return;
  mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: resolve(CAPTURAS, `${nombre}.png`), fullPage: true });
}

/** Acumula en `QX_E2E_LOCAL_SALIDA` lo creado por cada prueba (ids, números, hashes) para verificarlo en la base. */
function registrar(clave: string, valor: Record<string, unknown>): void {
  if (!SALIDA) return;
  const previo = existsSync(SALIDA) ? (JSON.parse(readFileSync(SALIDA, 'utf8')) as Record<string, unknown>) : {};
  writeFileSync(SALIDA, JSON.stringify({ ...previo, [clave]: valor }, null, 2));
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

interface EvidenciaIngesta {
  readonly ruta_storage: string;
  readonly hash_cliente: string;
  readonly mime: string;
  readonly tamano_bytes: number;
}

interface CuerpoIngesta {
  readonly p_reporte_id: string;
  readonly p_origen_captura: string;
  readonly p_cliente_version?: string;
  readonly p_capturado_en?: string;
  readonly p_evidencias: readonly EvidenciaIngesta[];
  readonly p_metadatos_captura?: Record<string, unknown>;
}

interface SubidaCapturada {
  readonly ruta: string;
  readonly b64: string;
}

/**
 * Observa la subida del original y el cuerpo de crear_reporte. supabase-js sube el Blob dentro de un FormData y
 * Chromium no entrega ese cuerpo a Playwright (`postDataBuffer()` es null): un envoltorio de `fetch` instalado antes que
 * la app copia los bytes EXACTOS del Blob que viaja a Storage (los mismos que se hashean y se guardan).
 */
async function observarEnvio(page: Page): Promise<{ rutas: string[]; ingestas: CuerpoIngesta[] }> {
  await page.addInitScript(() => {
    const ventana = window as unknown as { __qxSubidas: { ruta: string; b64: string }[] };
    ventana.__qxSubidas = [];
    const original = window.fetch.bind(window);
    window.fetch = async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
      const metodo = (init?.method ?? (entrada instanceof Request ? entrada.method : 'GET')).toUpperCase();
      if (metodo === 'POST' && url.includes('/storage/v1/object/evidencias-originales/')) {
        const cuerpo = init?.body;
        let blob: Blob | null = null;
        if (cuerpo instanceof Blob) blob = cuerpo;
        else if (cuerpo instanceof FormData) {
          for (const [, valor] of cuerpo.entries()) if (valor instanceof Blob) blob = valor;
        } else if (cuerpo instanceof ArrayBuffer || ArrayBuffer.isView(cuerpo)) blob = new Blob([cuerpo as BlobPart]);
        if (blob) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let binario = '';
          for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          ventana.__qxSubidas.push({ ruta: decodeURIComponent(new URL(url).pathname.split('/object/evidencias-originales/')[1] ?? ''), b64: btoa(binario) });
        }
      }
      return original(entrada, init);
    };
  });
  const registro = { rutas: [] as string[], ingestas: [] as CuerpoIngesta[] };
  page.on('request', (r: Request) => {
    if (r.method() !== 'POST') return;
    const url = r.url();
    if (url.includes('/storage/v1/object/evidencias-originales/')) {
      registro.rutas.push(decodeURIComponent(new URL(url).pathname.split('/object/evidencias-originales/')[1] ?? ''));
    } else if (url.includes('/rest/v1/rpc/crear_reporte')) {
      registro.ingestas.push(r.postDataJSON() as CuerpoIngesta);
    }
  });
  return registro;
}

/** Bytes de las subidas del original copiados por el envoltorio de `fetch`. */
async function bytesSubidos(page: Page): Promise<{ ruta: string; bytes: Buffer }[]> {
  const subidas = await page.evaluate(() => (window as unknown as { __qxSubidas?: SubidaCapturada[] }).__qxSubidas ?? []);
  return subidas.map((s) => ({ ruta: s.ruta, bytes: Buffer.from(s.b64, 'base64') }));
}

async function iniciarSesion(rol: 'CIUDADANO' | 'VALIDADOR'): Promise<Session> {
  const cliente = createClient(URL_SUPABASE, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await cliente.auth.signInWithPassword({
    email: credenciales[`E2E_${rol}_EMAIL`] ?? '',
    password: credenciales[`E2E_${rol}_PASSWORD`] ?? '',
  });
  if (error || !data.session) throw new Error(`No se pudo iniciar la sesión local (${rol}): ${error?.message ?? 'sin sesión'}`);
  return data.session;
}

/** Sesión del ciudadano inyectada, `/reportar`, consentimiento aceptado y paso 2 visible. */
async function hastaCaptura(page: Page, sesion: Session): Promise<void> {
  const ref = new URL(URL_SUPABASE).hostname.split('.')[0];
  await page.addInitScript(
    ([clave, valor]) => {
      if (!localStorage.getItem(clave)) localStorage.setItem(clave, valor);
    },
    [`sb-${ref}-auth-token`, JSON.stringify(sesion)] as const,
  );
  await page.goto('/reportar');
  await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '1', { timeout: 30_000 });
  await page.getByTestId('btn-consentir').click();
  await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2');
}

/** Espera el detector (listo o no disponible) y, si hay cajas, toca el centro de la más grande y comprueba el lock-on. */
async function fijarVehiculo(page: Page, zona: Locator): Promise<{ detector: string; cajas: number }> {
  const seleccion = zona.getByTestId('seleccion-vehiculo');
  const indicador = seleccion.getByTestId('indicador-deteccion');
  await expect(indicador).toHaveAttribute('data-estado', /^(listo|no_disponible)$/, { timeout: 60_000 });
  const detector = (await indicador.getAttribute('data-estado')) ?? '';
  let cajas = 0;
  if (detector === 'listo') {
    await expect(seleccion.getByTestId('caja-vehiculo').first()).toBeVisible({ timeout: 30_000 });
    const cajasVisibles = await seleccion.getByTestId('caja-vehiculo').all();
    cajas = cajasVisibles.length;
    let mayor: { x: number; y: number; area: number } | null = null;
    for (const caja of cajasVisibles) {
      const b = await caja.boundingBox();
      if (b && (!mayor || b.width * b.height > mayor.area)) mayor = { x: b.x + b.width / 2, y: b.y + b.height / 2, area: b.width * b.height };
    }
    expect(mayor, 'una caja con tamaño en pantalla').not.toBeNull();
    await page.mouse.click(mayor?.x ?? 0, mayor?.y ?? 0);
    await expect(seleccion).toHaveAttribute('data-modo', 'objetivo');
    await expect(seleccion.getByTestId('objetivo-fijado')).toBeVisible();
    await expect(seleccion.getByTestId('objetivo-fijado')).toContainText('Vehículo marcado');
    await expect(seleccion.getByTestId('anuncio-seleccion')).toContainText('Vehículo marcado');
    await expect(seleccion.getByTestId('lupa')).toHaveClass(/visible/);
  } else {
    await seleccion.getByTestId('zona-tap').click({ position: { x: 140, y: 160 } });
    await expect(seleccion).toHaveAttribute('data-modo', 'manual');
  }
  return { detector, cajas };
}

interface ExifLeido {
  readonly Make?: string;
  readonly Model?: string;
  readonly Software?: string;
  readonly DateTimeOriginal?: Date | string;
  readonly latitude?: number;
  readonly longitude?: number;
}

async function leerExif(bytes: Buffer): Promise<ExifLeido> {
  return ((await exifr.parse(bytes, { tiff: true, exif: true, gps: true })) ?? {}) as ExifLeido;
}

// Cámara falsa de Chromium para todo el archivo (launchOptions solo se admite en el nivel superior): con
// QX_E2E_VIDEO_FALSO el vídeo es la escena con vehículos; las pruebas de escritorio no la usan.
test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      ...(VIDEO_FALSO ? [`--use-file-for-fake-video-capture=${VIDEO_FALSO}`] : []),
    ],
  },
});

test.describe('local: captura en vivo con detector y número de expediente', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(() => !LOCAL, MOTIVO_LOCAL);
  test.skip(() => !VIDEO_FALSO || !existsSync(VIDEO_FALSO), 'QX_E2E_VIDEO_FALSO: .mjpeg con vehículos para la cámara falsa');
  test.skip(({ browserName }) => browserName !== 'chromium', 'La cámara falsa es de Chromium');
  test.skip(({ isMobile }) => !isMobile, 'Solo en el proyecto móvil');
  test.use({
    permissions: ['camera', 'geolocation'],
    geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 },
  });

  test('cámara falsa con vehículos → cajas → lock-on → disparo → envío → recibo QTP-… con EXIF y hash del JPEG subido', async ({ page }) => {
    test.setTimeout(180_000);
    const sesion = await iniciarSesion('CIUDADANO');
    const envio = await observarEnvio(page);
    await hastaCaptura(page, sesion);
    await axeClaroYOscuro(page, 'reportar/consentimiento-aceptado');

    await expect(page.getByTestId('visor-camara')).toHaveAttribute('data-camara', 'activa', { timeout: 20_000 });
    await expect(page.getByTestId('estado-gps')).toHaveAttribute('data-estado', 'listo', { timeout: 20_000 });
    await expect(page.locator('input[type="file"]')).toHaveCount(GALERIA_DEMO ? 1 : 0);
    const { detector, cajas } = await fijarVehiculo(page, page.getByTestId('visor-camara'));
    test.info().annotations.push({ type: 'detector', description: `${detector} · ${cajas} cajas` });
    await capturar(page, 'e2e1-captura-lock-on');
    await axeClaroYOscuro(page, 'reportar/captura');

    await expect(page.getByTestId('btn-disparar')).toBeEnabled();
    await page.getByTestId('btn-disparar').click();
    await expect(page.getByTestId('contador-fotos')).toHaveText('1 de 3');
    await page.getByTestId('btn-revisar').click();
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '3');
    await page.getByTestId('input-descripcion').fill('e2e sintético local (cámara)');
    await axeClaroYOscuro(page, 'reportar/revision');
    await page.getByTestId('btn-enviar').click();

    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'enviado', { timeout: 60_000 });
    const numero = (await recibo.getByTestId('recibo-numero-expediente').innerText()).trim();
    expect(numero).toMatch(NUMERO);
    await expect(page.getByTestId('recibo-sin-expediente')).toHaveCount(0);
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
    await capturar(page, 'e2e1-recibo-numero');
    await axeClaroYOscuro(page, 'reportar/recibo');

    // Ingesta: origen live, versión del cliente qtpillo-pwa/<v>, metadatos de cámara sin coordenadas.
    expect(envio.ingestas).toHaveLength(1);
    const cuerpo = envio.ingestas[0];
    expect(cuerpo?.p_reporte_id).toBe(reporteId);
    expect(cuerpo?.p_origen_captura).toBe('live');
    expect(cuerpo?.p_cliente_version).toMatch(/^qtpillo-pwa\/\d+\.\d+\.\d+/);
    const meta = cuerpo?.p_metadatos_captura ?? {};
    expect(meta).toMatchObject({ version: 1, via: 'camara', campos: { capturado_en: 'camara', ubicacion: 'gps_dispositivo' }, exif_escrito: { gps: true } });
    expect(meta).not.toHaveProperty('archivo');
    expect((meta['camara'] as { ancho_px?: number } | undefined)?.ancho_px ?? 0).toBeGreaterThan(0);
    expect(JSON.stringify(meta)).not.toMatch(COORDENADAS);
    if (detector === 'listo') {
      expect(meta['objetivo']).toMatchObject({ detector: 'efficientdet-lite0', seleccion: 'tap' });
      const objetivo = meta['objetivo'] as { clase: string; confianza: number; bbox: number[] };
      expect(CLASES).toContain(objetivo.clase);
      expect(objetivo.confianza).toBeGreaterThanOrEqual(0.4);
      expect(objetivo.bbox).toHaveLength(4);
    }

    // El JPEG subido: SHA-256 = hash_cliente declarado y EXIF de la lista blanca escrito antes del hash.
    expect(envio.rutas).toHaveLength(1);
    const subidas = await bytesSubidos(page);
    expect(subidas, 'una subida del original con sus bytes').toHaveLength(1);
    const subida = subidas[0];
    const bytes = subida?.bytes ?? null;
    expect(bytes, 'bytes de la subida del original').not.toBeNull();
    expect(subida?.ruta).toBe(envio.rutas[0]);
    const evidencia = cuerpo?.p_evidencias[0];
    expect(subida?.ruta).toBe(evidencia?.ruta_storage);
    expect(sha256(bytes ?? Buffer.alloc(0))).toBe(evidencia?.hash_cliente);
    expect(bytes?.length).toBe(evidencia?.tamano_bytes);
    const exif = await leerExif(bytes ?? Buffer.alloc(0));
    expect(exif.DateTimeOriginal, 'DateTimeOriginal').toBeTruthy();
    expect(exif.Software ?? '').toMatch(/QTPillo PWA/);
    expect(exif.latitude ?? 0).toBeCloseTo(6.2442, 3);
    expect(exif.longitude ?? 0).toBeCloseTo(-75.5812, 3);

    registrar('camara', {
      reporte_id: reporteId,
      numero_expediente: numero,
      hash_cliente: evidencia?.hash_cliente,
      detector,
      cajas,
      objetivo: meta['objetivo'] ?? null,
      cliente_version: cuerpo?.p_cliente_version,
      exif_subido: { make: exif.Make ?? null, model: exif.Model ?? null, software: exif.Software ?? null, datetime_original: String(exif.DateTimeOriginal ?? ''), gps: exif.latitude !== undefined },
    });
  });
});

test.describe('local: galería (modo demo) con JPEG con EXIF completo', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(() => !LOCAL, MOTIVO_LOCAL);
  test.skip(() => !GALERIA_DEMO, 'Solo con PUBLIC_CAPTURA_GALERIA=demo en el build servido');
  test.skip(() => !JPEG_EXIF || !existsSync(JPEG_EXIF), 'QX_E2E_JPEG_EXIF: JPEG con EXIF sintético');
  test.skip(({ isMobile }) => !isMobile, 'Solo en el proyecto móvil');
  test.use({
    permissions: ['camera', 'geolocation'],
    geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 },
  });

  test('JPEG con EXIF → paridad 6 de 6 → lock-on sobre la foto → envío galeria con procedencia exif_archivo y EXIF preservado', async ({ page }) => {
    test.setTimeout(180_000);
    const sesion = await iniciarSesion('CIUDADANO');
    const envio = await observarEnvio(page);
    await hastaCaptura(page, sesion);

    const entrada = page.getByTestId('input-galeria');
    await entrada.setInputFiles({ name: 'IMG_prueba_local.jpg', mimeType: 'image/jpeg', buffer: readFileSync(JPEG_EXIF) });
    await expect(page.getByTestId('paso-galeria')).toHaveAttribute('data-estado', 'lista', { timeout: 30_000 });
    await expect(page.getByTestId('contador-paridad')).toHaveText('6 de 6 datos venían en la foto');
    for (const campo of ['capturado_en', 'ubicacion', 'make', 'model']) {
      await expect(page.locator(`[data-testid="fila-paridad"][data-campo="${campo}"]`)).toHaveAttribute('data-procedencia', 'exif_archivo');
    }
    const { detector, cajas } = await fijarVehiculo(page, page.getByTestId('galeria-imagen'));
    test.info().annotations.push({ type: 'detector', description: `${detector} · ${cajas} cajas` });
    await expect(page.getByTestId('btn-usar-foto-galeria')).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await capturar(page, 'e2e2-galeria-exif-paridad');
    await axeClaroYOscuro(page, 'reportar/galeria-exif');
    await page.getByTestId('btn-usar-foto-galeria').click();

    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '3', { timeout: 30_000 });
    await expect(page.getByTestId('insignia-galeria')).toHaveText('Foto de galería (modo demo)');
    await page.getByTestId('input-descripcion').fill('e2e sintético local (galería con EXIF)');
    await page.getByTestId('btn-enviar').click();
    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'enviado', { timeout: 60_000 });
    await expect(page.getByTestId('recibo-galeria')).toBeVisible();
    const numero = (await recibo.getByTestId('recibo-numero-expediente').innerText()).trim();
    expect(numero).toMatch(NUMERO);
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
    await capturar(page, 'e2e2-galeria-recibo');

    const cuerpo = envio.ingestas.at(-1);
    expect(cuerpo?.p_origen_captura).toBe('galeria');
    expect(cuerpo?.p_cliente_version).toMatch(/^qtpillo-pwa\/\d+\.\d+\.\d+/);
    const meta = cuerpo?.p_metadatos_captura ?? {};
    expect(meta).toMatchObject({
      via: 'galeria',
      archivo: { mime_origen: 'image/jpeg', exif_presente: true },
      campos: { capturado_en: 'exif_archivo', ubicacion: 'exif_archivo', make: 'exif_archivo', model: 'exif_archivo' },
      exif_escrito: { make: 'Canon', model: 'EOS R6 sintetica', gps: true },
    });
    expect(meta).not.toHaveProperty('camara');
    expect(JSON.stringify(meta)).not.toMatch(COORDENADAS);
    expect(JSON.stringify(meta)).not.toContain('IMG_prueba_local');
    expect(new Date(cuerpo?.p_capturado_en ?? '').getTime()).toBeLessThanOrEqual(Date.now());

    const subida = (await bytesSubidos(page)).at(-1);
    const bytes = subida?.bytes ?? null;
    expect(bytes, 'bytes de la subida del original').not.toBeNull();
    expect(subida?.ruta).toBe(envio.rutas.at(-1));
    const evidencia = cuerpo?.p_evidencias[0];
    expect(sha256(bytes ?? Buffer.alloc(0))).toBe(evidencia?.hash_cliente);
    const exif = await leerExif(bytes ?? Buffer.alloc(0));
    expect(exif.Make).toBe('Canon');
    expect(exif.Model).toBe('EOS R6 sintetica');
    expect(exif.DateTimeOriginal, 'DateTimeOriginal').toBeTruthy();
    expect(exif.latitude ?? 0).toBeCloseTo(6.2502, 3);
    expect(exif.longitude ?? 0).toBeCloseTo(-75.5685, 3);

    registrar('galeria_exif', {
      reporte_id: reporteId,
      numero_expediente: numero,
      hash_cliente: evidencia?.hash_cliente,
      detector,
      cajas,
      capturado_en: cuerpo?.p_capturado_en,
      exif_subido: { make: exif.Make ?? null, model: exif.Model ?? null, software: exif.Software ?? null, datetime_original: String(exif.DateTimeOriginal ?? '') },
    });
  });
});

test.describe('local: sin galería (PUBLIC_CAPTURA_GALERIA vacía)', () => {
  test.skip(() => !LOCAL, MOTIVO_LOCAL);
  test.skip(() => GALERIA_DEMO, 'Solo con la galería oculta');
  test.skip(({ isMobile }) => !isMobile, 'Solo en el proyecto móvil');
  test.use({
    permissions: ['camera', 'geolocation'],
    geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 },
  });

  test('/reportar no tiene selector de archivos ni botón de galería en ningún paso visible', async ({ page }) => {
    const sesion = await iniciarSesion('CIUDADANO');
    await hastaCaptura(page, sesion);
    await expect(page.getByTestId('visor-camara')).toHaveAttribute('data-camara', 'activa', { timeout: 20_000 });
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(page.getByTestId('btn-subir-galeria')).toHaveCount(0);
    await expect(page.getByTestId('input-galeria')).toHaveCount(0);
    await capturar(page, 'e2e3-sin-galeria');
  });
});

test.describe('local: verificación pública del número recién recibido', () => {
  test.skip(() => !LOCAL, MOTIVO_LOCAL);
  test.skip(() => !NUMERO.test(NUMERO_VERIFICAR), 'QX_E2E_LOCAL_VERIFICAR=<QTP-AAAA-NNNNNN> de un reporte local');
  test.skip(({ isMobile }) => isMobile, 'Solo en escritorio');

  test('/verificar/<número> sin sesión: documento, integridad y ningún dato personal en pantalla ni en la respuesta', async ({ page }) => {
    const respuestas: unknown[] = [];
    page.on('response', async (r) => {
      if (r.url().includes('/rest/v1/rpc/verificar_expediente') && r.request().method() === 'POST') respuestas.push(await r.json().catch(() => null));
    });
    await page.goto(`/verificar/${NUMERO_VERIFICAR}`);
    await expect(page.getByTestId('expediente-publico')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('dato-numero')).toContainText(NUMERO_VERIFICAR);
    await expect(page.getByTestId('resultado-integridad')).toBeVisible();
    await page.getByTestId('btn-ver-eventos').click();
    await expect(page.getByTestId('evento-publico').first()).toBeVisible();
    await capturar(page, 'e2e5-verificacion-publica');

    const texto = (await page.locator('body').innerText()).toLowerCase();
    for (const palabra of ['autor', 'latitud', 'longitud', 'placa', '@', 'ciudadano@', 'qtpillo.local']) expect(texto, palabra).not.toContain(palabra);
    expect(respuestas.length, 'una respuesta de verificar_expediente').toBeGreaterThan(0);
    const claves = new Set<string>();
    const recorrer = (nodo: unknown): void => {
      if (Array.isArray(nodo)) nodo.forEach(recorrer);
      else if (nodo && typeof nodo === 'object') {
        for (const [clave, valor] of Object.entries(nodo)) {
          claves.add(clave);
          recorrer(valor);
        }
      }
    };
    recorrer(respuestas);
    const PII = /^(autor.*|usuario.*|perfil.*|email|correo|alias|ubicacion|lat|lon|latitud|longitud|gps.*|placa.*|descripcion.*|fingerprint.*|tap_[xy]|consentimiento.*|ruta_storage|ip|exif.*|metadatos.*)$/i;
    expect([...claves].filter((c) => PII.test(c)), 'claves con datos personales en la respuesta').toEqual([]);
    expect(JSON.stringify(respuestas)).not.toContain('@');
    await axeClaroYOscuro(page, 'verificar/documento');
  });
});

test.describe('local: backoffice con el validador del seed y decisión firmada por la API local', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(() => !LOCAL, MOTIVO_LOCAL);
  test.skip(({ isMobile }) => isMobile, 'Solo en escritorio');
  test.skip(() => !credenciales['E2E_VALIDADOR_EMAIL'], 'Falta E2E_VALIDADOR_EMAIL local en .env.web-e2e.local');

  async function entrar(page: Page, volver: string): Promise<void> {
    await page.goto(`/entrar?volver=${encodeURIComponent(volver)}`);
    await page.getByTestId('input-correo').fill(credenciales['E2E_VALIDADOR_EMAIL'] ?? '');
    await page.getByTestId('input-contrasena-entrar').fill(credenciales['E2E_VALIDADOR_PASSWORD'] ?? '');
    await page.getByTestId('btn-entrar').click();
  }

  test('bandeja: números en todas las filas, leyenda de estados con teclado, búsqueda por sufijo y axe', async ({ page }) => {
    await entrar(page, '/backoffice');
    const bandeja = page.getByTestId('bandeja');
    await expect(bandeja).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('filtro-en_revision').click();
    const numeros = page.getByTestId('bandeja-numero-expediente');
    await expect(numeros.first()).toBeVisible();
    const textos = (await numeros.allInnerTexts()).map((t) => t.trim());
    expect(textos.length).toBeGreaterThan(0);
    for (const t of textos) expect(t).toMatch(NUMERO);

    const leyenda = page.getByTestId('leyenda-estados');
    await leyenda.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(leyenda).toHaveAttribute('open', '');
    await expect(page.getByTestId('leyenda-en_revision')).toContainText('Qué hacer');
    await capturar(page, 'e2e4-bandeja-leyenda');
    await axeClaroYOscuro(page, 'backoffice/bandeja');

    const objetivo = textos[0] ?? '';
    await page.getByTestId('input-buscar-expediente').fill(objetivo.slice(-6));
    await expect(numeros).toHaveCount(1, { timeout: 15_000 });
    await expect(numeros.first()).toHaveText(objetivo);
  });

  test('expediente en revisión: secciones, guía del estado, cadena íntegra; decisión por la API → «Firma verificada ✓»', async ({ page }) => {
    test.skip(!EN_REVISION, 'QX_E2E_LOCAL_EN_REVISION=<reporte_id> en_revision local (la decisión es irreversible)');
    test.skip(!API_URL, 'PUBLIC_API_URL local: la decisión firmada exige la API de custodia');
    test.setTimeout(180_000);
    // Vista Detallada (DA-87): todos los apartados abiertos para recorrer sus secciones.
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), ['qtpillo.backoffice.vista-expediente', '{"esquema":1,"modo":"detallada"}'] as const);
    await entrar(page, `/backoffice/${EN_REVISION}`);
    const cabecera = page.getByTestId('expediente-cabecera');
    await expect(cabecera).toBeVisible({ timeout: 30_000 });
    await expect(cabecera.getByTestId('cabecera-numero')).toContainText(/QTP-\d{4}-\d{6}/);
    await expect(cabecera.getByTestId('estado-chip')).toHaveText('En revisión');

    for (const seccion of ['resumen-caso', 'guia-estado', 'propuestas', 'vehiculo-objetivo', 'metadatos-captura', 'contexto-hecho', 'trazabilidad-analisis', 'chain-timeline']) {
      await expect(page.getByTestId(seccion).first(), seccion).toBeVisible({ timeout: 30_000 });
    }
    // Infracción: una ficha por propuesta o código confirmado; sin propuestas (NeuroCNT sin VLM), el estado vacío explicativo.
    await expect(page.getByTestId('propuestas').getByTestId('ficha-infraccion').or(page.getByTestId('sin-propuestas')).first()).toBeVisible();
    const guia = page.getByTestId('guia-estado');
    await expect(guia.getByTestId('guia-que-hacer')).not.toBeEmpty();
    await expect(guia.getByTestId('guia-que-no-hacer')).not.toBeEmpty();
    await expect(guia.getByTestId('guia-siguiente-paso')).not.toBeEmpty();
    await expect(page.getByTestId('cadena-integra')).toBeVisible({ timeout: 30_000 });
    await capturar(page, 'e2e4-expediente-en-revision');
    await axeClaroYOscuro(page, 'backoffice/expediente');

    // Decisión por la API de custodia local (adaptador api): rechazo con categoría y motivo.
    const escrituras: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && /\/v1\/reportes\/[^/]+\/decisiones$/.test(new URL(r.url()).pathname)) escrituras.push(r.url());
    });
    await page.getByTestId('btn-rechazar').click();
    await expect(page.getByTestId('formulario-decision')).toBeVisible();
    await page.getByTestId('select-categoria').selectOption('no_es_infraccion');
    await page.getByTestId('input-motivo').fill('Decisión del e2e local: las evidencias sintéticas no muestran una infracción de tránsito.');
    await expect(page.getByTestId('btn-registrar-decision')).toBeEnabled();
    await page.getByTestId('btn-registrar-decision').click();
    await expect(page.getByTestId('dialogo-confirmacion')).toBeVisible();
    await page.getByTestId('dialogo-confirmar').click();
    await expect(page.getByTestId('decision-resultado')).toBeVisible({ timeout: 30_000 });
    expect(escrituras, 'una sola escritura de decisión, por la API local').toHaveLength(1);
    expect(escrituras[0]?.startsWith(API_URL)).toBe(true);
    await expect(page.getByTestId('decision-firma')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('expediente-cabecera').getByTestId('estado-chip')).toHaveText('Rechazado', { timeout: 30_000 });
    const decision = page.locator('[data-testid="evento-custodia"][data-accion="decision_registrada"]');
    await expect(decision).toHaveCount(1, { timeout: 30_000 });
    await decision.scrollIntoViewIfNeeded();
    await expect(decision.getByTestId('firma-verificada')).toHaveText('Firma verificada ✓', { timeout: 30_000 });
    await expect(page.getByTestId('cadena-integra')).toBeVisible();
    await expect(page.getByTestId('cadena-firma')).toContainText('1 de 1 firma verificada en este navegador');
    await capturar(page, 'e2e4-cadena-firma-verificada');
    await axeClaroYOscuro(page, 'backoffice/expediente-decidido');
    registrar('decision', { reporte_id: EN_REVISION, api: escrituras[0] ?? null });
  });
});
