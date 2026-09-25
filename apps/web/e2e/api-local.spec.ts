import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect, test, type Page, type Request } from '@playwright/test';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import type { IngestaReporteV1 } from '@contratos/generated/ts/ingesta_reporte.v1';
import type { ReciboOriginalV1 } from '@contratos/generated/ts/recibo_original.v1';
import type { ReporteCreadoV1 } from '@contratos/generated/ts/reporte_creado.v1';
import { API_LOCAL, CODIGO_EN_PANTALLA, RESPUESTAS_INGESTA, RESPUESTAS_ORIGINAL, RUTA_API, reciboOriginal } from './fixtures/api-custodia';

/**
 * E10 / E10.3 / E9.5 — la web contra la API de custodia REAL en `http://localhost:8000` (services/api, change 2) y
 * `qtpillo-development`. Requiere `PUBLIC_INGESTA_ADAPTADOR=api` y `PUBLIC_API_URL=http://localhost:8000` en
 * `apps/web/.env` (entorno regenerado) y la API en marcha solo durante este spec; si algo falta, cada prueba se
 * omite con el motivo. Un solo proyecto (`escritorio`), `--workers=1` y como mucho 2 corridas por tarea: el remoto
 * limita los inicios de sesión y cada corrida hace 3 (ciudadano, administrador, validador).
 *
 * Escrituras reales: UN reporte por corrida («e2e sintético (api)») y, si ese reporte existe, un acceso
 * registrado al original como administrador. Todo lo demás se intercepta con `page.route` o son lecturas y
 * rechazos de la API sin efectos. La decisión firmada solo corre si el remoto tiene un reporte `en_revision`.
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
const API_URL = (web['PUBLIC_API_URL'] ?? '').trim().replace(/\/+$/, '');
const INGESTA_API = web['PUBLIC_INGESTA_ADAPTADOR'] === 'api' && API_URL === API_LOCAL;
/** Desde Node se habla con la API por la IP de loopback (uvicorn escucha en 127.0.0.1). */
const API_NODE = 'http://127.0.0.1:8000';
const SALUD = `${API_NODE}/v1/salud`;

type Rol = 'CIUDADANO' | 'ADMIN' | 'VALIDADOR';
const ROLES: readonly Rol[] = ['CIUDADANO', 'ADMIN', 'VALIDADOR'];
const credencial = (rol: Rol) => ({ email: e2e[`E2E_${rol}_EMAIL`] ?? '', clave: e2e[`E2E_${rol}_PASSWORD`] ?? '' });

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const PATRON_NOMBRE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|heic)$/;
const DESCRIPCION = 'e2e sintético (api)';
const MIN = 60_000;

interface Prerrequisitos {
  readonly ok: boolean;
  readonly motivo: string;
  /** true si el documento servido en 4200 ya autoriza la API local en `connect-src`. */
  readonly cspServida: boolean;
}

let prerrequisitos: Promise<Prerrequisitos> | null = null;

/** Se comprueba una vez por proceso: entorno, credenciales, API viva y CSP servida. Cada prueba se omite con el motivo. */
function comprobar(baseURL: string): Promise<Prerrequisitos> {
  prerrequisitos ??= (async (): Promise<Prerrequisitos> => {
    const no = (motivo: string): Prerrequisitos => ({ ok: false, motivo, cspServida: false });
    if (!URL_SUPABASE || !ANON) return no('Falta apps/web/.env con PUBLIC_SUPABASE_URL y PUBLIC_SUPABASE_ANON_KEY');
    if (!INGESTA_API) return no(`Requiere PUBLIC_INGESTA_ADAPTADOR=api y PUBLIC_API_URL=${API_LOCAL} en apps/web/.env (regenera el entorno)`);
    for (const rol of ROLES) {
      const { email, clave } = credencial(rol);
      if (!email || !clave) return no(`Falta E2E_${rol}_EMAIL / E2E_${rol}_PASSWORD en .env.web-e2e.local`);
    }
    try {
      const salud = await fetch(SALUD);
      if (!salud.ok) throw new Error(String(salud.status));
    } catch {
      return no(`La API local no responde en ${SALUD}: arráncala (services/api/README.md) solo durante este spec`);
    }
    let cspServida = false;
    try {
      const html = await (await fetch(baseURL)).text();
      cspServida = new RegExp(`connect-src[^;]*${API_LOCAL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`).test(html);
    } catch {
      return no(`No hay servidor web en ${baseURL}`);
    }
    return { ok: true, motivo: '', cspServida };
  })();
  return prerrequisitos;
}

