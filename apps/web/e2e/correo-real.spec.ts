import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { expect as expectBase, test, type Page } from '@playwright/test';

import { entornoWeb } from './fixtures/configuracion-local';
import { sembrarDecisionPrivacidad } from './fixtures/portal-ciudadano';

/**
 * AC-16 (T-12): ensayo REAL del correo de Auth con buzones temporales de mail.tm (https://mail.tm, API pública sin
 * registro; atribución: los buzones de este ensayo son de mail.tm). Opt-in con `E2E_CORREO_REAL=1`, nunca en CI ni en
 * `e2e:produccion`: envía correos reales por Resend y crea cuentas sintéticas en el proyecto de Auth del build servido.
 *
 * Base configurable con `E2E_CORREO_BASE_URL` (por defecto `http://localhost:4200`, la web local apuntando a
 * qtpillo-development; tras el despliegue, `https://app.qtpillo.com`). En una sola corrida serial y en el proyecto
 * `movil`:
 * 1. Buzón A + alta con contraseña aleatoria en memoria → «Confirma tu correo en QTPillo» en menos de 2 min desde
 *    `no-reply@qtpillo.com`, en español, sin imágenes, scripts ni recursos externos, sin enlaces reescritos por un
 *    dominio de seguimiento, con el enlace `<origen probado>/confirmar-correo#token_hash=…&type=email` (una sola barra
 *    tras el origen) y un código de 6 dígitos fuera del asunto → se confirma con el código y la app comprueba que la
 *    contraseña de la cuenta es la del alta.
 * 2. Buzón B (mail.tm permite una alta de buzón por minuto) + alta → el enlace del correo, abierto en otro navegador,
 *    no verifica al cargar; la contraseña de la cuenta se escribe antes de pulsar y «Confirmar y guardar» verifica y la
 *    guarda en una sola acción (`same_password` si es la del alta).
 * 3. Entrar con la contraseña de A.
 * 4. Recuperación de A: «Crea una contraseña nueva en QTPillo» (< 2 min, enlace a `/restablecer-contrasena`, código) →
 *    contraseña nueva por el enlace → «Se creó o se cambió la contraseña de tu cuenta de QTPillo» (< 2 min).
 * 5. La contraseña anterior no entra y la nueva sí.
 * 6. Toma previa de la cuenta: buzón C registrado antes por la API de Auth con otra contraseña; el alta por la web
 *    recibe un código nuevo y, tras él, la comprobación de la app reemplaza la contraseña del primer registro por la
 *    de quien confirma (la sesión abierta por el código no exige la actual) y llega el aviso de contraseña cambiada;
 *    la contraseña del primer registro deja de entrar y la de quien confirmó sí.
 *
 * Las direcciones creadas (sin contraseñas, tokens ni códigos) quedan en `apps/web/.tmp/correo-real/<fecha>.json`
 * (ignorado por git) desde el primer paso, para anotarlas en HANDOVER, con la llegada de cada correo y el estado HTTP de
 * cada comprobación de contraseña. Las cuentas NO se borran con `service_role` (prohibido): se retiran a mano desde el
 * Dashboard. Ningún secreto se imprime: las comparaciones sobre contraseñas, códigos y cuerpos de correo son booleanas.
 */

const expect = expectBase.configure({ timeout: 20_000 });

// ── data-testid (READMEs de `credenciales/` y `cuenta/`; los mismos que usa credenciales.spec.ts) ──────────
const PANTALLA_CREAR_CUENTA = 'pantalla-crear-cuenta';
const PANTALLA_CONFIRMAR = 'pantalla-confirmar-correo';
const PANTALLA_RESTABLECER = 'pantalla-restablecer-contrasena';
const ID_CONTRASENA_INGRESAR = 'ingresar';
const ID_CONTRASENA_CREAR_CUENTA = 'crear-cuenta';
const ID_CONTRASENA_ENLACE = 'enlace';
const ID_CONTRASENA_COMPROBAR = 'comprobar';
const TID_INPUT_CORREO_CREAR_CUENTA = 'input-correo-crear-cuenta';
const TID_INPUT_CODIGO = 'input-codigo-cuenta';
const TID_BTN_VERIFICAR_CODIGO = 'btn-verificar-codigo';

