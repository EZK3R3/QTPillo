import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';

/**
 * E7 — «Mis reportes» del ciudadano e2e contra qtpillo-development: lista, detalle sin score y
 * accesible, y un reporte ajeno invisible para otra sesión (anónima). Si el ciudadano no tiene
 * reportes, se crea uno sintético con su propia sesión (Storage + crear_reporte).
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
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

let cliente: SupabaseClient;
let sesion: Session;
let reporteId = '';

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations.filter((v) => IMPACTOS_SERIOS.has(v.impact ?? '')).map((v) => `${v.id}: ${v.help}`);
}

async function inyectarSesion(page: Page) {
  const ref = new URL(URL_SUPABASE).hostname.split('.')[0];
  await page.addInitScript(
    ([clave, valor]) => {
      if (!localStorage.getItem(clave)) localStorage.setItem(clave, valor);
    },
    [`sb-${ref}-auth-token`, JSON.stringify(sesion)] as const,
  );
}

/** Reporte sintético del ciudadano: una foto generada (sin personas ni placas) y el aviso vigente. */
async function crearReporteSintetico(uid: string): Promise<string> {
  const { data: aviso, error: errAviso } = await cliente
    .from('avisos_legales')
    .select('id, sha256')
    .is('vigente_hasta', null)
    .maybeSingle();
  if (errAviso || !aviso) throw new Error(`Sin aviso vigente: ${errAviso?.message ?? 'vacío'}`);
  const id = randomUUID();
  const evidencia = randomUUID();
  const jpeg = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 90, g: 110, b: 130 } } })
    .jpeg({ quality: 80 })
    .toBuffer();
  const { createHash } = await import('node:crypto');
  const sha = createHash('sha256').update(jpeg).digest('hex');
  const ruta = `${uid}/${id}/${evidencia}.jpg`;
  const subida = await cliente.storage.from('evidencias-originales').upload(ruta, jpeg, { contentType: 'image/jpeg', upsert: false });
  if (subida.error) throw new Error(`Storage: ${subida.error.message}`);
  const { error } = await cliente.rpc('crear_reporte', {
    p_reporte_id: id,
    p_ubicacion: { lat: 6.2442, lon: -75.5812 },
    p_precision_gps_m: 12,
    p_aviso_legal_id: aviso.id,
    p_consentimiento_hash: aviso.sha256,
    p_origen_captura: 'live',
    p_descripcion: 'e2e sintético',
    p_cliente_version: 'pwa-e2e',
    p_evidencias: [{ ruta_storage: ruta, mime: 'image/jpeg', tamano_bytes: jpeg.length, ancho_px: 640, alto_px: 480, hash_cliente: sha, sha256_servidor: sha, orden: 1 }],
  });
  if (error) throw new Error(`crear_reporte: ${error.code} ${error.message}`);
  return id;
}

test.describe('mis reportes (E7)', () => {
  test.skip(() => !configurado, 'Falta apps/web/.env o .env.web-e2e.local');

  test.beforeAll(async () => {
    cliente = createClient(URL_SUPABASE, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await cliente.auth.signInWithPassword({ email: EMAIL, password: CLAVE });
    if (error || !data.session) throw new Error(`No se pudo iniciar la sesión e2e: ${error?.message ?? 'sin sesión'}`);
    sesion = data.session;
    const { data: filas } = await cliente.from('v_mis_reportes').select('reporte_id').limit(1);
    reporteId = filas?.[0]?.reporte_id ?? (await crearReporteSintetico(data.session.user.id));
  });

  test('la lista muestra los reportes propios con su estado y sin violaciones serias', async ({ page }) => {
    await inyectarSesion(page);
    await page.goto('/mis-reportes');
    const lista = page.getByTestId('lista-reportes');
    await expect(lista).toBeVisible({ timeout: 30_000 });
    await expect(lista.getByTestId('item-reporte').first()).toBeVisible();
    await expect(lista.getByTestId('badge-estado').first()).toBeVisible();
    await expect(page.getByTestId('modo-actualizacion')).toBeVisible();
    await expect(page.getByTestId('pantalla-mis-reportes')).not.toContainText(/score|puntaje/i);
    await expect(page.getByTestId('vincular-correo')).toHaveCount(0); // sesión con correo: no se invita
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test('el detalle explica el estado sin score, con línea de tiempo y accesible', async ({ page }) => {
    await inyectarSesion(page);
    await page.goto(`/mis-reportes/${reporteId}`);
    const pantalla = page.getByTestId('pantalla-detalle-reporte');
    await expect(pantalla).toHaveAttribute('data-estado-carga', 'listo', { timeout: 30_000 });
    await expect(page.getByTestId('explicacion-estado')).not.toBeEmpty();
    await expect(page.getByTestId('linea-tiempo').locator('li').first()).toBeVisible();
    const texto = (await pantalla.innerText()).toLowerCase();
    expect(texto).not.toMatch(/score|puntaje|umbral|señal|banda|confianza/);
    expect(texto).not.toMatch(/\b\d{1,3}([.,]\d+)?\s*(\/\s*100|%)/);
    expect(await violacionesSerias(page)).toEqual([]);
  });

  test.describe('modo oscuro', () => {
    test.use({ colorScheme: 'dark' });

    test('la lista y el detalle no tienen violaciones serias en modo oscuro', async ({ page }) => {
      await inyectarSesion(page);
      await page.goto('/mis-reportes');
      await expect(page.getByTestId('lista-reportes').getByTestId('badge-estado').first()).toBeVisible({ timeout: 30_000 });
      expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(true);
      expect(await violacionesSerias(page)).toEqual([]);

      await page.goto(`/mis-reportes/${reporteId}`);
      await expect(page.getByTestId('pantalla-detalle-reporte')).toHaveAttribute('data-estado-carga', 'listo', { timeout: 30_000 });
      expect(await violacionesSerias(page)).toEqual([]);
    });
  });

  test('otra sesión no ve el reporte: «No encontramos este reporte»', async ({ browser }) => {
    const contexto = await browser.newContext({ locale: 'es-CO', timezoneId: 'America/Bogota' });
    const page = await contexto.newPage();
    await page.goto(`/mis-reportes/${reporteId}`);
    await expect(page.getByTestId('detalle-no-encontrado')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('pantalla-detalle-reporte')).not.toContainText(reporteId);
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('estado-vacio').or(page.getByTestId('lista-reportes'))).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`[data-reporte-id="${reporteId}"]`)).toHaveCount(0);
    await contexto.close();
  });
});