const sesiones = new Map<Rol, Promise<{ cliente: SupabaseClient; sesion: Session }>>();

/** Un inicio de sesión por rol y proceso (cuota del remoto). Las credenciales nunca se imprimen. */
function iniciarSesion(rol: Rol): Promise<{ cliente: SupabaseClient; sesion: Session }> {
  let pendiente = sesiones.get(rol);
  if (!pendiente) {
    pendiente = (async () => {
      const cliente = createClient(URL_SUPABASE, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
      const { email, clave } = credencial(rol);
      const { data, error } = await cliente.auth.signInWithPassword({ email, password: clave });
      if (error || !data.session) throw new Error(`No se pudo iniciar la sesión e2e de ${rol}: ${error?.message ?? 'sin sesión'}`);
      return { cliente, sesion: data.session };
    })();
    sesiones.set(rol, pendiente);
  }
  return pendiente;
}

async function inyectarSesion(page: Page, sesion: Session): Promise<void> {
  const clave = `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token`;
  await page.addInitScript(
    ([k, v]) => {
      if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    },
    [clave, JSON.stringify(sesion)] as const,
  );
}

/**
 * `ng serve` lee `src/index.desarrollo.html` al arrancar: si el entorno se regeneró después, el documento servido
 * no autoriza la API local en `connect-src`. En ese caso el documento se sirve con la meta CSP generada en disco
 * (mismo contenido) y la prueba lo anota; con `ng serve` reiniciado no hace nada.
 */
async function asegurarCspApi(page: Page, baseURL: string, cspServida: boolean): Promise<void> {
  if (cspServida) return;
  const generado = readFileSync(resolve(process.cwd(), 'src', 'index.desarrollo.html'), 'utf8');
  const meta = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(generado)?.[0] ?? '';
  if (!meta.includes(API_LOCAL)) throw new Error('src/index.desarrollo.html no autoriza la API local: regenera el entorno (node scripts/generar-environment.mjs)');
  const origen = new URL(baseURL).origin;
  await page.route(
    (url) => url.origin === origen,
    async (route) => {
      if (route.request().resourceType() !== 'document') {
        await route.continue();
        return;
      }
      const respuesta = await route.fetch();
      const html = (await respuesta.text()).replace(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i, meta);
      await route.fulfill({ status: respuesta.status(), contentType: 'text/html; charset=utf-8', body: html });
    },
  );
  test.info().annotations.push({
    type: 'aviso',
    description: 'ng serve sirve un índice anterior a la regeneración del entorno: la meta CSP del documento se sustituyó por la de src/index.desarrollo.html (mismo contenido). Reinicia ng serve para probar sin este parche.',
  });
}

/** Entrada de `qtpillo-cola/entradas` sin los Blobs (tamaño y tipo en su lugar). */
interface EntradaIdb {
  readonly reporte_id: string;
  readonly estado: string;
  readonly ultimo_tipo: string | null;
  readonly ultimo_codigo: string | null;
  readonly proximo_intento_en: number;
  readonly nombres_objeto: readonly string[] | null;
  /** Fotos (orden 1..n) que ya cambiaron de nombre por un 409; como mucho una vez por foto en la vida de la entrada (A-04). */
  readonly renombradas: readonly number[] | null;
  readonly recibos: readonly { orden: number; nombre: string; ruta_storage: string; recibo: string; expira_en: string }[];
  readonly evidencias: readonly { ruta_storage: string; tamano_bytes: number; mime: string; hash_cliente: string; orden: number }[];
  readonly blobs: readonly { ruta_storage: string; subido: boolean; bytes: number; tipo: string }[];
}

/** Lee la cola del dispositivo sin crear la base (abrirla sin versión la crearía vacía y rompería la app). */
async function leerCola(page: Page): Promise<EntradaIdb[]> {
  return page.evaluate(async () => {
    const bases = await indexedDB.databases();
    if (!bases.some((b) => b.name === 'qtpillo-cola')) return [];
    const bd = await new Promise<IDBDatabase>((ok, mal) => {
      const apertura = indexedDB.open('qtpillo-cola');
      apertura.onsuccess = () => ok(apertura.result);
      apertura.onerror = () => mal(apertura.error);
    });
    try {
      if (!bd.objectStoreNames.contains('entradas')) return [];
      const filas = await new Promise<unknown[]>((ok, mal) => {
        const lectura = bd.transaction('entradas', 'readonly').objectStore('entradas').getAll();
        lectura.onsuccess = () => ok(lectura.result as unknown[]);
        lectura.onerror = () => mal(lectura.error);
      });
      return filas.map((fila) => {
        const e = fila as {
          reporte_id: string;
          estado: string;
          ultimo_tipo: string | null;
          ultimo_codigo: string | null;
          proximo_intento_en: number;
          nombres_objeto?: string[];
          renombradas?: number[];
          recibos?: { orden: number; nombre: string; recibo: { ruta_storage: string; recibo: string; expira_en: string } }[];
          payload: { evidencias: { ruta_storage: string; tamano_bytes: number; mime: string; hash_cliente: string; orden: number }[] };
          blobs: { ruta_storage: string; subido: boolean; blob: Blob }[];
        };
        return {
          reporte_id: e.reporte_id,
          estado: e.estado,
          ultimo_tipo: e.ultimo_tipo,
          ultimo_codigo: e.ultimo_codigo,
          proximo_intento_en: e.proximo_intento_en,
          nombres_objeto: e.nombres_objeto ?? null,
          renombradas: e.renombradas ?? null,
          recibos: (e.recibos ?? []).map((r) => ({ orden: r.orden, nombre: r.nombre, ruta_storage: r.recibo.ruta_storage, recibo: r.recibo.recibo, expira_en: r.recibo.expira_en })),
          evidencias: e.payload.evidencias.map((v) => ({ ruta_storage: v.ruta_storage, tamano_bytes: v.tamano_bytes, mime: v.mime, hash_cliente: v.hash_cliente, orden: v.orden })),
          blobs: e.blobs.map((b) => ({ ruta_storage: b.ruta_storage, subido: b.subido, bytes: b.blob.size, tipo: b.blob.type })),
        };
      });
    } finally {
      bd.close();
    }
  });
}

/** Campo de texto de un multipart (`nombre`), si Chromium expone el cuerpo; `null` si no. */
function campoMultipart(r: Request, campo: string): string | null {
  const cuerpo = r.postDataBuffer()?.toString('latin1');
  if (!cuerpo) return null;
  return new RegExp(`name="${campo}"\\r\\n\\r\\n([^\\r\\n]*)`).exec(cuerpo)?.[1] ?? null;
}

function archivoMultipart(r: Request): string | null {
  const cuerpo = r.postDataBuffer()?.toString('latin1');
  if (!cuerpo) return null;
  return /name="archivo"; filename="([^"]*)"/.exec(cuerpo)?.[1] ?? null;
}