// ── Configuración ─────────────────────────────────────────────────────────────────────────
const HABILITADO = process.env['E2E_CORREO_REAL'] === '1';
const BASE = (process.env['E2E_CORREO_BASE_URL'] ?? 'http://localhost:4200').trim().replace(/\/+$/, '');
const API_BUZON = (process.env['E2E_CORREO_BUZON_API'] ?? 'https://api.mail.tm').trim().replace(/\/+$/, '');
/** Origen al que apunta `{{ .SiteURL }}` (aviso de contraseña cambiada): el del despliegue público. */
const SITIO = (process.env['E2E_CORREO_SITE_URL'] ?? 'https://app.qtpillo.com').trim().replace(/\/+$/, '');
/** Proyecto de Auth del build servido (la toma previa se registra por su API, como lo haría un tercero). */
const WEB = entornoWeb();
const URL_SUPABASE = (WEB['PUBLIC_SUPABASE_URL'] ?? '').trim().replace(/\/+$/, '');
const ANON = WEB['PUBLIC_SUPABASE_ANON_KEY'] ?? '';
const REMITENTE = 'no-reply@qtpillo.com';
const ASUNTO = {
  confirmacion: 'Confirma tu correo en QTPillo',
  recuperacion: 'Crea una contraseña nueva en QTPillo',
  avisoContrasena: 'Se creó o se cambió la contraseña de tu cuenta de QTPillo',
} as const;
/** AC-16: cada correo llega en menos de 2 minutos. */
const LLEGADA_MAXIMA_MS = 120_000;
/** mail.tm limita a 30 lecturas por minuto y por IP (cabecera `ratelimit-policy`): un sondeo cada 5 s deja margen. */
const SONDEO_MS = 5_000;
/** mail.tm admite una alta de buzón por minuto y por IP. */
const ENTRE_ALTAS_DE_BUZON_MS = 61_000;
/** Auth envía como mucho un correo por minuto a la misma dirección (`max_frequency` = 60 s). */
const ENTRE_CORREOS_A_LA_MISMA_DIRECCION_MS = 62_000;
const TOKEN_HASH = /^[A-Za-z0-9_-]{16,256}$/;

