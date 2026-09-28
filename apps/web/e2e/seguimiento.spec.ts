import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';

import {
  CONFIGURADO as CONFIGURADO_B1,
  EXPEDIENTE_APROBADO,
  EXPEDIENTE_RECIBIDO,
  PORCENTAJE,
  REPORTE,
  VOCABULARIO_MOTOR,
  historialSintetico,
  interceptarPortal,
  inyectarSesion as inyectarSesionSintetica,
  pintarPie,
  violacionesClaroYOscuro,
  volcarDom,
} from './fixtures/portal-ciudadano';

/**
 * E7 — «Mis reportes» del ciudadano e2e contra qtpillo-development: lista, detalle sin score y
 * accesible, y un reporte ajeno invisible para otra sesión (anónima). Si el ciudadano no tiene
 * reportes, se crea uno sintético con su propia sesión (Storage + crear_reporte). Este grupo inicia
 * sesión en el remoto (≤ 3 corridas/h); el grupo B1 del final no: usa la sesión sintética.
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

/**
 * Grupo B1 (reto1-portal-ciudadano S5–S7, S11): historial con filtros y comprobante con la sesión sintética de una
 * persona con correo y `v_mis_reportes` interceptada (fixtures/portal-ciudadano.ts). Sin inicios de sesión reales.
 */