/** Reclamos del JWT de una cabecera Authorization; nunca la clave anon. */
function reclamosJwt(autorizacion: string): Record<string, unknown> {
  const token = autorizacion.replace(/^Bearer\s+/i, '');
  expect(token).not.toBe(ANON);
  expect(token.length).toBeGreaterThan(20);
  return JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
}

interface Trazo {
  readonly tipo: 'original' | 'reporte';
  readonly status: number;
  readonly nombre: string | null;
  readonly archivo: string | null;
  readonly recibos: string | null;
  readonly autorizacion: string;
  readonly payload: IngestaReporteV1 | null;
  /** Cuerpo JSON de la respuesta (real o simulada); `undefined` mientras se lee, `null` si no era JSON. */
  cuerpo: unknown;
}

/** Anota cada POST a la API de ingesta (originales y reporte) con su respuesta, reales o interceptadas. */
function registrarApi(page: Page): Trazo[] {
  const trazos: Trazo[] = [];
  page.on('response', (respuesta) => {
    const r = respuesta.request();
    const url = r.url();
    if (r.method() !== 'POST' || !url.startsWith(`${API_LOCAL}/v1/reportes`)) return;
    const tipo = url.endsWith('/originales') ? 'original' : url === `${API_LOCAL}${RUTA_API.reportes}` ? 'reporte' : null;
    if (!tipo) return;
    const trazo: Trazo = {
      tipo,
      status: respuesta.status(),
      nombre: tipo === 'original' ? campoMultipart(r, 'nombre') : null,
      archivo: tipo === 'original' ? archivoMultipart(r) : null,
      recibos: r.headers()['qtpillo-recibos'] ?? null,
      autorizacion: r.headers()['authorization'] ?? '',
      payload: tipo === 'reporte' ? (r.postDataJSON() as IngestaReporteV1) : null,
      cuerpo: undefined,
    };
    trazos.push(trazo);
    respuesta
      .json()
      .then((c: unknown) => {
        trazo.cuerpo = c;
      })
      .catch(() => {
        trazo.cuerpo = null;
      });
  });
  return trazos;
}

