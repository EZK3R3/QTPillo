import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { Page, Request, Route } from '@playwright/test';

import { URL_SUPABASE, leerEnv } from './portal-ciudadano';

/**
 * Fixtures e2e de la consola de integración (`/backoffice/integracion`, change reto1-consola-integracion).
 *
 * Nada de esto toca la red real: la sesión es sintética (`inyectarSesion` de `portal-ciudadano`), PostgREST,
 * el espejo REST (`/v1/integracion/**`), la salud de los dos servicios y el servidor MCP (`POST <mcpUrl>/mcp`,
 * SSE) se interceptan con `page.route`. Ninguna prueba que use estos fixtures inicia sesión en el remoto ni
 * llama a un servidor de verdad.
 *
 * Las respuestas correctas salen de `packages/contracts/examples/*.valido.json`: el mismo ejemplo que valida
 * `check_contracts`, así la consola se prueba contra el contrato y no contra un cuerpo inventado aquí.
 */

const raiz = resolve(process.cwd(), '..', '..');

/** Ejemplo válido de un contrato, tal como lo publica `packages/contracts/examples/`. */
export function ejemploValido(esquema: string): Record<string, unknown> {
  return JSON.parse(readFileSync(resolve(raiz, 'packages/contracts/examples', `${esquema}.valido.json`), 'utf8')) as Record<string, unknown>;
}

/** Definición de un escenario del contrato, la MISMA que ejecutan la consola y el simulador. */
export function escenarioDelContrato(nombre: string): {
  nombre: string;
  semilla_defecto: number;
  pasos: { id: string; tool: string; argumentos: Record<string, unknown> }[];
} {
  return JSON.parse(readFileSync(resolve(raiz, 'packages/contracts/examples/escenarios', `${nombre}.json`), 'utf8'));
}

const web = leerEnv(resolve(process.cwd(), '.env'));

function variable(clave: string): string {
  const fuente = Object.prototype.hasOwnProperty.call(process.env, clave) ? process.env[clave] : web[clave];
  return String(fuente ?? '').trim().replace(/\/+$/, '');
}

/** Orígenes del build que sirve la prueba; vacíos = ese transporte no existe en el despliegue. */
export const API_URL = variable('PUBLIC_API_URL');
export const MCP_URL = variable('PUBLIC_MCP_URL');
export const MCP_CONFIGURADO = MCP_URL !== '';
export const SUPABASE_CONFIGURADO = URL_SUPABASE.length > 0;

/** Api key sintética con la forma del contrato (`qtp_` + 64 hex); no existe en ninguna base. */
export const API_KEY = `qtp_${'a1b2c3d4'.repeat(8)}`;
export const API_KEY_RESTRINGIDA = `qtp_${'f0e1d2c3'.repeat(8)}`;
/** Lo único de la clave que puede aparecer en pantalla (`enmascararApiKey`). */
export const API_KEY_ENMASCARADA = `${API_KEY.slice(0, 12)}…${API_KEY.slice(-4)}`;

export const EXPEDIENTE_DEMO = 'QTP-2026-000777';
export const REPORTE_DEMO = '0e2e0000-0000-4000-8000-00000000f001';

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'content-range, mcp-session-id',
};

const PREFLIGHT: Record<string, string> = {
  ...CORS,
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-max-age': '600',
};

function json(route: Route, status: number, cuerpo: unknown, cabeceras: Record<string, string> = {}) {
  return route.fulfill({ status, contentType: 'application/json', headers: { ...CORS, ...cabeceras }, body: JSON.stringify(cuerpo) });
}

// ── Cuerpos del servidor MCP ──────────────────────────────────────────────────────────────
/** Un flujo SSE de un solo `event: message`, como el que devuelve FastMCP en HTTP streamable. */
export function sse(cuerpo: unknown): string {
  return `event: message\ndata: ${JSON.stringify(cuerpo)}\n\n`;
}

export function resultadoMcpOk(structuredContent: Record<string, unknown>): Record<string, unknown> {
  return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'ok' }], structuredContent, isError: false } };
}

/** Error de herramienta: 200 con `isError` y el código del catálogo en `content[0].text`. */
export function resultadoMcpError(codigo: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: codigo }], isError: true } };
}

// ── Registro de lo que la consola pidió ───────────────────────────────────────────────────
export interface LlamadaRegistrada {
  readonly metodo: string;
  readonly url: string;
  readonly cabeceras: Record<string, string>;
  readonly cuerpo: string | null;
}