test.describe('B1 historial y comprobante con sesión inyectada (S5–S7, S11)', () => {
  test.skip(() => !CONFIGURADO_B1, 'Falta apps/web/.env (la clave de la sesión sale de PUBLIC_SUPABASE_URL)');

  test.beforeEach(async ({ page }) => {
    await interceptarPortal(page, { perfil: 'con_correo', filas: historialSintetico() });
    await inyectarSesionSintetica(page, 'con_correo');
  });

  const idsVisibles = (page: Page) => page.getByTestId('lista-reportes').getByTestId('item-reporte').evaluateAll((els) => els.map((e) => e.getAttribute('data-reporte-id')));

  test('S6 resumen propio por grupo, lista completa y comprobante solo con expediente; sin vocabulario del motor; axe claro/oscuro', async ({ page }) => {
    await page.goto('/mis-reportes');
    const resumen = page.getByTestId('resumen-reportes');
    await expect(resumen).toHaveAttribute('data-total', '7');
    for (const [grupo, n] of [['enviados', 1], ['en_revision', 3], ['decididos', 1], ['archivados', 1], ['con_incidencia', 1]] as const) {
      await expect(resumen, grupo).toHaveAttribute(`data-grupo-${grupo}`, String(n));
    }
    await expect(resumen.locator('.leyenda li')).toHaveText([/Enviados\s*1/, /En revisión\s*3/, /Decididos\s*1/, /Archivados\s*1/, /Con incidencia\s*1/]);
    await expect(page.getByTestId('item-reporte')).toHaveCount(7);
    // Todo reporte nace con número: también el recién recibido tiene comprobante.
    await expect(page.getByTestId('lnk-comprobante')).toHaveCount(7);
    await expect(page.locator(`[data-testid="lnk-comprobante"][data-reporte-id="${REPORTE.recibido}"]`)).toHaveCount(1);
    await expect(page.getByTestId('item-numero-expediente')).toHaveCount(7);
    await expect(page.getByTestId('conteo-historial')).toHaveText('Mostrando tus 7 reportes');

    // La franja de privacidad (sin decisión) y el pie institucional, ya pintado, entran en la misma comprobación.
    await expect(page.getByTestId('franja-privacidad')).toBeVisible();
    await pintarPie(page);
    const dom = await volcarDom(page);
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    // Ningún número fuera de conteos y fechas: ni porcentajes ni «/100».
    expect(dom).not.toMatch(PORCENTAJE);
    expect(await violacionesClaroYOscuro(page)).toEqual([]);
  });

  test('S5 chips «En revisión» + «30 días»: solo en_revision/devuelto en rango, filtros en la URL sin PII y restaurados al recargar; axe claro/oscuro', async ({ page }) => {
    await page.goto('/mis-reportes');
    await expect(page.getByTestId('item-reporte')).toHaveCount(7);

    await page.getByTestId('filtro-grupo-en_revision').click();
    await expect(page).toHaveURL(/[?&]estado=en_revision(&|$)/);
    await expect(page.getByTestId('item-reporte')).toHaveCount(3);
    await expect(page.getByTestId('filtro-grupo-en_revision')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('filtro-dias-30').click();
    await expect(page).toHaveURL(/[?&]desde=\d{4}-\d{2}-\d{2}(&|$)/);
    await expect(page.getByTestId('item-reporte')).toHaveCount(2);
    expect(await idsVisibles(page)).toEqual([REPORTE.enRevision, REPORTE.devuelto]);
    await expect(page.getByTestId('conteo-historial')).toHaveText('Mostrando 2 de 7 reportes');

    const url = new URL(page.url());
    expect([...url.searchParams.keys()].sort()).toEqual(expect.arrayContaining(['desde', 'estado']));
    expect([...url.searchParams.keys()].every((k) => ['estado', 'desde', 'hasta'].includes(k))).toBe(true);
    expect(url.href).not.toMatch(/sintetico|example\.com|0e2e0000/);
    expect(await violacionesClaroYOscuro(page)).toEqual([]);

    await page.reload();
    await expect(page.getByTestId('item-reporte')).toHaveCount(2);
    await expect(page.getByTestId('filtro-grupo-en_revision')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('filtro-dias-30')).toHaveAttribute('aria-pressed', 'true');
  });

  test('S5 filtro sin resultados: estado vacío honesto y «Ver todos» limpia la URL', async ({ page }) => {
    await page.goto('/mis-reportes?estado=archivados');
    await expect(page.getByTestId('item-reporte')).toHaveCount(1);
    await page.getByTestId('filtro-dias-7').click();
    const vacio = page.getByTestId('historial-vacio-filtrado');
    await expect(vacio).toBeVisible();
    await expect(vacio).toContainText('Ningún reporte con estos filtros');
    await expect(vacio).toContainText('Archivados');
    await expect(page.getByTestId('lista-reportes')).toHaveCount(0);
    expect(await violacionesSerias(page)).toEqual([]);

    await page.getByTestId('btn-limpiar-filtros-vacio').click();
    await expect(page.getByTestId('item-reporte')).toHaveCount(7);
    expect(new URL(page.url()).search).toBe('');
  });

  test('S5 parámetros inválidos en la URL se ignoran (sin filtro)', async ({ page }) => {
    await page.goto('/mis-reportes?estado=inventado&desde=ayer&hasta=2026-13-45');
    await expect(page.getByTestId('item-reporte')).toHaveCount(7);
    await expect(page.getByTestId('filtro-grupo-todos')).toHaveAttribute('aria-pressed', 'true');
  });

  test('S7 comprobante propio aprobado: documento sin cabecera, QR y enlace a /verificar/:expediente, código con que se aprobó, impresión; axe claro/oscuro', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __impresiones: number }).__impresiones = 0;
      window.print = () => {
        (window as unknown as { __impresiones: number }).__impresiones += 1;
      };
    });
    // Quien revisa aprueba el reporte con un código; la infracción la establece la autoridad de tránsito.
    const infraccionConfirmada = /infracci\S* confirmad|confirm\S* la infracci/i;
    await page.goto(`/mis-reportes/${REPORTE.aprobado}`);
    const detalle = page.getByTestId('pantalla-detalle-reporte');
    await expect(detalle).toHaveAttribute('data-estado-carga', 'listo');
    await expect(detalle).toContainText('Reporte aprobado con el código C.02');
    await expect(detalle, 'el detalle no atribuye a quien revisa la confirmación de una infracción').not.toContainText(infraccionConfirmada);

    await page.goto('/mis-reportes');
    await page.locator(`[data-testid="lnk-comprobante"][data-reporte-id="${REPORTE.aprobado}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/mis-reportes/${REPORTE.aprobado}/comprobante$`));

    const comprobante = page.getByTestId('pantalla-comprobante');
    await expect(comprobante).toHaveAttribute('data-estado-carga', 'listo');
    await expect(page.getByTestId('marca'), 'layout documento: sin cabecera').toHaveCount(0);
    await expect(page.getByTestId('comprobante-expediente')).toHaveText(EXPEDIENTE_APROBADO);
    const origen = new URL(page.url()).origin;
    await expect(page.getByTestId('qr-codigo')).toHaveAttribute('data-valor', `${origen}/verificar/${EXPEDIENTE_APROBADO}`);
    await expect(page.getByTestId('lnk-verificar-comprobante')).toHaveAttribute('href', `/verificar/${EXPEDIENTE_APROBADO}`);
    await expect(page.getByTestId('comprobante-codigo')).toHaveText('C.02');
    await expect(comprobante).toContainText('Código con que se aprobó');
    await expect(comprobante, 'el comprobante no atribuye a quien revisa la confirmación de una infracción').not.toContainText(infraccionConfirmada);
    await expect(page.getByTestId('comprobante-sin-datos')).toContainText('Este comprobante no contiene datos personales');
    const dom = await volcarDom(page);
    expect(dom).not.toMatch(VOCABULARIO_MOTOR);
    expect(dom).not.toMatch(/sintetico|example\.com/);
    expect(await violacionesClaroYOscuro(page)).toEqual([]);

    await page.getByTestId('btn-imprimir-comprobante').click();
    expect(await page.evaluate(() => (window as unknown as { __impresiones: number }).__impresiones)).toBe(1);
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByTestId('btn-imprimir-comprobante'), '@media print oculta las acciones').toBeHidden();
    await expect(page.getByTestId('qr-codigo')).toBeVisible();
    await page.emulateMedia({ media: 'screen' });
  });

  test('S7 recién recibido: número y QR desde la recepción; ajeno o inexistente: «No encontramos este reporte»', async ({ page }) => {
    await page.goto(`/mis-reportes/${REPORTE.recibido}/comprobante`);
    await expect(page.getByTestId('pantalla-comprobante')).toHaveAttribute('data-estado-carga', 'listo');
    await expect(page.getByTestId('comprobante-expediente')).toHaveText(EXPEDIENTE_RECIBIDO);
    await expect(page.getByTestId('qr-codigo')).toBeVisible();
    await expect(page.getByTestId('aviso-sin-expediente')).toHaveCount(0);

    await page.goto(`/mis-reportes/${REPORTE.ajeno}/comprobante`);
    await expect(page.getByTestId('pantalla-comprobante')).toHaveAttribute('data-estado-carga', 'no_encontrado');
    await expect(page.getByTestId('comprobante-no-encontrado')).toContainText('No encontramos este reporte');
    await expect(page.getByTestId('pantalla-comprobante')).not.toContainText(REPORTE.ajeno);
    await expect(page.getByTestId('qr-codigo')).toHaveCount(0);
    expect(await violacionesSerias(page)).toEqual([]);
  });
});

