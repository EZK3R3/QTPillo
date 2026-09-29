import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import AxeBuilder from '@axe-core/playwright';
import type { Page, Route } from '@playwright/test';

import { VERSION_POLITICA_PRIVACIDAD } from '../../src/app/compartido/privacidad/privacidad.logica';
import { emularEsquema } from './esquema';

/**
 * Fixtures e2e del portal ciudadano (grupo B1): sesión sintética inyectada en `localStorage` con la forma que persiste
 * supabase-js (JWT sin firma válida que nunca llega a la base), Auth y PostgREST interceptados (`perfiles?select=rol`,
 * `v_mis_reportes` en sus tres lecturas: `select=*`, `select=estado` y `HEAD` con `count=exact`) y un historial
 * sintético que cubre los 5 grupos de estado. Ninguna prueba que use estos fixtures inicia sesión en el remoto.
 */

export function leerEnv(ruta: string): Record<string, string> {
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
export const URL_SUPABASE = web['PUBLIC_SUPABASE_URL'] || process.env['PUBLIC_SUPABASE_URL'] || '';
/**
 * Clave pública del proyecto (anon o `sb_publishable_…`), la misma que recibe la app. Solo se compara (`===`) dentro de
 * las pruebas: nunca se imprime ni se pasa a un `expect` que la mostraría al fallar.
 */
export const CLAVE_PUBLICA = web['PUBLIC_SUPABASE_ANON_KEY'] || process.env['PUBLIC_SUPABASE_ANON_KEY'] || '';
export const CONFIGURADO = URL_SUPABASE.length > 0;
export const CLAVE_SESION = CONFIGURADO ? `sb-${new URL(URL_SUPABASE).hostname.split('.')[0]}-auth-token` : 'sb-sin-configurar-auth-token';

export const CODIGO_VALIDO = '246810';
export const CORREO = 'persona.sintetica@example.com';
/** Mensaje neutro único de la portada (`MENSAJE_ACCESO_PORTADA`): igual para cuenta nueva, existente y límite. */
export const MENSAJE_ACCESO_PORTADA =
  'Listo. Si el correo está bien escrito, te llegará un enlace y un código de 6 dígitos para entrar; si es tu primera vez, así queda creada tu cuenta. Puede tardar unos minutos.';
export const CLAVE_RECORDATORIO = 'qtpillo.picoplaca.recordatorio';

/** Perfiles de la portada: los cuatro estados de `qx-panel-acceso` más el ciudadano con cuenta (rol explícito). */
export type PerfilPortal = 'anonima' | 'con_correo' | 'validador' | 'administrador';
type Rol = 'ciudadano' | 'validador' | 'administrador';

export const UID: Record<PerfilPortal, string> = {
  anonima: '0e2e0000-0000-4000-8000-0000000000d1',
  con_correo: '0e2e0000-0000-4000-8000-0000000000d2',
  validador: '0e2e0000-0000-4000-8000-0000000000d3',
  administrador: '0e2e0000-0000-4000-8000-0000000000d4',
};
export const UID_CUENTA_NUEVA = '0e2e0000-0000-4000-8000-0000000000d5';

const ROL: Record<PerfilPortal, Rol> = { anonima: 'ciudadano', con_correo: 'ciudadano', validador: 'validador', administrador: 'administrador' };

function b64url(valor: string): string {
  return Buffer.from(valor, 'utf8').toString('base64url');
}

function usuario(uid: string, anonimo: boolean, correo: string | null) {
  const ahora = new Date().toISOString();
  return {
    id: uid,
    aud: 'authenticated',
    role: 'authenticated',
    email: correo ?? '',
    ...(correo ? { email_confirmed_at: ahora, confirmed_at: ahora } : {}),
    app_metadata: correo ? { provider: 'email', providers: ['email'] } : {},
    user_metadata: {},
    identities: [],
    is_anonymous: anonimo,
    created_at: ahora,
    updated_at: ahora,
  };
}

function sesionDe(uid: string, anonimo: boolean, correo: string | null) {
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  const cuerpo = {
    iss: `${URL_SUPABASE}/auth/v1`,
    sub: uid,
    aud: 'authenticated',
    role: 'authenticated',
    exp,
    iat: exp - 6 * 3600,
    is_anonymous: anonimo,
    ...(correo ? { email: correo } : {}),
  };
  return {
    access_token: `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify(cuerpo))}.${b64url('firma-sintetica')}`,
    token_type: 'bearer',
    expires_in: 6 * 3600,
    expires_at: exp,
    refresh_token: 'refresh-sintetico',
    user: usuario(uid, anonimo, correo),
  };
}

export function sesionPortal(perfil: PerfilPortal) {
  return perfil === 'anonima' ? sesionDe(UID.anonima, true, null) : sesionDe(UID[perfil], false, `${perfil}.sintetico@example.com`);
}

/** Inyecta la sesión antes de cargar la app (solo si no hay otra: un cambio de sesión durante la prueba se respeta). */
export async function inyectarSesion(page: Page, perfil: PerfilPortal): Promise<void> {
  await page.addInitScript(
    ([clave, valor]) => {
      if (!localStorage.getItem(clave)) localStorage.setItem(clave, valor);
    },
    [CLAVE_SESION, JSON.stringify(sesionPortal(perfil))] as const,
  );
}

// ── Historial sintético ───────────────────────────────────────────────────────────────────
type EstadoReporte =
  | 'recibido'
  | 'en_analisis'
  | 'en_revision'
  | 'devuelto'
  | 'aprobado'
  | 'rechazado'
  | 'duplicado'
  | 'descartado'
  | 'purgado'
  | 'error_analisis';

export interface FilaMisReportes {
  readonly reporte_id: string;
  readonly numero_expediente: string | null;
  readonly estado: EstadoReporte;
  readonly analisis_creado_en: string;
  readonly analisis_estado: string | null;
  readonly analisis_finalizado_en: string | null;
  readonly analisis_version: number | null;
  readonly decision_accion: string | null;
  readonly decision_codigo_confirmado: string | null;
  readonly decision_creado_en: string | null;
}

export const REPORTE = {
  enRevision: '0e2e0000-0000-4000-8000-00000000e001',
  devuelto: '0e2e0000-0000-4000-8000-00000000e002',
  enRevisionAntiguo: '0e2e0000-0000-4000-8000-00000000e003',
  aprobado: '0e2e0000-0000-4000-8000-00000000e004',
  /** Recién recibido: ya tiene número (se asigna al crear el reporte, lote 96). */
  recibido: '0e2e0000-0000-4000-8000-00000000e005',
  purgado: '0e2e0000-0000-4000-8000-00000000e006',
  conIncidencia: '0e2e0000-0000-4000-8000-00000000e007',
  /** Existe como uuid pero no está en `v_mis_reportes` (ajeno o inexistente para la RLS). */
  ajeno: '0e2e0000-0000-4000-8000-00000000e0ff',
} as const;

export const EXPEDIENTE_APROBADO = 'QTP-2026-000104';
export const EXPEDIENTE_RECIBIDO = 'QTP-2026-000106';

function haceDias(dias: number): string {
  return new Date(Date.now() - dias * 86_400_000).toISOString();
}

function fila(reporte_id: string, estado: EstadoReporte, dias: number, numero: string | null, extra: Partial<FilaMisReportes> = {}): FilaMisReportes {
  const creado = haceDias(dias);
  return {
    reporte_id,
    numero_expediente: numero,
    estado,
    analisis_creado_en: creado,
    analisis_estado: estado === 'recibido' ? 'pendiente' : 'completado',
    analisis_finalizado_en: estado === 'recibido' ? null : creado,
    analisis_version: 1,
    decision_accion: null,
    decision_codigo_confirmado: null,
    decision_creado_en: null,
    ...extra,
  };
}

/**
 * 7 reportes: Enviados 1 · En revisión 3 (dos en los últimos 30 días) · Decididos 1 · Archivados 1 · Con incidencia 1.
 * Ordenados por `analisis_creado_en` descendente, como los devuelve `ReportesService.listar()`.
 */
export function historialSintetico(): FilaMisReportes[] {
  return [
    fila(REPORTE.recibido, 'recibido', 1, EXPEDIENTE_RECIBIDO),
    fila(REPORTE.enRevision, 'en_revision', 3, 'QTP-2026-000101'),
    fila(REPORTE.conIncidencia, 'error_analisis', 5, 'QTP-2026-000105'),
    fila(REPORTE.devuelto, 'devuelto', 12, 'QTP-2026-000102'),
    fila(REPORTE.aprobado, 'aprobado', 20, EXPEDIENTE_APROBADO, { decision_accion: 'aprobar', decision_codigo_confirmado: 'C.02', decision_creado_en: haceDias(18) }),
    fila(REPORTE.enRevisionAntiguo, 'en_revision', 60, 'QTP-2026-000103'),
    fila(REPORTE.purgado, 'purgado', 400, 'QTP-2025-000009'),
  ];
}

// ── Intercepción ──────────────────────────────────────────────────────────────────────────
export interface RegistroPortal {
  /** Toda petición a `/auth/v1/*` como `MÉTODO /ruta`. */
  readonly auth: string[];
  readonly otp: { email?: string; create_user?: boolean; gotrue_meta_security?: { captcha_token?: string }; options?: unknown }[];
  readonly otpUrls: string[];
  readonly verify: { email?: string; token?: string; type?: string }[];
  /** Lecturas de `v_mis_reportes` como `MÉTODO select=…`. */
  readonly misReportes: string[];
  readonly perfiles: number;
  /** Peticiones a las tablas del catálogo de pico y placa. */
  readonly catalogoPicoPlaca: string[];
}

const TABLAS_PICO_PLACA = /\/rest\/v1\/(ciudades|reglas_pico_placa|dias_no_habiles)(\?|$)/;
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };

