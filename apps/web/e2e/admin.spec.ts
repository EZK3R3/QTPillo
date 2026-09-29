import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { emularEsquema } from './fixtures/esquema';

/**
 * Administración ampliada (`/backoffice/admin/**`, E4, E5, E6) contra qtpillo-development con la cuenta
 * administradora e2e (.env.web-e2e.local, sin imprimir). Las LECTURAS (GET/HEAD) son reales; las RPC de
 * administración de `RPC_ADMIN` se interceptan y se responden con datos sintéticos; cualquier otra petición que
 * pueda escribir (PATCH/POST/DELETE sobre tablas y POST a una RPC fuera de `RPC_ADMIN`) se aborta y se registra,
 * de modo que el remoto no cambia. Con `QX_E2E_ESCRITURAS_ADMIN=1` nada se intercepta ni se aborta y las
 * escrituras llegan a la base: úsalo solo a propósito y con datos de prueba.
 * Escritorio; axe en claro y oscuro sobre la navegación.
 */
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);
const ESCRITURAS_REALES = process.env['QX_E2E_ESCRITURAS_ADMIN'] === '1';
const SECCIONES = ['catalogos', 'roles', 'perfiles', 'configuraciones', 'clientes', 'claves', 'simulacion', 'auditoria'] as const;
const RPC_ADMIN = new Set([
  'crear_cliente_integracion',
  'rotar_cliente_integracion',
  'cambiar_activo_cliente_integracion',
  'crear_borrador_perfil',
  'publicar_perfil',
  'publicar_configuracion',
  'registrar_clave_firma',
  'publicar_corpus_cnt',
]);
const UUID_SINTETICO = '0e2e0000-0000-4000-8000-00000000ad01';
const API_KEY_SINTETICA = `qtp_e2e0${'f'.repeat(56)}`;
const API_KEY_ROTADA = `qtp_e2e1${'e'.repeat(56)}`;
/** 32 bytes fijos en base64: clave pública sintética, no corresponde a ninguna clave real. */
const PUBLICA_SINTETICA = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 31 + 7) % 256)).toString('base64');
const PRIVADA_PEM = '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIA==\n-----END PRIVATE KEY-----';