function origenDe(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

const ORIGEN = origenDe(BASE);
const ORIGEN_SITIO = origenDe(SITIO);

test.use({ serviceWorkers: 'block' });
test.describe.configure({ mode: 'serial', timeout: 15 * 60_000 });
test.skip(!HABILITADO, 'Opt-in: E2E_CORREO_REAL=1 (envía correos reales por Resend a buzones de mail.tm)');
test.skip(Boolean(process.env['CI']), 'Nunca en CI: envía correos reales y crea cuentas en el proyecto de Auth');
test.skip(ORIGEN === null, 'E2E_CORREO_BASE_URL no es una URL válida');

// ── Registro de la corrida (sin secretos) ────────────────────────────────────────────────
interface CuentaCreada {
  readonly direccion: string;
  readonly buzon_creado_en: string;
  readonly usos: string[];
}

const registro = {
  base: BASE,
  buzon_api: API_BUZON,
  remitente_esperado: REMITENTE,
  iniciado_en: new Date().toISOString(),
  cuentas: [] as CuentaCreada[],
  llegadas_s: {} as Record<string, number>,
  /** Estado HTTP de cada `PUT /auth/v1/user` con que la app comprueba la contraseña tras confirmar un alta. */
  comprobaciones_http: {} as Record<string, number[]>,
  pasos: [] as { paso: string; resultado: 'ok'; en: string }[],
};
const ARCHIVO_SALIDA = resolve(process.cwd(), '.tmp', 'correo-real', `${registro.iniciado_en.replace(/[:.]/g, '-')}.json`);

function guardarRegistro(): void {
  mkdirSync(resolve(ARCHIVO_SALIDA, '..'), { recursive: true });
  writeFileSync(ARCHIVO_SALIDA, `${JSON.stringify(registro, null, 2)}\n`, 'utf8');
}

function anotarPaso(paso: string): void {
  registro.pasos.push({ paso, resultado: 'ok', en: new Date().toISOString() });
  guardarRegistro();
}

/** Anota el estado HTTP de cada `PUT /auth/v1/user` de la página bajo `clave` (nunca el cuerpo). */
function anotarComprobaciones(page: Page, clave: string): void {
  registro.comprobaciones_http[clave] = [];
  page.on('response', (respuesta) => {
    if (respuesta.request().method() !== 'PUT' || !/\/auth\/v1\/user(\?|$)/.test(respuesta.url())) return;
    registro.comprobaciones_http[clave]?.push(respuesta.status());
    guardarRegistro();
  });
}

// ── Buzón temporal (mail.tm) ──────────────────────────────────────────────────────────────
const dormir = (ms: number) => new Promise<void>((listo) => setTimeout(listo, ms));

/** Solo letras: mail.tm rechaza (422) algunos nombres con dígitos; las letras las acepta. */
function letras(n: number): string {
  return Array.from({ length: n }, () => 'abcdefghijklmnopqrstuvwxyz'[randomInt(26)]).join('');
}

/** Contraseña aleatoria que cumple la política (8–72 bytes, no común, sin el correo): vive solo en memoria. */
function contrasenaAleatoria(): string {
  return `Qtp-${randomBytes(12).toString('base64url')}-${randomInt(10, 99)}`;
}

interface RespuestaBuzon {
  readonly estado: number;
  readonly json: unknown;
}

/**
 * Petición a la API del buzón; ante 429 espera lo que diga `Retry-After` (o 10 s) y reintenta, y ante un fallo de red
 * (conexión que no abre o respuesta que no llega) reintenta a los 5 s.
 */
async function pedirBuzon(ruta: string, opciones: { metodo?: string; token?: string; cuerpo?: unknown } = {}): Promise<RespuestaBuzon> {
  for (let intento = 0; intento < 8; intento++) {
    let respuesta: Response;
    try {
      respuesta = await fetch(`${API_BUZON}${ruta}`, {
        method: opciones.metodo ?? 'GET',
        headers: {
          accept: 'application/json',
          ...(opciones.cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
          ...(opciones.token ? { authorization: `Bearer ${opciones.token}` } : {}),
        },
        body: opciones.cuerpo === undefined ? undefined : JSON.stringify(opciones.cuerpo),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      if (intento === 7) throw error;
      await dormir(5_000);
      continue;
    }
    if (respuesta.status === 429) {
      await dormir((Number(respuesta.headers.get('retry-after')) || 10) * 1_000);
      continue;
    }
    const texto = await respuesta.text();
    let json: unknown = null;
    try {
      json = texto ? JSON.parse(texto) : null;
    } catch {
      json = null;
    }
    return { estado: respuesta.status, json };
  }
  throw new Error(`El buzón temporal sigue limitando las peticiones a ${ruta}`);
}

interface ResumenMensaje {
  readonly id: string;
  readonly subject: string;
  readonly createdAt: string;
}

interface DetalleMensaje {
  readonly from?: { readonly address?: string };
  readonly subject?: string;
  readonly text?: string;
  readonly html?: readonly string[] | string;
}

/** Correo recibido, ya leído del buzón. Nunca se imprime: lleva el código y el `token_hash`. */
interface CorreoRecibido {
  readonly remitente: string;
  readonly asunto: string;
  readonly texto: string;
  readonly html: string;
  readonly fuente: string;
  readonly llegadaMs: number;
}

const sinTildes = (texto: string) => texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Instante del último buzón creado: mail.tm admite uno por minuto. */
let ultimoBuzonEn = 0;

class BuzonTemporal {
  private readonly vistos = new Set<string>();

  private constructor(
    readonly direccion: string,
    private readonly token: string,
    readonly creadoEn: number,
  ) {}

  /**
   * Crea un buzón en el primer dominio público activo, un minuto después del anterior; reintenta con otro nombre si
   * mail.tm no lo acepta.
   */
  static async crear(): Promise<BuzonTemporal> {
    const espera = ENTRE_ALTAS_DE_BUZON_MS - (Date.now() - ultimoBuzonEn);
    if (ultimoBuzonEn > 0 && espera > 0) await dormir(espera);
    const dominios = await pedirBuzon('/domains');
    const dominio = (Array.isArray(dominios.json) ? (dominios.json as { domain?: string; isActive?: boolean; isPrivate?: boolean }[]) : []).find(
      (d) => d.isActive && !d.isPrivate,
    )?.domain;
    if (!dominio) throw new Error('El buzón temporal no ofrece dominios públicos activos');
    for (let intento = 0; intento < 4; intento++) {
      const direccion = `${letras(12)}@${dominio}`;
      const clave = randomBytes(18).toString('base64url');
      const alta = await pedirBuzon('/accounts', { metodo: 'POST', cuerpo: { address: direccion, password: clave } });
      if (alta.estado === 422) continue;
      if (alta.estado !== 201) throw new Error(`Alta del buzón temporal: HTTP ${alta.estado}`);
      ultimoBuzonEn = Date.now();
      const sesion = await pedirBuzon('/token', { metodo: 'POST', cuerpo: { address: direccion, password: clave } });
      const token = (sesion.json as { token?: string } | null)?.token;
      if (!token) throw new Error(`Token del buzón temporal: HTTP ${sesion.estado}`);
      return new BuzonTemporal(direccion, token, ultimoBuzonEn);
    }
    throw new Error('El buzón temporal rechazó cuatro nombres seguidos');
  }

  /**
   * Espera el primer correo nuevo con ese asunto (comparado sin tildes para distinguir un asunto mal codificado de uno
   * que no llegó) y lo lee completo. `desde` es el instante de la acción que lo pidió; se sigue sondeando 30 s más allá
   * del límite para medir la llegada aunque se pase.
   */
  async esperar(asunto: string, desde: number): Promise<CorreoRecibido> {
    const buscado = sinTildes(asunto);
    while (Date.now() - desde < LLEGADA_MAXIMA_MS + 30_000) {
      const lista = await pedirBuzon('/messages?page=1', { token: this.token });
      const mensajes = Array.isArray(lista.json) ? (lista.json as ResumenMensaje[]) : [];
      const nuevo = mensajes.find((m) => !this.vistos.has(m.id) && sinTildes(m.subject ?? '') === buscado);
      if (nuevo) {
        const llegadaMs = Date.now() - desde;
        this.vistos.add(nuevo.id);
        const detalle = (await pedirBuzon(`/messages/${nuevo.id}`, { token: this.token })).json as DetalleMensaje | null;
        const fuente = (await pedirBuzon(`/sources/${nuevo.id}`, { token: this.token })).json as { data?: string } | null;
        const html = detalle?.html;
        return {
          remitente: (detalle?.from?.address ?? '').toLowerCase(),
          asunto: detalle?.subject ?? nuevo.subject,
          texto: detalle?.text ?? '',
          html: Array.isArray(html) ? html.join('\n') : typeof html === 'string' ? html : '',
          fuente: fuente?.data ?? '',
          llegadaMs,
        };
      }
      await dormir(SONDEO_MS);
    }
    throw new Error(`No llegó «${asunto}» a ${this.direccion} en ${Math.round((LLEGADA_MAXIMA_MS + 30_000) / 1_000)} s`);
  }
}

// ── Revisión de un correo (AC-01) ─────────────────────────────────────────────────────────
/** Valor de una cabecera del mensaje crudo, con las líneas continuadas desplegadas. */
function cabecera(fuente: string, nombre: string): string {
  const bloque = (fuente.split(/\r?\n\r?\n/, 1)[0] ?? '').replace(/\r?\n[ \t]+/g, ' ');
  const linea = bloque.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(`${nombre.toLowerCase()}:`));
  return linea ? linea.slice(nombre.length + 1).trim() : '';
}

/** `href` de los enlaces del HTML, con las entidades de `&` decodificadas. */
function enlacesDe(html: string): string[] {
  return [...html.matchAll(/\bhref\s*=\s*"([^"]*)"/gi)].map((m) => (m[1] ?? '').replace(/&amp;/g, '&').trim());
}

interface Esperado {
  readonly asunto: string;
  /** Página a la que lleva el enlace con el token (`/confirmar-correo`), o `null` en un aviso. */
  readonly pagina: string | null;
  readonly tipo: string | null;
  readonly conCodigo: boolean;
  /** Orígenes admitidos en los enlaces del correo. */
  readonly origenes: readonly string[];
  /** Nombre del correo en el registro de llegadas. */
  readonly clave: string;
}

/** Comprueba remitente, asunto, idioma, ausencia de imágenes y seguimiento y los enlaces; devuelve el enlace y el código. */
function revisarCorreo(correo: CorreoRecibido, esperado: Esperado): { enlace: string | null; codigo: string | null } {
  registro.llegadas_s[esperado.clave] = Math.round(correo.llegadaMs / 1_000);
  guardarRegistro();
  expect(correo.llegadaMs, `«${esperado.asunto}» llega en menos de 2 min`).toBeLessThan(LLEGADA_MAXIMA_MS);
  expect(correo.remitente, 'remitente').toBe(REMITENTE);
  expect(cabecera(correo.fuente, 'From').toLowerCase().includes(REMITENTE), 'cabecera From del mensaje crudo').toBe(true);
  expect(correo.asunto, 'asunto en español, con sus tildes').toBe(esperado.asunto);
  expect(/\d{6}/.test(correo.asunto), 'el código nunca va en el asunto').toBe(false);
  expect(/<html[^>]*\blang="es"/i.test(correo.html), 'HTML con lang="es"').toBe(true);
  expect(/<img\b/i.test(correo.html), 'sin imágenes (tampoco un píxel de seguimiento)').toBe(false);
  expect(/<script\b/i.test(correo.html), 'sin scripts').toBe(false);
  expect(/\bsrc\s*=|<link\b|<iframe\b|<object\b|<embed\b|url\(/i.test(correo.html), 'sin recursos externos').toBe(false);
  expect(correo.html.includes('{{'), 'sin marcadores de plantilla sin resolver').toBe(false);

  const enlaces = enlacesDe(correo.html);
  expect(enlaces.length, 'el correo trae enlaces').toBeGreaterThan(0);
  for (const href of enlaces) {
    const origen = origenDe(href);
    expect(origen !== null && esperado.origenes.includes(origen), `enlace a un origen propio, sin reescritura de seguimiento (${origen ?? 'no es URL'})`).toBe(true);
    expect(href.slice((origen ?? '').length).startsWith('//'), 'una sola barra tras el origen').toBe(false);
  }

  let enlace: string | null = null;
  if (esperado.pagina && esperado.tipo) {
    const prefijo = `${esperado.origenes[0]}${esperado.pagina}#token_hash=`;
    enlace = enlaces.find((href) => href.startsWith(prefijo)) ?? null;
    expect(enlace !== null, `enlace a ${esperado.pagina} del origen probado con el token en el fragmento`).toBe(true);
    const parametros = new URLSearchParams(new URL(enlace ?? `${ORIGEN}/`).hash.slice(1));
    expect(parametros.get('type'), 'tipo del enlace').toBe(esperado.tipo);
    expect(TOKEN_HASH.test(parametros.get('token_hash') ?? ''), 'token_hash con forma válida').toBe(true);
  }

  const codigo = /\b(\d{6})\b/.exec(correo.texto || correo.html.replace(/<[^>]+>/g, ' '))?.[1] ?? null;
  expect(codigo !== null, esperado.conCodigo ? 'código de 6 dígitos' : 'un aviso no lleva código').toBe(esperado.conCodigo);
  return { enlace, codigo };
}

// ── Pasos en la web ───────────────────────────────────────────────────────────────────────
async function crearCuenta(page: Page, correo: string, clave: string): Promise<void> {
  await page.goto(`${BASE}/crear-cuenta`);
  await expect(page.getByTestId(PANTALLA_CREAR_CUENTA)).toBeVisible();
  await page.getByTestId(TID_INPUT_CORREO_CREAR_CUENTA).fill(correo);
  await page.getByTestId(`input-contrasena-${ID_CONTRASENA_CREAR_CUENTA}`).fill(clave);
  await page.getByTestId('chk-autorizacion').check();
  await page.getByTestId('btn-crear-cuenta').click();
  const codigo = page.getByTestId(TID_INPUT_CODIGO);
  await expect(codigo.or(page.getByTestId(PANTALLA_CREAR_CUENTA).getByText(/ACC-[A-Z-]+/)).first()).toBeVisible();
  if (await page.getByTestId(PANTALLA_CREAR_CUENTA).getByText('ACC-DATOS').count()) {
    throw new Error(`Auth rechazó la dirección del buzón temporal (${correo.split('@')[1]}): hace falta otro proveedor de buzones`);
  }
  await expect(codigo).toBeVisible();
}

async function entrar(page: Page, correo: string, clave: string): Promise<void> {
  await page.goto(`${BASE}/ingresar`);
  await page.getByTestId('input-correo-ingresar').fill(correo);
  await page.getByTestId(`input-contrasena-${ID_CONTRASENA_INGRESAR}`).fill(clave);
  await page.getByTestId('btn-ingresar').click();
}

const URL_MIS_REPORTES = new RegExp(`^${(ORIGEN ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/mis-reportes$`);

/**
 * Abre el enlace de un correo: no debe verificar al cargar ni dejar el token en la URL. Devuelve la lista (viva) de los
 * `POST /auth/v1/verify` de la página.
 */
async function abrirEnlace(page: Page, enlace: string): Promise<string[]> {
  const verificaciones: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/auth\/v1\/verify(\?|$)/.test(r.url())) verificaciones.push(r.method());
  });
  await page.goto(enlace);
  await expect(page.getByTestId('btn-continuar-enlace')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(verificaciones, 'abrir el enlace no verifica (un escáner de enlaces no lo consume)').toEqual([]);
  expect(await page.evaluate(() => location.hash), 'el fragmento se borró').toBe('');
  return verificaciones;
}

/** Abre el enlace y pulsa su botón: un solo verify. */
async function abrirEnlaceYContinuar(page: Page, enlace: string): Promise<void> {
  const verificaciones = await abrirEnlace(page, enlace);
  await page.getByTestId('btn-continuar-enlace').click();
  await expect.poll(() => verificaciones.length, { message: 'un solo verify al pulsar' }).toBe(1);
}

/**
 * Registra el correo por la API de Auth con otra contraseña, como lo haría un tercero antes que la persona dueña del
 * buzón (sin CAPTCHA ni `redirect_to`). Devuelve el instante del pedido.
 */
async function registrarPorLaApi(correo: string, clave: string): Promise<number> {
  const pedido = Date.now();
  const respuesta = await fetch(`${URL_SUPABASE}/auth/v1/signup`, {
    method: 'POST',
    headers: { apikey: ANON, 'content-type': 'application/json' },
    body: JSON.stringify({ email: correo, password: clave }),
    signal: AbortSignal.timeout(20_000),
  });
  expect(respuesta.status, 'el registro previo por la API de Auth').toBe(200);
  return pedido;
}

// ── Estado compartido de la corrida serial ───────────────────────────────────────────────
let buzonA: BuzonTemporal | null = null;
let claveA = '';
let claveNuevaA = '';

test.describe('AC-16 correo real de Auth con buzones temporales (T-12)', () => {
  test.skip(({ isMobile }) => !isMobile, 'Una sola corrida, en el proyecto móvil');

  test('1. alta de A: correo de confirmación completo en < 2 min y confirmación con el código', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    buzonA = await BuzonTemporal.crear();
    registro.cuentas.push({ direccion: buzonA.direccion, buzon_creado_en: new Date(buzonA.creadoEn).toISOString(), usos: ['alta + código'] });
    guardarRegistro();
    claveA = contrasenaAleatoria();
    anotarComprobaciones(page, 'alta_a');

    const pedido = Date.now();
    await crearCuenta(page, buzonA.direccion, claveA);
    const correo = await buzonA.esperar(ASUNTO.confirmacion, pedido);
    const { codigo } = revisarCorreo(correo, {
      asunto: ASUNTO.confirmacion,
      pagina: '/confirmar-correo',
      tipo: 'email',
      conCodigo: true,
      origenes: [ORIGEN ?? ''],
      clave: 'confirmacion_a',
    });
    await page.getByTestId(TID_INPUT_CODIGO).fill(codigo ?? '');
    await page.getByTestId(TID_BTN_VERIFICAR_CODIGO).click();
    await expect(page.getByTestId(PANTALLA_CREAR_CUENTA)).toHaveAttribute('data-paso', 'listo', { timeout: 30_000 });
    await expect(page.getByTestId('aviso-cuenta-lista')).toBeVisible();
    expect(registro.comprobaciones_http['alta_a'], 'la app aseguró la contraseña del alta: ya era la de la cuenta (same_password)').toEqual([422]);
    anotarPaso('alta A confirmada con el código; la contraseña de la cuenta es la del alta');
  });

  test('2. alta de B: el enlace del correo, abierto en otro navegador, no verifica al abrir; con la contraseña escrita, «Confirmar y guardar» verifica y la guarda', async ({ page, browser }) => {
    await sembrarDecisionPrivacidad(page);
    const buzonB = await BuzonTemporal.crear();
    registro.cuentas.push({ direccion: buzonB.direccion, buzon_creado_en: new Date(buzonB.creadoEn).toISOString(), usos: ['alta + enlace («Confirmar y guardar»)'] });
    guardarRegistro();
    const claveB = contrasenaAleatoria();

    const pedido = Date.now();
    await crearCuenta(page, buzonB.direccion, claveB);
    const correo = await buzonB.esperar(ASUNTO.confirmacion, pedido);
    const { enlace } = revisarCorreo(correo, {
      asunto: ASUNTO.confirmacion,
      pagina: '/confirmar-correo',
      tipo: 'email',
      conCodigo: true,
      origenes: [ORIGEN ?? ''],
      clave: 'confirmacion_b',
    });

    const otro = await browser.newContext({ serviceWorkers: 'block', locale: 'es-CO', timezoneId: 'America/Bogota' });
    try {
      const pagina = await otro.newPage();
      await sembrarDecisionPrivacidad(pagina);
      anotarComprobaciones(pagina, 'alta_b_enlace');
      const verificaciones = await abrirEnlace(pagina, enlace ?? '');
      const confirmar = pagina.getByTestId('btn-continuar-enlace');
      await expect(confirmar).toContainText('Confirmar y guardar');
      await pagina.getByTestId(`input-contrasena-${ID_CONTRASENA_COMPROBAR}`).fill(claveB);
      await confirmar.click();
      const pantalla = pagina.getByTestId(PANTALLA_CONFIRMAR);
      await expect(pantalla).toHaveAttribute('data-paso', 'listo', { timeout: 30_000 });
      expect(verificaciones, 'un solo verify al pulsar').toHaveLength(1);
      await expect(pagina.getByTestId('aviso-correo-confirmado')).toBeVisible();
      await expect(pagina.getByTestId('correo-cuenta-abierta')).toBeVisible();
      expect(registro.comprobaciones_http['alta_b_enlace'], 'la contraseña del alta quedó asegurada sin cambios (same_password)').toEqual([422]);
    } finally {
      await otro.close();
    }
    anotarPaso('alta B confirmada con el enlace y la contraseña del alta');
  });

  test('3. A entra con su contraseña', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    expect(buzonA).not.toBeNull();
    await entrar(page, buzonA?.direccion ?? '', claveA);
    await expect(page).toHaveURL(URL_MIS_REPORTES, { timeout: 30_000 });
    anotarPaso('A entra con la contraseña del alta');
  });

  test('4. recuperación de A por el enlace: correo < 2 min, contraseña nueva y aviso de contraseña cambiada < 2 min', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    expect(buzonA).not.toBeNull();
    const buzon = buzonA as BuzonTemporal;
    registro.cuentas.find((c) => c.direccion === buzon.direccion)?.usos.push('recuperación por enlace');
    await page.goto(`${BASE}/recuperar-contrasena`);
    await page.getByTestId('input-correo-recuperar').fill(buzon.direccion);
    const pedido = Date.now();
    await page.getByTestId('btn-enviar-recuperacion').click();
    await expect(page.getByTestId('aviso-recuperacion-neutro')).toBeVisible();
    const correo = await buzon.esperar(ASUNTO.recuperacion, pedido);
    const { enlace } = revisarCorreo(correo, {
      asunto: ASUNTO.recuperacion,
      pagina: '/restablecer-contrasena',
      tipo: 'recovery',
      conCodigo: true,
      origenes: [ORIGEN ?? ''],
      clave: 'recuperacion_a',
    });

    await abrirEnlaceYContinuar(page, enlace ?? '');
    const correoDeLaCuenta = page.getByTestId(PANTALLA_RESTABLECER).locator('input[autocomplete="username"]');
    expect((await correoDeLaCuenta.inputValue()) === buzon.direccion, 'el paso 2 muestra el correo de la cuenta').toBe(true);
    await expect(correoDeLaCuenta).not.toBeEditable();
    claveNuevaA = contrasenaAleatoria();
    await page.getByTestId(`input-contrasena-${ID_CONTRASENA_ENLACE}`).fill(claveNuevaA);
    const cambio = Date.now();
    await page.getByTestId('btn-guardar-contrasena').click();
    await expect(page.getByTestId('aviso-contrasena-cambiada')).toBeVisible();

    const aviso = await buzon.esperar(ASUNTO.avisoContrasena, cambio);
    revisarCorreo(aviso, {
      asunto: ASUNTO.avisoContrasena,
      pagina: null,
      tipo: null,
      conCodigo: false,
      origenes: [...new Set([ORIGEN ?? '', ORIGEN_SITIO ?? ''])].filter(Boolean),
      clave: 'aviso_contrasena_a',
    });
    for (const href of enlacesDe(aviso.html)) expect(new URL(href).pathname, 'el aviso lleva a recuperar la cuenta').toBe('/recuperar-contrasena');
    anotarPaso('recuperación de A y aviso de contraseña cambiada');
  });

  test('5. la contraseña anterior de A no entra y la nueva sí', async ({ page }) => {
    await sembrarDecisionPrivacidad(page);
    expect(buzonA).not.toBeNull();
    await entrar(page, buzonA?.direccion ?? '', claveA);
    await expect(page.getByTestId('error-ingresar')).toContainText('ACC-CREDENCIALES');
    await entrar(page, buzonA?.direccion ?? '', claveNuevaA);
    await expect(page).toHaveURL(URL_MIS_REPORTES, { timeout: 30_000 });
    anotarPaso('A entra con la contraseña nueva');
  });

  test('6. toma previa de la cuenta: tras el código, la contraseña de quien confirma reemplaza la del primer registro', async ({ page, browser }) => {
    test.skip(!URL_SUPABASE || !ANON, 'Faltan PUBLIC_SUPABASE_URL y PUBLIC_SUPABASE_ANON_KEY del build servido');
    await sembrarDecisionPrivacidad(page);
    const buzonC = await BuzonTemporal.crear();
    registro.cuentas.push({
      direccion: buzonC.direccion,
      buzon_creado_en: new Date(buzonC.creadoEn).toISOString(),
      usos: ['registro previo por la API con otra contraseña', 'alta por la web + código'],
    });
    guardarRegistro();
    const claveAjena = contrasenaAleatoria();
    const clavePropia = contrasenaAleatoria();

    // Un tercero registra el correo antes que su dueño: Auth le envía la confirmación al buzón.
    const previo = await registrarPorLaApi(buzonC.direccion, claveAjena);
    const primero = await buzonC.esperar(ASUNTO.confirmacion, previo);
    registro.llegadas_s['confirmacion_c_registro_previo'] = Math.round(primero.llegadaMs / 1_000);
    guardarRegistro();

    // La persona crea su cuenta por la web con su contraseña, pasado el minuto entre correos a la misma dirección.
    const espera = ENTRE_CORREOS_A_LA_MISMA_DIRECCION_MS - (Date.now() - previo);
    if (espera > 0) await dormir(espera);
    anotarComprobaciones(page, 'alta_c_toma_previa');
    const pedido = Date.now();
    await crearCuenta(page, buzonC.direccion, clavePropia);
    const correo = await buzonC.esperar(ASUNTO.confirmacion, pedido);
    const { codigo } = revisarCorreo(correo, {
      asunto: ASUNTO.confirmacion,
      pagina: '/confirmar-correo',
      tipo: 'email',
      conCodigo: true,
      origenes: [ORIGEN ?? ''],
      clave: 'confirmacion_c',
    });
    const confirmado = Date.now();
    await page.getByTestId(TID_INPUT_CODIGO).fill(codigo ?? '');
    await page.getByTestId(TID_BTN_VERIFICAR_CODIGO).click();

    // La sesión abierta por el código no exige la contraseña actual: la de quien confirma reemplaza la del primer
    // registro (200) y Auth avisa del cambio al buzón.
    await expect(page.getByTestId(PANTALLA_CREAR_CUENTA)).toHaveAttribute('data-paso', 'listo', { timeout: 30_000 });
    await expect(page.getByTestId('aviso-cuenta-lista')).toBeVisible();
    expect(registro.comprobaciones_http['alta_c_toma_previa'], 'la comprobación reemplazó la contraseña').toEqual([200]);
    const aviso = await buzonC.esperar(ASUNTO.avisoContrasena, confirmado);
    revisarCorreo(aviso, {
      asunto: ASUNTO.avisoContrasena,
      pagina: null,
      tipo: null,
      conCodigo: false,
      origenes: [...new Set([ORIGEN ?? '', ORIGEN_SITIO ?? ''])].filter(Boolean),
      clave: 'aviso_contrasena_c',
    });
    anotarPaso('toma previa: tras el código la contraseña de quien confirma reemplazó la del primer registro y llegó el aviso');

    // Desde otro navegador: la contraseña del primer registro ya no entra; la de quien confirmó sí.
    const otro = await browser.newContext({ serviceWorkers: 'block', locale: 'es-CO', timezoneId: 'America/Bogota' });
    try {
      const pagina = await otro.newPage();
      await sembrarDecisionPrivacidad(pagina);
      await entrar(pagina, buzonC.direccion, claveAjena);
      await expect(pagina.getByTestId('error-ingresar'), 'la contraseña del primer registro ya no entra').toContainText('ACC-CREDENCIALES');
      await entrar(pagina, buzonC.direccion, clavePropia);
      await expect(pagina).toHaveURL(URL_MIS_REPORTES, { timeout: 30_000 });
    } finally {
      await otro.close();
    }
    anotarPaso('toma previa resuelta: la contraseña del primer registro no entra y la de quien confirmó sí');
  });
});