function json(route: Route, status: number, cuerpo: unknown, cabeceras: Record<string, string> = {}) {
  return route.fulfill({ status, contentType: 'application/json', headers: { ...CORS, ...cabeceras }, body: JSON.stringify(cuerpo) });
}

/**
 * Intercepta Auth (OTP, verify, user, token, logout y el alta anónima, que se registra como defecto), `perfiles`
 * (rol del perfil) y `v_mis_reportes`. `perfil` = `null` → sin sesión (perfiles vacío). El catálogo público
 * (pico y placa, infracciones) no se intercepta salvo con `restoVacio`: se registra y sigue al proyecto configurado.
 */
export async function interceptarPortal(
  page: Page,
  opciones: { perfil: PerfilPortal | null; filas?: readonly FilaMisReportes[]; otpEstado?: number; restoVacio?: boolean },
): Promise<RegistroPortal> {
  const filas = opciones.filas ?? [];
  const registro: RegistroPortal = { auth: [], otp: [], otpUrls: [], verify: [], misReportes: [], perfiles: 0, catalogoPicoPlaca: [] };
  let rolVigente: Rol | null = opciones.perfil ? ROL[opciones.perfil] : null;

  // `restoVacio`: cualquier otra lectura de PostgREST responde `[]` (el backoffice tras «Ir al backoffice») y toda
  // escritura se aborta; se registra primero para que las rutas específicas de abajo tengan prioridad.
  if (opciones.restoVacio) {
    await page.route('**/rest/v1/**', (route) => (route.request().method() === 'GET' || route.request().method() === 'HEAD' ? json(route, 200, []) : route.abort()));
  }

  page.on('request', (r) => {
    const url = new URL(r.url());
    if (/\/auth\/v1\//.test(url.pathname)) (registro.auth as string[]).push(`${r.method()} ${url.pathname}`);
    if (TABLAS_PICO_PLACA.test(url.pathname + url.search)) (registro.catalogoPicoPlaca as string[]).push(url.pathname);
  });

  await page.route('**/auth/v1/**', async (route) => {
    const peticion = route.request();
    const url = new URL(peticion.url());
    const ruta = url.pathname.replace(/^.*\/auth\/v1/, '');
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (ruta.startsWith('/otp')) {
      registro.otp.push(JSON.parse(peticion.postData() ?? '{}'));
      registro.otpUrls.push(peticion.url());
      const estado = opciones.otpEstado ?? 200;
      return estado === 200 ? json(route, 200, {}) : json(route, estado, { code: estado, error_code: 'over_email_send_rate_limit', msg: 'rate limit' });
    }
    if (ruta.startsWith('/verify')) {
      const cuerpo = JSON.parse(peticion.postData() ?? '{}') as { email?: string; token?: string; type?: string };
      registro.verify.push(cuerpo);
      if (cuerpo.token === CODIGO_VALIDO) {
        rolVigente = 'ciudadano';
        return json(route, 200, sesionDe(UID_CUENTA_NUEVA, false, cuerpo.email ?? CORREO));
      }
      return json(route, 403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' });
    }
    if (ruta.startsWith('/signup')) return json(route, 200, sesionDe(UID.anonima, true, null));
    if (ruta.startsWith('/user')) {
      const perfil = opciones.perfil;
      return json(route, 200, perfil ? sesionPortal(perfil).user : usuario(UID_CUENTA_NUEVA, false, CORREO));
    }
    if (ruta.startsWith('/token')) return json(route, 200, opciones.perfil ? sesionPortal(opciones.perfil) : sesionDe(UID_CUENTA_NUEVA, false, CORREO));
    if (ruta.startsWith('/logout')) return route.fulfill({ status: 204, headers: CORS });
    return json(route, 200, {});
  });

  await page.route('**/rest/v1/perfiles**', (route) => {
    (registro as { perfiles: number }).perfiles += 1;
    return json(route, 200, rolVigente ? [{ rol: rolVigente }] : []);
  });

  await page.route('**/rest/v1/v_mis_reportes**', (route) => {
    const peticion = route.request();
    const url = new URL(peticion.url());
    const select = url.searchParams.get('select') ?? '*';
    (registro.misReportes as string[]).push(`${peticion.method()} select=${select}`);
    const filtro = url.searchParams.get('reporte_id');
    const visibles = filtro?.startsWith('eq.') ? filas.filter((f) => f.reporte_id === filtro.slice(3)) : [...filas];
    const rango = { 'content-range': visibles.length ? `0-${visibles.length - 1}/${visibles.length}` : '*/0' };
    if (peticion.method() === 'HEAD') return route.fulfill({ status: 200, headers: { ...CORS, ...rango, 'content-type': 'application/json' }, body: '' });
    const cuerpo = select === 'estado' ? visibles.map((f) => ({ estado: f.estado })) : visibles;
    return json(route, 200, cuerpo, rango);
  });

  await page.route('**/rest/v1/rpc/limites_captura', (route) => json(route, 200, null));
  await page.route('**/rest/v1/custodia_eventos**', (route) => json(route, 200, []));
  await page.route('**/rest/v1/evidencias**', (route) => json(route, 200, []));
  // Realtime nunca recibe el JWT sintético: el socket se cierra y la pantalla cae al sondeo.
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => ws.close());
  return registro;
}

// ── Utilidades ────────────────────────────────────────────────────────────────────────────
const IMPACTOS_SERIOS = new Set(['serious', 'critical']);

export async function violacionesSerias(page: Page): Promise<string[]> {
  const resultado = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  return resultado.violations
    .filter((v) => IMPACTOS_SERIOS.has(v.impact ?? ''))
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

/** axe en claro y en oscuro (emulando `prefers-color-scheme`); devuelve las violaciones de ambos con su tema. */
export async function violacionesClaroYOscuro(page: Page): Promise<string[]> {
  await emularEsquema(page, 'light');
  const claro = (await violacionesSerias(page)).map((v) => `claro · ${v}`);
  await emularEsquema(page, 'dark');
  const oscuro = (await violacionesSerias(page)).map((v) => `oscuro · ${v}`);
  await emularEsquema(page, 'light');
  return [...claro, ...oscuro];
}

/**
 * Pone o quita `data-contraste="alto"` en `<html>`, el mismo atributo que aplica la preferencia «Contraste alto», y
 * espera a que terminen las transiciones que dispara el cambio de tokens (axe no debe medir colores a mitad de camino).
 */
async function fijarContrasteAlto(page: Page, alto: boolean): Promise<void> {
  await page.evaluate((activar) => {
    if (activar) document.documentElement.dataset['contraste'] = 'alto';
    else delete document.documentElement.dataset['contraste'];
  }, alto);
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => !(a instanceof CSSTransition) || a.playState !== 'running'),
  );
}