async function esperarTrazos(trazos: Trazo[], n: number): Promise<void> {
  await expect.poll(() => trazos.length, { timeout: 15_000 }).toBe(n);
  await expect.poll(() => trazos.every((t) => t.cuerpo !== undefined), { timeout: 15_000 }).toBe(true);
}

/** Consentimiento → una foto con la cámara falsa (tap obligatorio) → revisión con descripción sintética. */
async function capturarHastaRevision(page: Page): Promise<void> {
  await page.goto('/reportar');
  await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '1', { timeout: 30_000 });
  await page.getByTestId('btn-consentir').click();
  await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '2');
  await expect(page.getByTestId('visor-camara')).toHaveAttribute('data-camara', 'activa', { timeout: 20_000 });
  await expect(page.getByTestId('estado-gps')).toHaveAttribute('data-estado', 'listo', { timeout: 20_000 });
  await page.getByTestId('zona-tap').click({ position: { x: 140, y: 160 } });
  await expect(page.getByTestId('btn-disparar')).toBeEnabled();
  await page.getByTestId('btn-disparar').click();
  await expect(page.getByTestId('contador-fotos')).toHaveText('1 de 3');
  await page.getByTestId('btn-revisar').click();
  await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '3');
  await page.getByTestId('input-descripcion').fill(DESCRIPCION);
  // En la revisión no hay selector de archivos en ningún modo: la galería del modo demo (DA-61) vive solo en la captura.
  await expect(page.locator('input[type="file"]')).toHaveCount(0);
}

function reporteIdDe(url: string): string {
  return /\/v1\/reportes\/([^/]+)\/originales$/.exec(url)?.[1] ?? '';
}

/** Reporte real creado en esta corrida (lo usan las pruebas del original con motivo). */
let reporteCreadoEnCorrida: string | null = null;

/**
 * `local-network-access`: Chromium (Local Network Access) deniega en headless todo `fetch` a una dirección `loopback`
 * (`net::ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`); sin el permiso la web ve la API local como caída (`red`). En
 * un Chrome con interfaz el navegador lo pregunta una vez; en producción la API es `https://` y no aplica.
 */