/**
 * B1 (A-POR-03): el comprobante es una pantalla de sesión, no una superficie pública. Sin sesión no crea ninguna
 * —ni anónima— y no monta el CAPTCHA: va directo a «No encontramos este reporte». Sin sesión inyectada y con Auth
 * interceptado, de modo que un alta anónima se vería como `POST /auth/v1/signup` en el registro. Grupo B1: no
 * consume inicios de sesión, así que corre con `--grep "B1|S10"` y no con las cuentas reales del grupo B2.
 */
test.describe('B1 comprobante sin sesión: no_encontrado y ningún alta anónima (A-POR-03)', () => {
  test.skip(() => !CONFIGURADO_B1, 'Falta apps/web/.env (la clave de la sesión sale de PUBLIC_SUPABASE_URL)');

  test('entrar por URL al comprobante sin sesión no llama a Auth y muestra «No encontramos este reporte»', async ({ page }) => {
    const registro = await interceptarPortal(page, { perfil: null, filas: historialSintetico() });
    await page.goto(`/mis-reportes/${REPORTE.aprobado}/comprobante`);

    const comprobante = page.getByTestId('pantalla-comprobante');
    await expect(comprobante).toHaveAttribute('data-estado-carga', 'no_encontrado');
    await expect(page.getByTestId('comprobante-no-encontrado')).toContainText('No encontramos este reporte');
    await expect(page.getByTestId('qr-codigo')).toHaveCount(0);
    await expect(page.getByTestId('comprobante-expediente')).toHaveCount(0);
    expect(registro.auth.filter((a) => /\/auth\/v1\/signup$/.test(a)), 'ningún alta anónima').toEqual([]);
    expect(registro.auth.filter((a) => /\/auth\/v1\/(otp|verify|token)$/.test(a)), 'ninguna otra llamada a Auth').toEqual([]);
    expect(await violacionesSerias(page)).toEqual([]);
  });
});