function leerCredenciales(): Record<string, string> {
  const ruta = resolve(process.cwd(), '..', '..', '.env.web-e2e.local');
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

const CREDENCIALES = leerCredenciales();
const tieneAdmin = !!(CREDENCIALES['E2E_ADMIN_EMAIL'] && CREDENCIALES['E2E_ADMIN_PASSWORD']);

async function entrar(page: Page, volver = '/backoffice/admin'): Promise<void> {
  await page.goto(`/entrar?volver=${encodeURIComponent(volver)}`);
  await page.getByTestId('input-correo').fill(CREDENCIALES['E2E_ADMIN_EMAIL'] ?? '');
  await page.getByTestId('input-contrasena-entrar').fill(CREDENCIALES['E2E_ADMIN_PASSWORD'] ?? '');
  await page.getByTestId('btn-entrar').click();
  await expect(page.getByTestId('pantalla-admin')).toBeVisible({ timeout: 20_000 });
}

/**
 * Errores de consola y de página. Chromium solo dice «Failed to load resource: … 401» sin la URL: cada respuesta ≥ 400 se añade
 * también como `HTTP <status> <método> <ruta>` (sin query ni cabeceras) para que un rojo diga qué lectura falló.
 */
function capturarErroresConsola(page: Page): string[] {
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errores.push(m.text());
  });
  page.on('pageerror', (e) => errores.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errores.push(`HTTP ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  return errores;
}

async function violacionesSerias(page: Page) {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

interface LlamadaRpc {
  readonly nombre: string;
  readonly cuerpo: Record<string, unknown>;
}

interface Registro {
  /** RPC de administración enviadas por la web, en orden, con su cuerpo. */
  readonly rpc: LlamadaRpc[];
  /**
   * Peticiones que pueden escribir fuera de `RPC_ADMIN`: PATCH/POST/DELETE sobre tablas (DA-17) y POST a RPC no listadas
   * (se marcan con «(rpc no listada)»). Se abortan salvo QX_E2E_ESCRITURAS_ADMIN=1 y siempre deben quedar vacías.
   */
  readonly directas: string[];
}

function respuestaSintetica(nombre: string, objeto: boolean): { status: number; body?: string } {
  switch (nombre) {
    case 'crear_cliente_integracion': {
      const fila = { cliente_id: UUID_SINTETICO, prefijo_clave: API_KEY_SINTETICA.slice(0, 8), api_key: API_KEY_SINTETICA };
      return { status: 200, body: JSON.stringify(objeto ? fila : [fila]) };
    }
    case 'rotar_cliente_integracion': {
      const fila = { prefijo_clave: API_KEY_ROTADA.slice(0, 8), api_key: API_KEY_ROTADA };
      return { status: 200, body: JSON.stringify(objeto ? fila : [fila]) };
    }
    case 'cambiar_activo_cliente_integracion':
      return { status: 204 };
    default:
      return { status: 200, body: JSON.stringify(UUID_SINTETICO) };
  }
}

/**
 * Registra toda escritura; salvo QX_E2E_ESCRITURAS_ADMIN=1, responde las RPC de `RPC_ADMIN` con datos sintéticos y aborta
 * las escrituras directas y las RPC no listadas (A-10: una RPC nueva o renombrada nunca llega al remoto por descuido).
 */
async function vigilarEscrituras(page: Page): Promise<Registro> {
  const registro: Registro = { rpc: [], directas: [] };
  const manejar = async (route: Route) => {
    const peticion = route.request();
    const metodo = peticion.method();
    const recurso = new URL(peticion.url()).pathname.replace(/^.*\/rest\/v1\//, '');
    if (metodo === 'GET' || metodo === 'HEAD' || metodo === 'OPTIONS') {
      await route.continue();
      return;
    }
    const rpc = /^rpc\/(.+)$/.exec(recurso)?.[1];
    if (rpc && RPC_ADMIN.has(rpc)) {
      registro.rpc.push({ nombre: rpc, cuerpo: (peticion.postDataJSON() ?? {}) as Record<string, unknown> });
      if (ESCRITURAS_REALES) {
        await route.continue();
        return;
      }
      const objeto = (peticion.headers()['accept'] ?? '').includes('vnd.pgrst.object');
      const respuesta = respuestaSintetica(rpc, objeto);
      await route.fulfill({ status: respuesta.status, contentType: 'application/json; charset=utf-8', body: respuesta.body ?? '' });
      return;
    }
    // Fuera de RPC_ADMIN: tablas y RPC no listadas. La administración no usa RPC de lectura por POST; si una sección
    // las necesitara, se añaden a una lista explícita de lecturas, nunca pasan por defecto.
    registro.directas.push(rpc ? `${metodo} ${recurso} (rpc no listada)` : `${metodo} ${recurso}`);
    if (ESCRITURAS_REALES) await route.continue();
    else await route.abort('blockedbyclient');
  };
  await page.route('**/rest/v1/**', manejar);
  return registro;
}

async function confirmar(page: Page): Promise<void> {
  const dialogo = page.getByTestId('dialogo-confirmacion');
  await expect(dialogo).toBeVisible();
  await page.getByTestId('dialogo-confirmar').click();
  await expect(dialogo).toHaveCount(0);
}

test.describe('administración ampliada (E4, E5, E6)', () => {
  test.beforeEach(({ browserName: _navegador }, info) => {
    test.skip(info.project.name !== 'escritorio', 'El backoffice se prueba en escritorio');
    test.skip(!tieneAdmin, 'Faltan credenciales del administrador e2e');
    // Cada prueba inicia sesión y lee del remoto: 30 s se agotan con la suite en paralelo.
    test.setTimeout(90_000);
  });

  test('las ocho secciones se navegan con lecturas reales, sin errores de consola ni violaciones serias en claro y oscuro', async ({ page }) => {
    test.setTimeout(180_000);
    const errores = capturarErroresConsola(page);
    const registro = await vigilarEscrituras(page);
    await entrar(page);
    await expect(page).toHaveURL(/\/backoffice\/admin\/catalogos$/);
    for (const seccion of SECCIONES) {
      await page.getByTestId(`tab-${seccion}`).click();
      await expect(page).toHaveURL(new RegExp(`/backoffice/admin/${seccion}$`));
      await expect(page.getByTestId(`tab-${seccion}`)).toHaveAttribute('aria-current', 'page');
      const cuerpo = page.getByTestId(`seccion-admin-${seccion}`);
      await expect(cuerpo).toBeVisible();
      await expect(cuerpo.locator('[data-testid="esqueleto"]')).toHaveCount(0, { timeout: 20_000 });
      // El título de la sección es el primer h2; un estado vacío añade el suyo («Sin datos»).
      await expect(cuerpo.locator('h2').first()).toBeVisible();
    }
    // Los errores de consola se evalúan ANTES de axe: axe-core dispara a propósito la CSP (connect-src).
    expect(errores).toEqual([]);
    expect(registro.rpc).toEqual([]);
    expect(registro.directas).toEqual([]);
    for (const esquema of ['light', 'dark'] as const) {
      await emularEsquema(page, esquema);
      await page.getByTestId('tab-clientes').click();
      await expect(page.getByTestId('seccion-admin-clientes')).toBeVisible();
      expect(await violacionesSerias(page), esquema).toEqual([]);
    }
  });

  test('clientes: la api key se ve una sola vez al crear y al rotar; datos personales nunca por defecto (E4)', async ({ page }) => {
    const registro = await vigilarEscrituras(page);
    await entrar(page, '/backoffice/admin/clientes');
    await expect(page.getByTestId('form-cliente')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('chk-scope-datos_personales-leer')).not.toBeChecked();
    await expect(page.getByTestId('chk-scope-expedientes-leer')).toBeChecked();
    await expect(page.getByTestId('aviso-scope-sensible')).toHaveCount(0);
    await page.getByTestId('chk-scope-datos_personales-leer').check();
    await expect(page.getByTestId('aviso-scope-sensible')).toBeVisible();
    await page.getByTestId('chk-scope-datos_personales-leer').uncheck();

    // Nombre corto: se rechaza en el navegador sin llamar a la RPC.
    await page.getByTestId('input-nombre-cliente').fill('ab');
    await page.getByTestId('btn-crear-cliente').click();
    await expect(page.getByTestId('errores-cliente')).toBeVisible();
    expect(registro.rpc).toEqual([]);

    const nombre = `e2e-cliente-${Date.now()}`;
    await page.getByTestId('input-nombre-cliente').fill(nombre);
    await page.getByTestId('chk-scope-estadisticas-leer').check();
    await page.getByTestId('btn-crear-cliente').click();
    await confirmar(page);
    const panel = page.getByTestId('clave-emitida');
    await expect(panel).toBeVisible();
    const clave = (await page.getByTestId('output-api-key').textContent())?.trim() ?? '';
    expect(clave).toMatch(/^qtp_[0-9a-f]{60}$/);
    expect(registro.rpc.map((r) => r.nombre)).toEqual(['crear_cliente_integracion']);
    expect(registro.rpc[0]?.cuerpo).toMatchObject({ p_nombre: nombre, p_scopes: ['expedientes:leer', 'estadisticas:leer'] });
    // Ni el aviso ni el resto de la pantalla repiten la clave: solo el <output>.
    await expect(page.getByTestId('admin-aviso')).not.toContainText(clave);
    await expect(page.getByTestId('btn-cerrar-clave')).toBeDisabled();
    await page.getByTestId('chk-clave-guardada').check();
    await page.getByTestId('btn-cerrar-clave').click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('pantalla-admin')).not.toContainText(clave);

    const filas = page.getByTestId('tabla-clientes').locator('tbody tr');
    if ((await filas.count()) === 0) {
      test.info().annotations.push({ type: 'clientes', description: 'sin clientes en el remoto: rotar no se prueba' });
      return;
    }
    await filas.first().getByTestId('btn-rotar-cliente').click();
    await confirmar(page);
    await expect(page.getByTestId('clave-emitida')).toBeVisible();
    expect(registro.rpc.map((r) => r.nombre)).toEqual(['crear_cliente_integracion', 'rotar_cliente_integracion']);
    expect(registro.directas).toEqual([]);
  });

  test('configuraciones: JSON inválido no viaja; un cambio válido muestra el diff y publica la versión siguiente por RPC (E5.2)', async ({ page }) => {
    const registro = await vigilarEscrituras(page);
    await entrar(page, '/backoffice/admin/configuraciones');
    await page.getByTestId('select-clave-configuracion').selectOption('mapa_calor');
    const editor = page.getByTestId('editor-configuracion');
    await expect(editor).toHaveValue(/k_minimo/, { timeout: 20_000 });
    const vigente = JSON.parse((await editor.inputValue()) || '{}') as { version?: number; k_minimo?: number };

    await editor.fill('{"version": 1, k_minimo: 3}');
    await page.getByTestId('btn-revisar-configuracion').click();
    await expect(page.getByTestId('errores-configuracion')).toContainText('JSON');
    await expect(page.getByTestId('btn-publicar-configuracion')).toBeDisabled();

    await editor.fill(JSON.stringify({ version: 1, k_minimo: 0 }));
    await page.getByTestId('btn-revisar-configuracion').click();
    await expect(page.getByTestId('errores-configuracion')).toContainText('/k_minimo');
    expect(registro.rpc).toEqual([]);

    const nuevoK = (vigente.k_minimo ?? 5) + 1;
    await editor.fill(JSON.stringify({ version: 1, k_minimo: nuevoK }, null, 2));
    await page.getByTestId('input-descripcion-configuracion').fill('e2e: revisión del diff');
    await page.getByTestId('btn-revisar-configuracion').click();
    const diff = page.getByTestId('diff-configuracion');
    await expect(diff).toBeVisible();
    await expect(diff).toContainText('/k_minimo');
    await expect(page.getByTestId('btn-publicar-configuracion')).toBeEnabled();
    await page.getByTestId('btn-publicar-configuracion').click();
    await confirmar(page);
    await expect(page.getByTestId('admin-aviso')).toContainText('publicada');
    expect(registro.rpc.map((r) => r.nombre)).toEqual(['publicar_configuracion']);
    expect(registro.rpc[0]?.cuerpo).toMatchObject({ p_clave: 'mapa_calor', p_valor: { version: 1, k_minimo: nuevoK }, p_descripcion: 'e2e: revisión del diff' });
    expect(registro.directas).toEqual([]);
  });

  test('catálogos: el corpus se edita en borrador y se publica con una sola RPC atómica (lote 73)', async ({ page }) => {
    const registro = await vigilarEscrituras(page);
    await entrar(page, '/backoffice/admin/catalogos');
    const tabla = page.getByTestId('tabla-infracciones');
    await expect(tabla).toBeVisible({ timeout: 20_000 });
    const filas = tabla.locator('tbody tr');
    expect(await filas.count()).toBeGreaterThan(0);
    const campo = filas.first().locator('input').first();
    const original = await campo.inputValue();
    await campo.fill(`${original} e2e`);
    expect(registro.rpc).toEqual([]);

    await expect(page.getByTestId('btn-publicar-corpus')).toBeDisabled();
    expect(registro.rpc).toEqual([]);

    await page.getByTestId('btn-revisar-corpus').click();
    await expect(page.getByTestId('diff-corpus')).toBeVisible();
    await page.getByTestId('btn-publicar-corpus').click();
    await confirmar(page);
    await expect(page.getByTestId('admin-aviso')).toContainText('Publicación');
    expect(registro.rpc.map((r) => r.nombre)).toEqual(['publicar_corpus_cnt']);
    const cuerpo = registro.rpc[0]?.cuerpo as {
      p_cambios?: { objeto?: string; esperado?: Record<string, unknown>; nuevo?: Record<string, unknown> }[];
    };
    expect(Array.isArray(cuerpo.p_cambios)).toBe(true);
    expect(cuerpo.p_cambios?.length).toBeGreaterThan(0);
    // El contrato de la RPC exige exactamente estas claves en esperado/nuevo: un camelCase se rechaza con 22023.
    for (const cambio of cuerpo.p_cambios ?? []) {
      for (const bloque of [cambio.esperado, cambio.nuevo]) {
        expect(bloque).toBeDefined();
        expect(Object.keys(bloque ?? {}).sort()).toEqual(['descripcion', 'fuente_normativa', 'verificado', 'vigente']);
      }
    }
    expect(registro.directas).toEqual([]);
  });

  test('perfiles: el borrador nace del vigente por RPC y publicar es UNA sola llamada atómica (E5.1, A-03)', async ({ page }) => {
    const registro = await vigilarEscrituras(page);
    await entrar(page, '/backoffice/admin/perfiles');
    const tabla = page.getByTestId('tabla-perfiles-ejecucion');
    await expect(tabla).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('text=Retirar borrador')).toHaveCount(0);

    await page.getByTestId('input-clave-perfil').fill('perfil-2099-01');
    await expect(page.getByTestId('errores-borrador')).toBeVisible();
    await page.getByTestId('input-clave-perfil').fill('perfil-2099-01-v1');
    await expect(page.getByTestId('errores-borrador')).toHaveCount(0);
    await page.getByTestId('input-notas-perfil').fill('e2e: borrador sintético');
    await page.getByTestId('btn-crear-borrador').click();
    await confirmar(page);
    await expect(page.getByTestId('admin-aviso')).toContainText('perfil-2099-01-v1');
    expect(registro.rpc.map((r) => r.nombre)).toEqual(['crear_borrador_perfil']);
    expect(registro.rpc[0]?.cuerpo).toMatchObject({ p_clave: 'perfil-2099-01-v1', p_notas: 'e2e: borrador sintético' });
    expect(registro.rpc[0]?.cuerpo).not.toHaveProperty('p_regla_agregacion');

    const publicar = page.getByTestId('btn-publicar-perfil');
    if ((await publicar.count()) === 0) {
      test.info().annotations.push({ type: 'perfiles', description: 'sin borradores en el remoto: publicar no se prueba' });
      return;
    }
    await publicar.first().click();
    await expect(page.getByTestId('dialogo-confirmacion')).not.toContainText('NO atómicas');
    await page.getByTestId('dialogo-confirmar').click();
    await expect(page.getByTestId('admin-aviso')).toBeVisible();
    expect(registro.rpc.filter((r) => r.nombre === 'publicar_perfil')).toHaveLength(1);
    expect(registro.directas).toEqual([]);
  });

  test('claves de firma: una privada se rechaza sin enviarse; una pública de 32 bytes se registra por RPC (E6.1)', async ({ page }) => {
    const registro = await vigilarEscrituras(page);
    await entrar(page, '/backoffice/admin/claves');
    await expect(page.getByTestId('form-clave-firma')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('input-nombre-clave').fill(`e2e-firma-${Date.now()}`);
    await page.getByTestId('input-clave-publica').fill(PRIVADA_PEM);
    await expect(page.getByTestId('errores-clave')).toContainText('ADM-CLAVE-PRIVADA');
    await page.getByTestId('btn-registrar-clave').click();
    expect(registro.rpc).toEqual([]);

    await page.getByTestId('input-clave-publica').fill(PUBLICA_SINTETICA);
    await expect(page.getByTestId('errores-clave')).toHaveCount(0);
    await expect(page.getByTestId('huella-clave')).toBeVisible();
    await page.getByTestId('btn-registrar-clave').click();
    await confirmar(page);
    await expect(page.getByTestId('admin-aviso')).toContainText('registrada');
    expect(registro.rpc.map((r) => r.nombre)).toEqual(['registrar_clave_firma']);
    expect(registro.rpc[0]?.cuerpo).toMatchObject({ p_clave_publica: PUBLICA_SINTETICA });
    expect(JSON.stringify(registro.rpc)).not.toContain('PRIVATE KEY');
    expect(registro.directas).toEqual([]);
  });

  test('simulación: diagrama auténtico interactivo (un y dos toques), tema manual y sin reserva (E6.2)', async ({ page }) => {
    const registro = await vigilarEscrituras(page);
    await entrar(page, '/backoffice/admin/simulacion');
    await expect(page.getByTestId('aviso-pipeline-general')).toContainText('no el estado de un expediente ni un análisis en tiempo real');
    const diagrama = page.getByTestId('diagrama-pipeline');
    await expect(diagrama).toBeVisible();
    // `group` (no `img`): el SVG contiene nodos operables y debe exponerlos al lector de pantalla.
    await expect(diagrama).toHaveAttribute('role', 'group');
    await expect(page.getByTestId('leyenda-diagrama')).toBeVisible();
    // La lista textual paso a paso se eliminó por completo; la reserva operativa tampoco vive en esta ruta.
    await expect(page.getByTestId('descripcion-textual-pipeline')).toHaveCount(0);
    await expect(page.getByTestId('btn-reservar-simulacion')).toHaveCount(0);

    // Un toque: foco con la vecindad del objeto, resultado anunciable y regla visible.
    const resultado = page.getByTestId('resultado-ruta');
    await expect(resultado).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('regla-reinicio')).toBeVisible();
    await expect(page.getByTestId('nota-significado')).toContainText('no indica causalidad');
    await expect(page.getByTestId('nodo-worker')).toHaveAttribute('role', 'button');
    await page.getByTestId('nodo-api-ingesta').click();
    await expect(resultado).toContainText('Origen API e ingesta. Vecinos');
    await expect(page.getByTestId('nodo-cola-base')).toHaveClass(/es-vecino/);
    await expect(page.getByTestId('nodo-worker')).toHaveClass(/es-atenuado/);
    // El mismo objeto conserva el origen (no calcula ruta a sí mismo).
    await page.getByTestId('nodo-api-ingesta').click();
    await expect(resultado).toContainText('Origen API e ingesta conservado');
    await page.getByTestId('btn-limpiar-seleccion').click();

    // Dos toques por los selectores textuales (equivalentes al SVG): ruta dirigida mínima y trazo explícito.
    await page.getByTestId('selector-textual-origen').selectOption('ciudadano-pwa');
    await expect(page.getByTestId('selector-textual-destino')).toBeEnabled();
    await page.getByTestId('selector-textual-destino').selectOption('decision');
    await expect(resultado).toContainText('Ruta desde Ciudadano con la PWA hasta Decisión');
    await expect(page.getByTestId('btn-reproducir-trazo')).toBeEnabled();
    await page.getByTestId('btn-reproducir-trazo').click();
    await page.getByTestId('btn-limpiar-seleccion').click();
    await expect(resultado).toContainText('Sin selección');

    // Un par sin ruta dirigida: no se inventa la inversa.
    await page.getByTestId('nodo-decision').click();
    await page.getByTestId('nodo-ciudadano-pwa').click();
    await expect(resultado).toContainText('No hay ruta siguiendo las flechas');
    await page.getByTestId('btn-limpiar-seleccion').click();

    // El diagrama sigue el tema EFECTIVO (conmutador manual `data-theme`), no solo `prefers-color-scheme`.
    const colorNodo = () =>
      page.getByTestId('nodo-decision').locator('rect.c-backend').evaluate((el) => getComputedStyle(el).fill);
    const claro = await colorNodo();
    await page.getByTestId('tema-toggle').click();
    const oscuro = await colorNodo();
    expect(oscuro).not.toBe(claro);

    // Móvil 390 px: la selección textual sigue siendo usable dentro del scroll horizontal.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('selector-textual-origen').selectOption('escena');
    await expect(resultado).toContainText('Origen Datos protegidos y escena');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId('btn-limpiar-seleccion').click();

    // La explicación es estática: no consulta ni escribe la base.
    expect(registro.rpc).toEqual([]);
    expect(registro.directas).toEqual([]);
  });

  test('auditoría: la consulta nunca pide ip, user_agent, actor_id ni detalle y los filtros se aplican (E6.3)', async ({ page }) => {
    const selects: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (r.method() === 'GET' && url.pathname.endsWith('/rest/v1/auditoria_log')) selects.push(url.searchParams.get('select') ?? '');
    });
    const registro = await vigilarEscrituras(page);
    await entrar(page, '/backoffice/admin/auditoria');
    const cuerpo = page.getByTestId('seccion-admin-auditoria');
    await expect(cuerpo.locator('[data-testid="esqueleto"]')).toHaveCount(0, { timeout: 20_000 });
    expect(selects.length).toBeGreaterThan(0);
    for (const select of selects) {
      for (const prohibida of ['ip', 'user_agent', 'actor_id', 'detalle']) expect(select.split(',').map((c) => c.trim())).not.toContain(prohibida);
    }

    await page.getByTestId('input-desde').fill('2026-09-20');
    await page.getByTestId('input-hasta').fill('2026-09-01');
    await expect(page.getByTestId('error-rango-auditoria')).toBeVisible();
    await expect(page.getByTestId('btn-filtrar-auditoria')).toBeDisabled();
    await page.getByTestId('input-desde').fill('2026-08-25');
    await expect(page.getByTestId('error-rango-auditoria')).toHaveCount(0);
    await page.getByTestId('input-accion').fill('perfil.');
    await page.getByTestId('select-actor-tipo').selectOption('administrador');
    const antes = selects.length;
    await page.getByTestId('btn-filtrar-auditoria').click();
    await expect.poll(() => selects.length).toBeGreaterThan(antes);
    await expect(page.getByTestId('tabla-auditoria').or(cuerpo.getByTestId('estado-vacio'))).toBeVisible();
    // Las columnas prohibidas no aparecen como columnas de la tabla (el texto de ayuda sí las nombra para decir que se excluyen).
    const tabla = page.getByTestId('tabla-auditoria');
    if ((await tabla.count()) > 0) {
      const columnas = (await tabla.locator('thead th').allInnerTexts()).map((c) => c.trim().toLowerCase());
      expect(columnas.length).toBeGreaterThan(0);
      for (const prohibida of ['ip', 'user_agent', 'actor_id', 'detalle']) expect(columnas).not.toContain(prohibida);
    } else {
      test.info().annotations.push({ type: 'auditoria', description: 'sin filas en el remoto para los filtros aplicados: columnas no verificables en pantalla' });
    }
    // Consultar la auditoría no escribe nada: ni RPC ni tablas.
    expect(registro.rpc).toEqual([]);
    expect(registro.directas).toEqual([]);
  });
});