/**
 * axe (wcag2a, wcag2aa, wcag21aa; serias y críticas) en los tres modos que promete la declaración de accesibilidad:
 * claro, oscuro y contraste alto. El contraste alto se mide sobre los dos temas, como lo aplica `data-contraste="alto"`
 * (tokens.css redefine claro y oscuro). Devuelve las violaciones con su modo y deja la página como estaba: el atributo
 * de contraste que tuviera (por ejemplo, una preferencia guardada) y el esquema claro.
 */
export async function violacionesTresModos(page: Page): Promise<string[]> {
  const previo = await page.evaluate(() => document.documentElement.dataset['contraste'] === 'alto');
  const modos = [
    { nombre: 'claro', esquema: 'light', alto: false },
    { nombre: 'oscuro', esquema: 'dark', alto: false },
    { nombre: 'alto contraste claro', esquema: 'light', alto: true },
    { nombre: 'alto contraste oscuro', esquema: 'dark', alto: true },
  ] as const;
  const violaciones: string[] = [];
  for (const modo of modos) {
    await fijarContrasteAlto(page, modo.alto);
    await emularEsquema(page, modo.esquema);
    violaciones.push(...(await violacionesSerias(page)).map((v) => `${modo.nombre} · ${v}`));
  }
  await fijarContrasteAlto(page, previo);
  await emularEsquema(page, 'light');
  return violaciones;
}