test.use({
  permissions: ['camera', 'geolocation', 'local-network-access'],
  geolocation: { latitude: 6.2442, longitude: -75.5812, accuracy: 12 },
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test.describe('ingesta por la API real (DA-20, DA-21)', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'La cámara falsa es de Chromium');
  test.skip(({ isMobile }) => isMobile, 'Un solo proyecto (escritorio): cada corrida crea un reporte real y consume tres inicios de sesión');

  test('nombre estable y recibo guardados antes de POST /v1/reportes; 422 interceptado una vez → misma foto, mismo nombre → 200 real → 201 real; aparece en Mis reportes', async ({ page, baseURL }) => {
    test.setTimeout(150_000);
    const p = await comprobar(baseURL ?? '');
    test.skip(!p.ok, p.motivo);
    const { cliente, sesion } = await iniciarSesion('CIUDADANO');
    await inyectarSesion(page, sesion);
    await asegurarCspApi(page, baseURL ?? '', p.cspServida);
    const trazos = registrarApi(page);

    let colaAntesDelPost: EntradaIdb[] | null = null;
    let rechazado = false;
    await page.route(RUTA_API.patronReportes, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      if (!rechazado) {
        // Primer intento: la API «rechaza» los recibos; antes, foto de lo que ya estaba en el dispositivo.
        rechazado = true;
        colaAntesDelPost = await leerCola(page);
        await route.fulfill(RESPUESTAS_INGESTA.reciboInvalido);
        return;
      }
      await route.continue();
    });

    await capturarHastaRevision(page);
    await page.getByTestId('btn-enviar').click();
    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'enviado', { timeout: 60_000 });
    await expect(page.getByTestId('indicador-pasos')).toHaveAttribute('data-paso', '4');
    await expect(recibo).toContainText('Recibimos tu reporte');
    await expect(recibo.getByTestId('badge-estado')).toBeVisible();
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
    expect(reporteId).toMatch(UUID_V4);
    reporteCreadoEnCorrida = reporteId;
    test.info().annotations.push({ type: 'reporte_id', description: reporteId });

    // Red: original (201 real) → reporte (422 interceptado) → mismo original, mismo nombre (200 real) → reporte (201 real).
    await esperarTrazos(trazos, 4);
    expect(trazos.map((t) => `${t.tipo}:${t.status}`)).toEqual(['original:201', 'reporte:422', 'original:200', 'reporte:201']);
    const [subida1, , subida2, ingesta2] = trazos;
    const r1 = subida1?.cuerpo as ReciboOriginalV1;
    const r2 = subida2?.cuerpo as ReciboOriginalV1;
    const nombre = r1.ruta_storage.split('/').pop() ?? '';
    expect(nombre).toMatch(PATRON_NOMBRE);
    expect(r1.ruta_storage).toBe(`${sesion.user.id}/${reporteId}/${nombre}`);
    expect(r2.ruta_storage).toBe(r1.ruta_storage);
    expect(r2.sha256_servidor).toBe(r1.sha256_servidor);
    expect(r2.tamano_bytes).toBe(r1.tamano_bytes);
    expect(r2.recibo).not.toBe(r1.recibo);
    expect(Date.parse(r1.expira_en) - Date.now()).toBeGreaterThan(6 * 24 * 60 * MIN);
    for (const t of [subida1, subida2]) {
      if (t?.nombre !== null) expect(t?.nombre).toBe(nombre);
      if (t?.archivo !== null) expect(t?.archivo).toBe(nombre);
    }
    // Qtpillo-Recibos lleva exactamente el recibo vigente de cada intento; el payload es el mismo (nombre estable).
    expect(trazos[1]?.recibos).toBe(r1.recibo);
    expect(ingesta2?.recibos).toBe(r2.recibo);
    expect(trazos[1]?.payload).toEqual(ingesta2?.payload);
    const payload = ingesta2?.payload as IngestaReporteV1;
    expect(payload).toMatchObject({ reporte_id: reporteId, origen_captura: 'live', descripcion: DESCRIPCION });
    expect(payload.evidencias).toHaveLength(1);
    expect(payload.evidencias[0]).toMatchObject({ ruta_storage: r1.ruta_storage, mime: r1.mime, tamano_bytes: r1.tamano_bytes, orden: 1 });
    // La huella que calculó el dispositivo coincide con la que la API calculó al recibir los bytes (DA-20).
    expect(payload.evidencias[0]?.hash_cliente).toBe(r1.sha256_servidor);
    const creado = ingesta2?.cuerpo as ReporteCreadoV1;
    expect(creado).toMatchObject({ reporte_id: reporteId });
    expect(typeof creado.recibido_en).toBe('string');
    expect(['recibido', 'en_analisis']).toContain(creado.estado);
    for (const t of trazos) expect(reclamosJwt(t.autorizacion)).toMatchObject({ sub: sesion.user.id, role: 'authenticated' });

    // E10.3: antes del primer POST /v1/reportes, el dispositivo ya tenía nombre estable, recibo y foto marcada como subida.
    expect(colaAntesDelPost).toHaveLength(1);
    const guardada = (colaAntesDelPost as unknown as EntradaIdb[])[0];
    expect(guardada?.reporte_id).toBe(reporteId);
    expect(guardada?.estado).toBe('enviando');
    expect(guardada?.nombres_objeto).toEqual([nombre]);
    expect(guardada?.recibos).toEqual([{ orden: 1, nombre, ruta_storage: r1.ruta_storage, recibo: r1.recibo, expira_en: r1.expira_en }]);
    expect(guardada?.blobs[0]).toMatchObject({ ruta_storage: r1.ruta_storage, subido: true, bytes: r1.tamano_bytes, tipo: r1.mime });
    expect(guardada?.evidencias[0]).toMatchObject({ ruta_storage: r1.ruta_storage, hash_cliente: r1.sha256_servidor });

    // Confirmado: la entrada salió del dispositivo y el reporte es visible para su autor.
    expect(await leerCola(page)).toEqual([]);
    await expect(page.getByTestId('cola-pendientes')).toHaveCount(0);
    await page.getByTestId('btn-ver-mis-reportes').click();
    await expect(page.getByTestId('pantalla-mis-reportes')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator(`[data-testid="item-reporte"][data-reporte-id="${reporteId}"]`)).toBeVisible({ timeout: 30_000 });
    const { data, error } = await cliente.from('v_mis_reportes').select('reporte_id, estado').eq('reporte_id', reporteId);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  test('409 original_ya_subido interceptado: nombre nuevo escrito en IndexedDB antes de volver a subir; el reporte lleva la ruta nueva (sin escrituras reales)', async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const p = await comprobar(baseURL ?? '');
    test.skip(!p.ok, p.motivo);
    const { cliente, sesion } = await iniciarSesion('CIUDADANO');
    await inyectarSesion(page, sesion);
    await asegurarCspApi(page, baseURL ?? '', p.cspServida);
    const trazos = registrarApi(page);
    const uid = sesion.user.id;

    let primerNombre = '';
    let colaTrasRenombrar: EntradaIdb[] | null = null;
    let subidas = 0;
    await page.route(RUTA_API.patronOriginales, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      subidas++;
      const cola = await leerCola(page);
      const entrada = cola[0];
      const nombre = entrada?.nombres_objeto?.[0] ?? '';
      if (subidas === 1) {
        primerNombre = nombre;
        await route.fulfill(RESPUESTAS_ORIGINAL.yaSubido);
        return;
      }
      colaTrasRenombrar = cola;
      const reporteId = reporteIdDe(route.request().url());
      await route.fulfill(RESPUESTAS_ORIGINAL.creado(reciboOriginal({ uid, reporteId, nombre, tamano: entrada?.blobs[0]?.bytes })));
    });
    await page.route(RUTA_API.patronReportes, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      const cuerpo = route.request().postDataJSON() as IngestaReporteV1;
      await route.fulfill(RESPUESTAS_INGESTA.creado(cuerpo.reporte_id));
    });

    await capturarHastaRevision(page);
    await page.getByTestId('btn-enviar').click();
    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'enviado', { timeout: 60_000 });
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';
    expect(reporteId).toMatch(UUID_V4);

    expect(subidas).toBe(2);
    const renombrada = (colaTrasRenombrar as unknown as EntradaIdb[] | null)?.[0];
    const nuevo = renombrada?.nombres_objeto?.[0] ?? '';
    expect(primerNombre).toMatch(PATRON_NOMBRE);
    expect(nuevo).toMatch(PATRON_NOMBRE);
    expect(nuevo).not.toBe(primerNombre);
    expect(nuevo.split('.').pop()).toBe(primerNombre.split('.').pop());
    const rutaNueva = `${uid}/${reporteId}/${nuevo}`;
    // El nombre nuevo ya estaba en el dispositivo (nombres, blob y payload) cuando llegó la segunda subida; sin recibo todavía.
    expect(renombrada?.blobs[0]).toMatchObject({ ruta_storage: rutaNueva, subido: false });
    expect(renombrada?.evidencias[0]?.ruta_storage).toBe(rutaNueva);
    expect(renombrada?.recibos).toEqual([]);
    // A-04: la foto 1 queda marcada como renombrada antes de la segunda subida (un solo renombre por foto en la vida de la entrada).
    expect(renombrada?.renombradas).toEqual([1]);

    await esperarTrazos(trazos, 3);
    expect(trazos.map((t) => `${t.tipo}:${t.status}`)).toEqual(['original:409', 'original:201', 'reporte:201']);
    const [primera, segunda, ingesta] = trazos;
    if (primera?.nombre !== null) expect(primera?.nombre).toBe(primerNombre);
    if (segunda?.nombre !== null) expect(segunda?.nombre).toBe(nuevo);
    if (segunda?.archivo !== null) expect(segunda?.archivo).toBe(nuevo);
    expect(ingesta?.payload?.evidencias[0]?.ruta_storage).toBe(rutaNueva);
    expect(ingesta?.recibos).toBe(reciboOriginal({ uid, reporteId, nombre: nuevo }).recibo);
    expect(await leerCola(page)).toEqual([]);
    // Nada llegó al remoto: la ingesta fue simulada.
    const { data } = await cliente.from('v_mis_reportes').select('reporte_id').eq('reporte_id', reporteId);
    expect(data).toEqual([]);
  });

  test('429 limite_ingesta interceptado con Retry-After: recibo con el mensaje de límite, entrada en espera y sin reintento al disparar online', async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const p = await comprobar(baseURL ?? '');
    test.skip(!p.ok, p.motivo);
    const { sesion } = await iniciarSesion('CIUDADANO');
    await inyectarSesion(page, sesion);
    await asegurarCspApi(page, baseURL ?? '', p.cspServida);
    const trazos = registrarApi(page);
    const uid = sesion.user.id;

    await page.route(RUTA_API.patronOriginales, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      const entrada = (await leerCola(page))[0];
      await route.fulfill(
        RESPUESTAS_ORIGINAL.creado(reciboOriginal({ uid, reporteId: reporteIdDe(route.request().url()), nombre: entrada?.nombres_objeto?.[0] ?? '', tamano: entrada?.blobs[0]?.bytes })),
      );
    });
    let intentos = 0;
    await page.route(RUTA_API.patronReportes, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      intentos++;
      await route.fulfill(RESPUESTAS_INGESTA.limite(900));
    });

    await capturarHastaRevision(page);
    const antes = Date.now();
    await page.getByTestId('btn-enviar').click();
    const recibo = page.getByTestId('recibo-reporte');
    await expect(recibo).toHaveAttribute('data-envio', 'pendiente', { timeout: 60_000 });
    await expect(recibo).toContainText('Guardado en tu dispositivo');
    const aviso = page.getByTestId('recibo-aviso');
    await expect(aviso).toContainText('Enviaste muchos reportes en poco tiempo');
    await expect(aviso).toContainText(CODIGO_EN_PANTALLA.ingesta.limite);
    await expect(aviso).not.toContainText(/eje|máximo|ventana|429 /);
    const cola = page.getByTestId('cola-pendientes');
    await expect(cola).toHaveAttribute('data-cantidad', '1');
    await expect(cola).toHaveAttribute('data-motivo', 'limite');
    await expect(page.getByTestId('btn-reintentar-cola')).toHaveCount(0);
    const reporteId = (await recibo.getAttribute('data-reporte-id')) ?? '';

    // La entrada queda pendiente hasta la hora que fijó Retry-After, con su recibo guardado.
    const [entrada] = await leerCola(page);
    expect(entrada).toMatchObject({ reporte_id: reporteId, estado: 'pendiente', ultimo_tipo: 'limite', ultimo_codigo: CODIGO_EN_PANTALLA.ingesta.limite });
    expect(entrada?.recibos).toHaveLength(1);
    expect(entrada?.proximo_intento_en ?? 0).toBeGreaterThanOrEqual(antes + 14 * MIN);
    expect(entrada?.proximo_intento_en ?? 0).toBeLessThanOrEqual(Date.now() + 16 * MIN);

    // Ni online ni focus la adelantan: un solo POST /v1/reportes y una sola subida.
    expect(intentos).toBe(1);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
    });
    await page.waitForTimeout(2_000);
    expect(intentos).toBe(1);
    await esperarTrazos(trazos, 2);
    expect(trazos.map((t) => `${t.tipo}:${t.status}`)).toEqual(['original:201', 'reporte:429']);
    expect((await leerCola(page))[0]?.estado).toBe('pendiente');
  });
});