export interface RegistroConsola {
  /** Toda petición a PostgREST como `MÉTODO <url completa>`. */
  readonly postgrest: LlamadaRegistrada[];
  /** Solo las lecturas de `auditoria_log` (la url completa con su `select`). */
  readonly auditoria: string[];
  /** `POST <mcpUrl>/mcp` (no cuenta el preflight). */
  readonly mcp: LlamadaRegistrada[];
  /** Llamadas al espejo REST `/v1/integracion/**`. */
  readonly rest: LlamadaRegistrada[];
  /** Sondeos de salud: `api` y `mcp`. */
  readonly salud: string[];
  /** Cualquier petición que pueda escribir en PostgREST (no debería haber ninguna). */
  readonly escrituras: string[];
  /** URL de TODA petición que salió del navegador, para buscar secretos en la query. */
  readonly urls: string[];
}

function registrar(peticion: Request): LlamadaRegistrada {
  return { metodo: peticion.method(), url: peticion.url(), cabeceras: peticion.headers(), cuerpo: peticion.postData() };
}

export interface RespuestaMcpFalsa {
  readonly estado?: number;
  readonly cuerpo: unknown;
  /** `json` fuerza `application/json` en vez del flujo SSE. */
  readonly formato?: 'sse' | 'json';
}

export interface OpcionesConsola {
  readonly perfil: 'validador' | 'administrador';
  /** Valor de `configuraciones.integracion_demo`; `null` = la clave no tiene versión vigente. */
  readonly demo?: Record<string, unknown> | null;
  readonly filasAuditoria?: readonly Record<string, unknown>[];
  readonly clientes?: readonly Record<string, unknown>[];
  /** Respuesta del MCP para cada `tools/call`; función para variar por llamada. */
  readonly mcp?: RespuestaMcpFalsa | ((llamada: LlamadaRegistrada, indice: number) => RespuestaMcpFalsa);
  /** Respuesta del espejo REST. */
  readonly rest?: { estado: number; cuerpo: unknown } | ((llamada: LlamadaRegistrada, indice: number) => { estado: number; cuerpo: unknown });
  /** Estado declarado por `/salud`; `caido` hace que el sondeo falle. */
  readonly saludApi?: 'ok' | 'degradado' | 'caido';
  readonly saludMcp?: 'ok' | 'degradado' | 'caido';
  readonly eventosCustodia?: readonly Record<string, unknown>[];
}

export const CLIENTE_DEMO = {
  id: '0e2e0000-0000-4000-8000-00000000c001',
  nombre: 'Innti (demo)',
  prefijo_clave: API_KEY.slice(0, 8),
  scopes: ['expedientes:leer', 'expedientes:decidir', 'integridad:verificar', 'estadisticas:leer'],
  activo: true,
  expira_en: null,
  ultimo_uso_en: null,
  creado_en: '2026-09-01T10:00:00Z',
};

export function filaAuditoria(extra: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 9001,
    ocurrido_en: '2026-09-22T14:00:00Z',
    actor_tipo: 'integracion',
    rol: null,
    accion: 'mcp.consultar_expediente',
    objeto_tipo: 'expediente',
    objeto_id: null,
    reporte_id: REPORTE_DEMO,
    resultado: 'ok',
    duracion_ms: 42,
    cliente_integracion_id: CLIENTE_DEMO.id,
    ...extra,
  };
}

export const EVENTO_CUSTODIA = {
  secuencia: 7,
  accion: 'decision_registrada',
  actor_tipo: 'validador',
  ocurrido_en: '2026-09-22T14:00:01Z',
  hash: 'ab'.repeat(32),
};

/**
 * Intercepta todo lo que la consola de integración toca: Auth, PostgREST (`perfiles`, `auditoria_log`,
 * `configuraciones`, `clientes_integracion`, `reportes`, `custodia_eventos`), la salud de la API y del MCP,
 * el espejo REST y el `tools/call` del servidor MCP. Devuelve el registro de lo pedido.
 */