// ── Semillas del dispositivo ──────────────────────────────────────────────────────────────
/** Clave de la decisión sobre la medición anónima (`privacidad.logica.ts`). */
export const CLAVE_PRIVACIDAD = 'qtpillo.privacidad';
/** Clave de las preferencias de accesibilidad (`accesibilidad.logica.ts`). */
export const CLAVE_ACCESIBILIDAD = 'qtpillo.accesibilidad';
/**
 * «Solo lo necesario» con la política vigente: el texto exacto que escribe `serializar` (esos cuatro campos, en ese
 * orden). `leerDecision` rechaza cualquier otra forma, y con ella la franja de privacidad no se pinta.
 */
export const DECISION_SOLO_NECESARIO = `{"esquema":1,"version_politica":"${VERSION_POLITICA_PRIVACIDAD}","decidido_en":"2026-09-27T00:00:00.000Z","medicion":false}`;
/**
 * Permiso expreso de medición anónima con la política vigente (misma forma exacta). Un permiso dado con otra versión
 * no vale (`decisionVigente`): la versión sale de la constante, nunca de un literal.
 */
export const DECISION_MEDICION = `{"esquema":1,"version_politica":"${VERSION_POLITICA_PRIVACIDAD}","decidido_en":"2026-09-27T00:00:00.000Z","medicion":true}`;