test.describe('API de custodia real: original con motivo (GET /v1/evidencias/{id}/url)', () => {
  test.skip(({ isMobile }) => isMobile, 'Solo en escritorio: un proyecto por corrida');

  interface RespuestaHttp {
    readonly status: number;
    readonly tipo: string;
    readonly cuerpo: Record<string, unknown> | null;
  }

  async function pedirUrl(token: string, evidenciaId: string, motivo?: string): Promise<RespuestaHttp> {
    const url = new URL(RUTA_API.urlEvidencia(evidenciaId), API_NODE);
    if (motivo !== undefined) url.searchParams.set('motivo', motivo);
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json, application/problem+json' } });
    return { status: r.status, tipo: r.headers.get('content-type') ?? '', cuerpo: (await r.json().catch(() => null)) as Record<string, unknown> | null };
  }

  /** Una evidencia original visible para el backoffice: la del reporte creado en esta corrida o, si no, cualquiera. */
  async function evidenciaOriginal(cliente: SupabaseClient): Promise<string | null> {
    if (reporteCreadoEnCorrida) {
      const { data } = await cliente.from('evidencias').select('id').eq('reporte_id', reporteCreadoEnCorrida).eq('tipo', 'original').limit(1);
      if (data?.[0]?.id) return data[0].id as string;
    }
    const { data } = await cliente.from('evidencias').select('id').eq('tipo', 'original').limit(1);
    return (data?.[0]?.id as string | undefined) ?? null;
  }

  test('administrador con motivo codificado → 200 url_evidencia.v1 (original, ttl 60 s) tras registrar el acceso', async ({ baseURL }) => {
    const p = await comprobar(baseURL ?? '');
    test.skip(!p.ok, p.motivo);
    const admin = await iniciarSesion('ADMIN');
    const evidenciaId = await evidenciaOriginal(admin.cliente);
    test.skip(!evidenciaId, 'El remoto no tiene evidencias originales visibles: el 200 se cubre con fixtures interceptados (expediente.spec.ts)');
    const r = await pedirUrl(admin.sesion.access_token, evidenciaId ?? '', 'auditoria_custodia');
    expect(r.status).toBe(200);
    expect(r.tipo).toContain('application/json');
    expect(r.cuerpo).toMatchObject({ evidencia_id: evidenciaId, original: true, ttl_segundos: 60 });
    expect(String(r.cuerpo?.['url'])).toMatch(/^https:\/\//);
    expect(Date.parse(String(r.cuerpo?.['expira_en'])) - Date.now()).toBeLessThanOrEqual(61_000);
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/evidencias-originales\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/); // la ruta del bucket viaja solo dentro de la URL firmada
  });

  test('validador → 403 acceso_denegado (real, sin efectos): un validador nunca abre originales', async ({ baseURL }) => {
    const p = await comprobar(baseURL ?? '');
    test.skip(!p.ok, p.motivo);
    const validador = await iniciarSesion('VALIDADOR');
    const evidenciaId = await evidenciaOriginal(validador.cliente);
    test.skip(!evidenciaId, 'El remoto no tiene evidencias originales visibles');
    const r = await pedirUrl(validador.sesion.access_token, evidenciaId ?? '', 'auditoria_custodia');
    expect(r.status).toBe(403);
    expect(r.tipo).toContain('application/problem+json');
    expect(r.cuerpo).toMatchObject({ status: 403, code: 'acceso_denegado' });
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/@|password|jwt/i);
  });

  test('evidencia inexistente → 404 evidencia_no_encontrada; motivo fuera del catálogo → 422 motivo_invalido (reales, sin efectos)', async ({ baseURL }) => {
    const p = await comprobar(baseURL ?? '');
    test.skip(!p.ok, p.motivo);
    const admin = await iniciarSesion('ADMIN');
    const inexistente = '00000000-0000-4000-8000-00000000e2e0';
    const noEncontrada = await pedirUrl(admin.sesion.access_token, inexistente, 'auditoria_custodia');
    expect(noEncontrada.status).toBe(404);
    expect(noEncontrada.tipo).toContain('application/problem+json');
    expect(noEncontrada.cuerpo).toMatchObject({ status: 404, code: 'evidencia_no_encontrada' });

    const motivoInvalido = await pedirUrl(admin.sesion.access_token, inexistente, 'curiosidad');
    expect(motivoInvalido.status).toBe(422);
    expect(motivoInvalido.tipo).toContain('application/problem+json');
    expect(motivoInvalido.cuerpo).toMatchObject({ status: 422, code: 'motivo_invalido' });
  });
});