export async function interceptarConsola(page: Page, opciones: OpcionesConsola): Promise<RegistroConsola> {
  const registro: RegistroConsola = { postgrest: [], auditoria: [], mcp: [], rest: [], salud: [], escrituras: [], urls: [] };
  const filas = opciones.filasAuditoria ?? [filaAuditoria()];
  const clientes = opciones.clientes ?? [CLIENTE_DEMO];
  const rol = opciones.perfil;

  page.on('request', (r) => (registro.urls as string[]).push(`${r.method()} ${r.url()}`));

  // Auth: la sesión sintética ya está en localStorage; aquí solo se responde a lo que supabase-js consulte.
  await page.route('**/auth/v1/**', async (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: PREFLIGHT });
    return json(route, 200, {});
  });

  // PostgREST. Se registra todo; las escrituras se abortan (la consola no escribe en tablas: DA-17).
  await page.route('**/rest/v1/**', async (route) => {
    const peticion = route.request();
    const url = new URL(peticion.url());
    const recurso = url.pathname.replace(/^.*\/rest\/v1\//, '');
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: PREFLIGHT });
    registro.postgrest.push(registrar(peticion));
    if (peticion.method() !== 'GET' && peticion.method() !== 'HEAD') {
      (registro.escrituras as string[]).push(`${peticion.method()} ${recurso}`);
      return route.abort('blockedbyclient');
    }
    if (recurso.startsWith('perfiles')) return json(route, 200, [{ rol }]);
    if (recurso.startsWith('auditoria_log')) {
      (registro.auditoria as string[]).push(peticion.url());
      const select = url.searchParams.get('select') ?? '';
      // La última llamada auditada pide solo cuatro columnas; la tabla pide el SELECT completo.
      const reducido = !select.includes('objeto_tipo');
      const cuerpo = reducido ? filas.slice(0, 1).map((f) => ({ ocurrido_en: f['ocurrido_en'], accion: f['accion'], resultado: f['resultado'], duracion_ms: f['duracion_ms'] })) : filas;
      return json(route, 200, cuerpo, { 'content-range': `0-${Math.max(0, cuerpo.length - 1)}/${cuerpo.length}` });
    }
    if (recurso.startsWith('configuraciones')) {
      const demo = opciones.demo;
      return json(route, 200, demo ? [{ valor: demo, version: 3, vigente_desde: '2026-09-20T00:00:00Z' }] : []);
    }
    if (recurso.startsWith('clientes_integracion')) return json(route, 200, clientes);
    if (recurso.startsWith('reportes')) return json(route, 200, [{ id: REPORTE_DEMO }]);
    if (recurso.startsWith('custodia_eventos')) return json(route, 200, opciones.eventosCustodia ?? [EVENTO_CUSTODIA]);
    return json(route, 200, []);
  });

  // Salud del espejo REST: `GET <apiUrl>/v1/salud`.
  await page.route(/\/v1\/salud$/, async (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: PREFLIGHT });
    (registro.salud as string[]).push('api');
    if (opciones.saludApi === 'caido') return route.abort('connectionrefused');
    return json(route, 200, { estado: opciones.saludApi ?? 'ok', version: '0.1.0' });
  });

  // Salud del servidor MCP: `GET <mcpUrl>/salud` (otro origen, sin `/v1`).
  await page.route(/\/\/[^/]+\/salud$/, async (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: PREFLIGHT });
    (registro.salud as string[]).push('mcp');
    if (opciones.saludMcp === 'caido') return route.abort('connectionrefused');
    return json(route, 200, { estado: opciones.saludMcp ?? 'ok', version: '0.1.0', transporte: 'http', fastmcp: '3.2.4' });
  });

  // Espejo REST de integración.
  await page.route('**/v1/integracion/**', async (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: PREFLIGHT });
    const llamada = registrar(peticion);
    registro.rest.push(llamada);
    const respuesta = typeof opciones.rest === 'function' ? opciones.rest(llamada, registro.rest.length - 1) : (opciones.rest ?? { estado: 200, cuerpo: {} });
    return json(route, respuesta.estado, respuesta.cuerpo);
  });

  // `tools/call` del servidor MCP.
  await page.route(/\/mcp$/, async (route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: PREFLIGHT });
    const llamada = registrar(peticion);
    registro.mcp.push(llamada);
    const respuesta =
      typeof opciones.mcp === 'function' ? opciones.mcp(llamada, registro.mcp.length - 1) : (opciones.mcp ?? { cuerpo: resultadoMcpError('expediente_inexistente') });
    const estado = respuesta.estado ?? 200;
    if (respuesta.formato === 'json') return json(route, estado, respuesta.cuerpo);
    return route.fulfill({
      status: estado,
      contentType: 'text/event-stream',
      headers: { ...CORS, 'cache-control': 'no-store' },
      body: sse(respuesta.cuerpo),
    });
  });

  // Realtime nunca autentica el JWT sintético: se cierra y la pantalla cae al sondeo.
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => ws.close());
  return registro;
}

/** Parámetros de una URL de PostgREST, ya decodificados. */
export function parametros(url: string): URLSearchParams {
  return new URL(url).searchParams;
}