/**
 * Siembra la decisión de privacidad antes de cada carga (`addInitScript`): para los specs que NO prueban la franja.
 * Vuelve a escribirse en cada navegación y recarga; un spec que comprueba que se borra la siembra con `evaluate`.
 */
export async function sembrarDecisionPrivacidad(page: Page, valor: string = DECISION_SOLO_NECESARIO): Promise<void> {
  await page.addInitScript((texto) => localStorage.setItem('qtpillo.privacidad', texto), valor);
}

/** Preferencias de accesibilidad guardadas con la forma de `qtpillo.accesibilidad` (esquema 1). */
export interface SemillaAccesibilidad {
  readonly texto?: 'normal' | 'grande' | 'muy_grande' | 'maximo';
  readonly contraste?: 'normal' | 'alto';
  readonly espaciado?: 'normal' | 'amplio';
  readonly enlaces?: 'normal' | 'subrayados';
  readonly movimiento?: 'sistema' | 'reducido';
  readonly lectura_facil?: boolean;
  readonly voz?: { readonly velocidad: 0.75 | 1 | 1.25; readonly motor?: 'automatica' | 'dispositivo' | 'qtpillo'; readonly leer_seleccion?: boolean };
}

/** Siembra `qtpillo.accesibilidad` antes de cada carga: lo no indicado queda con su valor por defecto. */
export async function sembrarAccesibilidad(page: Page, preferencias: SemillaAccesibilidad): Promise<void> {
  const valor = JSON.stringify({
    esquema: 1,
    texto: 'normal',
    contraste: 'normal',
    espaciado: 'normal',
    enlaces: 'normal',
    movimiento: 'sistema',
    lectura_facil: false,
    ...preferencias,
    voz: { velocidad: 1, motor: 'automatica', leer_seleccion: false, ...preferencias.voz },
  });
  await page.addInitScript((texto) => localStorage.setItem('qtpillo.accesibilidad', texto), valor);
}