test.describe('decisión firmada por la API real (POST /v1/reportes/{id}/decisiones)', () => {
  test.skip(({ isMobile }) => isMobile, 'El backoffice se prueba en escritorio');

  test('rechazo con motivo contra :8000 — solo si el remoto tiene un reporte en_revision', async ({ page, baseURL }) => {
    test.setTimeout(120_000);
    const p = await comprobar(baseURL ?? '');
    test.skip(!p.ok, p.motivo);
    const validador = await iniciarSesion('VALIDADOR');
    const { data: enRevision } = await validador.cliente.from('reportes').select('id').eq('estado', 'en_revision').limit(1);
    const reporteId = (enRevision?.[0]?.id as string | undefined) ?? '';
    test.skip(!reporteId, 'El remoto no tiene reportes en_revision hasta G.4 (worker + reserva de corridas simuladas): la decisión firmada contra :8000 no se simula');

    await inyectarSesion(page, validador.sesion);
    await asegurarCspApi(page, baseURL ?? '', p.cspServida);
    const respuestas: { status: number; cuerpo: unknown }[] = [];
    page.on('response', async (r) => {
      if (r.request().method() === 'POST' && r.url() === `${API_LOCAL}${RUTA_API.decisiones(reporteId)}`) {
        respuestas.push({ status: r.status(), cuerpo: await r.json().catch(() => null) });
      }
    });

    await page.goto(`/backoffice/${reporteId}`);
    await expect(page.getByTestId('expediente-cabecera')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('btn-rechazar').click();
    await page.getByTestId('select-categoria').selectOption('no_es_infraccion');
    await page.getByTestId('input-motivo').fill('Decisión e2e sintética contra la API local: no hay vehículo en la zona señalada por el ciudadano.');
    await expect(page.getByTestId('btn-registrar-decision')).toBeEnabled();
    await page.getByTestId('btn-registrar-decision').click();
    await expect(page.getByTestId('decision-resultado')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('decision-firma')).toHaveText(/Firmada|Firma pendiente/);
    await expect.poll(() => respuestas.length).toBe(1);
    expect(respuestas[0]?.status).toBe(201);
    const registrada = respuestas[0]?.cuerpo as DecisionRegistradaV1;
    expect(registrada).toMatchObject({ reporte_id: reporteId, accion: 'rechazar', estado_reporte: 'rechazado' });
    expect(['firmada', 'pendiente']).toContain(registrada.firma.estado);
    test.info().annotations.push({ type: 'decision_id', description: registrada.decision_id });
  });
});