/** El navegador envía Global Privacy Control (`navigator.globalPrivacyControl === true`) desde antes de cargar. */
export async function activarGpc(page: Page): Promise<void> {
  await page.addInitScript(() => Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true }));
}

/**
 * Lleva el pie institucional a la vista para que su `@defer (on viewport)` lo pinte y espera al pie de la interfaz
 * (`pie-portal` en la ciudadana, `pie-personal` en la del backoffice).
 */
export async function pintarPie(page: Page, pie: 'pie-portal' | 'pie-personal' = 'pie-portal'): Promise<void> {
  await page.locator('footer.pie').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.getByTestId(pie).waitFor({ state: 'visible' });
}

/** Porcentajes o «/100» en un texto: la interfaz ciudadana solo muestra conteos y fechas. */
export const PORCENTAJE = /\b\d{1,3}([.,]\d+)?\s*(\/\s*100|%)/;

/**
 * Vocabulario del motor que el DOM ciudadano nunca muestra (S6, R2).
 *
 * «motivo» y «validador» quedan fuera a propósito, y su ausencia no abre un hueco:
 * - `v_mis_reportes` es la única superficie del ciudadano sobre su expediente y es una lista
 *   blanca de diez columnas sin score, sin score card, sin `runt_snapshot`, sin payload de
 *   custodia y sin el motivo de la decisión. El cliente del portal no tiene de dónde sacarlos,
 *   así que quien lo impide es la vista más la RLS, no una expresión regular sobre el DOM.
 * - «motivo» choca con el portal legítimo: el semáforo de la cola offline y el resultado de
 *   pico y placa emiten `data-motivo` (valores `consentimiento`, `red`, `sesion`, `limite`,
 *   `validacion`), el resumen de cada captura encolada termina en «· {motivo}» y
 *   `transparencia.component.ts` explica que quien decide «registra el motivo». Serían falsos
 *   positivos sobre texto explicativo, no fugas.
 * - «validador» choca con la misma familia de palabras: el portal nombra el papel humano
 *   («equipo de validación», «rol de validación») justo donde L18 pide explicarlo.
 */
export const VOCABULARIO_MOTOR = /\b(score|puntaje|umbral(es)?|confianza|señal(es)?|senal(es)?)\b/iu;

/** Texto y atributos de todo el DOM (incluidos `aria-label`, `title` y `data-*`), para buscar vocabulario del motor. */
export async function volcarDom(page: Page): Promise<string> {
  return page.evaluate(() => {
    const partes: string[] = [document.body.innerText];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const a of Array.from(el.attributes)) {
        if (a.name === 'class' || a.name === 'style' || a.name.startsWith('_ng') || a.name.startsWith('ng-')) continue;
        partes.push(a.value);
      }
    }
    return partes.join('\n');
  });
}

/** `localStorage`, `sessionStorage` y la URL, volcados como texto. */
export async function volcarAlmacenamiento(page: Page): Promise<string> {
  return page.evaluate(() => {
    const volcar = (s: Storage) => Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i) ?? '')}`).join('\n');
    return `${volcar(localStorage)}\n${volcar(sessionStorage)}\n${location.href}`;
  });
}
