import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { AsistenteConsultaV1 } from '@contratos/generated/ts/asistente_consulta.v1';
import type { AsistenteEventoV1 } from '@contratos/generated/ts/asistente_evento.v1';
import type { Page, Route } from '@playwright/test';

import { problema } from './api-custodia';
import { variable } from './superficie';

/**
 * Dobles del asistente para los e2e (`e2e/asistente.spec.ts`): el flujo `text/event-stream` de
 * `POST <PUBLIC_API_URL>/v1/asistente/respuestas` con eventos de `asistente_evento.v1`, los `problem+json` de la API
 * (429 `limite_asistente` con `Retry-After`), los catálogos sintéticos de pico y placa que lee la herramienta en el
 * dispositivo y un vigilante de red. Todo se sirve con `page.route`: ninguna petición sale de la máquina y ningún dato
 * es real.
 */

/** Base de la API del build servido (`PUBLIC_API_URL`, misma precedencia que el build: el proceso manda sobre `.env`). */
export const API_URL = variable('PUBLIC_API_URL').replace(/\/+$/, '');
/** Proyecto Supabase del build; vacío = la app compiló sin datos y los catálogos no se leen. */
export const URL_SUPABASE = variable('PUBLIC_SUPABASE_URL').replace(/\/+$/, '');
/** El build lee catálogos (con Supabase configurado la herramienta de pico y placa consulta `ciudades`, `reglas_pico_placa` y `dias_no_habiles`). */
export const CON_CATALOGOS = URL_SUPABASE.length > 0;

/** Patrón de `page.route` para la ruta del asistente; el `*` final cubre `?ngsw-bypass=1`. */
export const PATRON_RESPUESTAS = '**/v1/asistente/respuestas*';

type Motor = NonNullable<AsistenteEventoV1['motor']>;
type Enlace = NonNullable<AsistenteEventoV1['enlaces']>[number];
type Fuente = NonNullable<AsistenteEventoV1['fuentes']>[number];
type Llamada = NonNullable<AsistenteEventoV1['llamadas']>[number];

/** Motor que respondió con IA para la audiencia pública. */
export const MOTOR: Motor = { modelo: 'innti-dev', degradado: false, audiencia: 'publico', prompt_version: 'a1b2c3d4e5f6' };
/** Guía sin IA: el dominio respondió con las fichas del conocimiento (motor no disponible). */
export const MOTOR_GUIA: Motor = { modelo: null, degradado: true, audiencia: 'publico', prompt_version: 'a1b2c3d4e5f6' };

export const texto = (fragmento: string): AsistenteEventoV1 => ({ tipo: 'texto', texto: fragmento });

export const herramientas = (...llamadas: Llamada[]): AsistenteEventoV1 => ({ tipo: 'herramientas', llamadas });

export const error = (code: string): AsistenteEventoV1 => ({ tipo: 'error', code });

export function fin(opciones: {
  motivo?: 'completo' | 'herramientas' | 'degradado' | 'limite_herramientas';
  enlaces?: Enlace[];
  sugerencias?: string[];
  fuentes?: Fuente[];
  motor?: Motor;
} = {}): AsistenteEventoV1 {
  return {
    tipo: 'fin',
    motivo: opciones.motivo ?? 'completo',
    enlaces: opciones.enlaces ?? [],
    sugerencias: opciones.sugerencias ?? [],
    fuentes: opciones.fuentes ?? [],
    motor: opciones.motor ?? MOTOR,
  };
}

/** Cuerpo `text/event-stream`: una línea `data: <json>` y una línea en blanco por evento. */
export function sse(eventos: readonly AsistenteEventoV1[]): string {
  return eventos.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
}

/** Respuesta simulada de la API: un flujo de eventos (200) o un `problem+json` antes de transmitir. */
export type RespuestaAsistente =
  | { readonly tipo: 'flujo'; readonly eventos: readonly AsistenteEventoV1[] }
  | { readonly tipo: 'problema'; readonly status: number; readonly code: string; readonly retryAfter?: number };

export const flujo = (...eventos: AsistenteEventoV1[]): RespuestaAsistente => ({ tipo: 'flujo', eventos });

/** Lo que la página envió al asistente, en orden. */
export interface RegistroAsistente {
  /** `postData` literal de cada POST (lo que salió por la red). */
  readonly cuerpos: string[];
  /** Los mismos cuerpos como `asistente_consulta.v1`. */
  readonly consultas: AsistenteConsultaV1[];
  /** Cabeceras `accept` de cada POST. */
  readonly accept: string[];
}

/** Cabeceras de CORS que la API real envía (sin credenciales; `Retry-After` expuesta). */
const CORS_ASISTENTE: Readonly<Record<string, string>> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Expose-Headers': 'Retry-After',
};

/**
 * Intercepta `POST …/v1/asistente/respuestas`: la N-ésima petición (desde 0) recibe `respuestas[N]` (o `respuestas(N)`);
 * sin respuesta prevista, un `problem+json` 500 que la prueba verá como falla. Registra cada cuerpo enviado.
 */
export async function simularAsistente(
  page: Page,
  respuestas: readonly RespuestaAsistente[] | ((indice: number) => RespuestaAsistente),
): Promise<RegistroAsistente> {
  const registro: RegistroAsistente = { cuerpos: [], consultas: [], accept: [] };
  await page.route(PATRON_RESPUESTAS, async (route: Route) => {
    const peticion = route.request();
    if (peticion.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: { ...CORS_ASISTENTE, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'accept, authorization, content-type' },
      });
    }
    const indice = registro.cuerpos.length;
    const cuerpo = peticion.postData() ?? '';
    registro.cuerpos.push(cuerpo);
    registro.consultas.push(JSON.parse(cuerpo || '{}') as AsistenteConsultaV1);
    registro.accept.push((await peticion.allHeaders())['accept'] ?? '');
    const respuesta = typeof respuestas === 'function' ? respuestas(indice) : respuestas[indice];
    if (!respuesta) {
      return route.fulfill({ status: 500, contentType: 'application/problem+json', headers: CORS_ASISTENTE, body: JSON.stringify(problema(500, 'sin_respuesta_prevista')) });
    }
    if (respuesta.tipo === 'problema') {
      return route.fulfill({
        status: respuesta.status,
        contentType: 'application/problem+json',
        headers: { ...CORS_ASISTENTE, ...(respuesta.retryAfter !== undefined ? { 'Retry-After': String(respuesta.retryAfter) } : {}) },
        body: JSON.stringify(problema(respuesta.status, respuesta.code)),
      });
    }
    return route.fulfill({
      status: 200,
      headers: {
        ...CORS_ASISTENTE,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
      body: sse(respuesta.eventos),
    });
  });
  return registro;
}

// ── Retención del flujo en la página ─────────────────────────────────────────────────────
/**
 * `route.fulfill` entrega el cuerpo de una vez. Para ver la respuesta a medias (estado `transmitiendo`, «Detener» que
 * conserva lo recibido), este guion envuelve `fetch` en la página: con `window.__qxAsistenteRetener = n > 0`, de la
 * respuesta del asistente (ya servida por la red interceptada) entrega los primeros `n` eventos y retiene el resto hasta
 * `window.__qxAsistenteLiberar()`; si la página aborta la petición, el flujo falla con `AbortError` como lo haría la red.
 * Con `0` (valor inicial) no toca nada. No cambia la app servida: solo el ritmo con que le llegan los bytes.
 */
export async function instalarRetencion(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown> & Window;
    const original = w.fetch.bind(w);
    w['__qxAsistenteRetener'] = 0;
    w.fetch = async (entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const respuesta = await original(entrada, init);
      const url = typeof entrada === 'string' ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
      const pasar = Number(w['__qxAsistenteRetener']) || 0;
      if (pasar <= 0 || !url.includes('/v1/asistente/respuestas') || !respuesta.ok || !respuesta.body) return respuesta;
      const eventos = (await respuesta.text()).split(/(?<=\n\n)/).filter((e) => e.length > 0);
      const codificador = new TextEncoder();
      const senal = init?.signal ?? null;
      const cuerpo = new ReadableStream<Uint8Array>({
        start(control) {
          for (const e of eventos.slice(0, pasar)) control.enqueue(codificador.encode(e));
          const abortar = (): void => {
            try {
              control.error(new DOMException('La petición se abortó', 'AbortError'));
            } catch {
              // El flujo ya estaba cerrado.
            }
          };
          if (senal?.aborted) abortar();
          else senal?.addEventListener('abort', abortar, { once: true });
          w['__qxAsistenteLiberar'] = () => {
            senal?.removeEventListener('abort', abortar);
            for (const e of eventos.slice(pasar)) control.enqueue(codificador.encode(e));
            control.close();
          };
        },
      });
      return new Response(cuerpo, { status: respuesta.status, statusText: respuesta.statusText, headers: respuesta.headers });
    };
  });
}

/** Cuántos eventos de la próxima respuesta del asistente llegan antes de retener el resto (0 = sin retener). */
export async function fijarRetencion(page: Page, eventos: number): Promise<void> {
  await page.evaluate((n) => {
    (window as unknown as Record<string, unknown>)['__qxAsistenteRetener'] = n;
  }, eventos);
}

// ── Catálogos sintéticos de pico y placa ────────────────────────────────────────────────
export const CIUDADES_SINTETICAS = [
  { codigo_dane: '11001', nombre: 'Bogotá', timezone: 'America/Bogota' },
  { codigo_dane: '05001', nombre: 'Medellín', timezone: 'America/Bogota' },
];

/** Medellín, carro, lunes: último dígito 3 o 4, de 05:00 a 20:00 (regla sintética, sin verificar). */
export const REGLAS_SINTETICAS = [
  {
    ciudad_id: '05001',
    tipo_vehiculo: 'carro',
    vigente_desde: '2026-01-01',
    vigente_hasta: null,
    dia_semana: 1,
    posicion_digito: 'ultimo',
    digitos: [3, 4],
    hora_inicio: '05:00:00',
    hora_fin: '20:00:00',
    aplica_dias_no_habiles: false,
    exenciones: ['Vehículos eléctricos (dato sintético)'],
    fuente_normativa: 'Decreto sintético de prueba',
    verificado: false,
  },
];

/** Lunes 14 de septiembre de 2026 a las 08:00 en Medellín (13:00 UTC): la regla sintética aplica al dígito 3. */
export const LUNES_0800 = new Date('2026-09-14T13:00:00Z');

export interface RegistroSupabase {
  /** Lecturas de las tablas de pico y placa, como `tabla`. */
  readonly catalogo: string[];
  /** Peticiones al proyecto que ningún doble específico atendió, como `MÉTODO /ruta`. */
  readonly sinFixture: string[];
}

const CORS_SUPABASE = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' };
const TABLA_PICO_PLACA = /\/rest\/v1\/(ciudades|reglas_pico_placa|dias_no_habiles)(?:\?|$)/;

/**
 * Proyecto Supabase sin red: toda petición a `*.supabase.co` se atiende aquí (lecturas vacías, escrituras abortadas,
 * Realtime cerrado) y las tres tablas de pico y placa devuelven los catálogos sintéticos. `retenerCatalogo` deja
 * esperando la lectura de `ciudades` hasta que se resuelva la promesa (para ver el indicador de la herramienta).
 */
export async function interceptarSupabase(page: Page, opciones: { retenerCatalogo?: Promise<void> } = {}): Promise<RegistroSupabase> {
  const registro: RegistroSupabase = { catalogo: [], sinFixture: [] };
  await page.routeWebSocket(/\/realtime\/v1\//, (ws) => ws.close());
  await page.route(
    (url) => url.hostname.endsWith('.supabase.co'),
    async (route) => {
      const peticion = route.request();
      const url = new URL(peticion.url());
      if (peticion.method() === 'OPTIONS') {
        return route.fulfill({ status: 204, headers: { ...CORS_SUPABASE, 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
      }
      const tabla = TABLA_PICO_PLACA.exec(url.pathname + url.search)?.[1];
      if (tabla && peticion.method() === 'GET') {
        registro.catalogo.push(tabla);
        if (tabla === 'ciudades' && opciones.retenerCatalogo) await opciones.retenerCatalogo;
        const filas = tabla === 'ciudades' ? CIUDADES_SINTETICAS : tabla === 'reglas_pico_placa' ? REGLAS_SINTETICAS : [];
        return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS_SUPABASE, body: JSON.stringify(filas) });
      }
      registro.sinFixture.push(`${peticion.method()} ${url.pathname}`);
      if (peticion.method() === 'GET' || peticion.method() === 'HEAD') {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS_SUPABASE, body: /\/rest\/v1\//.test(url.pathname) ? '[]' : '{}' });
      }
      return route.abort();
    },
  );
  return registro;
}

// ── Red ─────────────────────────────────────────────────────────────────────────────────
export interface RegistroRed {
  /** Peticiones (cualquier método) a la ruta del asistente, como `MÉTODO /ruta`. */
  readonly asistente: string[];
  /** Hosts distintos de loopback a los que la página intentó llegar. */
  readonly hosts: Set<string>;
  /** Scripts servidos por el propio origen, en orden (los chunks diferidos llegan con `import()`). */
  readonly scripts: string[];
}

/** Vigila la red desde antes de cargar la página. */
export function vigilarRed(page: Page): RegistroRed {
  const registro: RegistroRed = { asistente: [], hosts: new Set<string>(), scripts: [] };
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (!/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) registro.hosts.add(url.hostname);
    else if (r.resourceType() === 'script') registro.scripts.push(url.pathname);
    if (url.pathname.includes('/v1/asistente/')) registro.asistente.push(`${r.method()} ${url.pathname}`);
  });
  return registro;
}

/** Espera a que el navegador quede en reposo dos veces: los `@defer (on idle)` pedidos antes ya se ejecutaron. */
export async function esperarReposo(page: Page): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await page.evaluate(
      () =>
        new Promise<void>((resolver) => {
          if ('requestIdleCallback' in window) requestIdleCallback(() => resolver(), { timeout: 2000 });
          else setTimeout(resolver, 200);
        }),
    );
  }
}

/** Placa escrita en cualquiera de sus tres formas (`ABC123`, `ABC-123`, `ABC 123`), sin distinguir mayúsculas. */
export const PLACA_EN_CLARO = /ABC[\s-]?123/i;

// ── Almacenamiento del navegador ────────────────────────────────────────────────────────
type AlmacenNavegador = 'localStorage' | 'sessionStorage' | 'indexedDB';

interface EntradaRegistro {
  readonly almacen: string;
  readonly clave: string;
}

/** Registro de almacenamiento declarado (`registro-almacenamiento.json`, el que muestra el centro de privacidad). */
const REGISTRO = (
  JSON.parse(readFileSync(resolve(process.cwd(), 'src/app/compartido/privacidad/registro-almacenamiento.json'), 'utf8')) as {
    entradas: EntradaRegistro[];
  }
).entradas;

/** true si `nombre` es una clave declarada para `almacen` (`<ref>` = referencia del proyecto, `*` = cualquier sufijo). */
export function declarada(almacen: AlmacenNavegador, nombre: string): boolean {
  return REGISTRO.some((e) => {
    if (e.almacen !== almacen) return false;
    const patron = e.clave
      .split(/(<ref>|\*)/)
      .map((parte) => (parte === '<ref>' ? '[a-z0-9]+' : parte === '*' ? '.*' : parte.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('');
    return new RegExp(`^${patron}$`).test(nombre);
  });
}

export interface AlmacenamientoNavegador {
  readonly localStorage: readonly { readonly clave: string; readonly valor: string }[];
  readonly sessionStorage: readonly { readonly clave: string; readonly valor: string }[];
  /** Cada base de IndexedDB con el contenido de todos sus almacenes serializado. */
  readonly indexedDB: readonly { readonly nombre: string; readonly contenido: string }[];
}

/** Todo lo que la página guardó en `localStorage`, `sessionStorage` e IndexedDB, con sus valores. */
export async function leerAlmacenamiento(page: Page): Promise<AlmacenamientoNavegador> {
  return page.evaluate(async () => {
    const pares = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i) ?? '').map((clave) => ({ clave, valor: s.getItem(clave) ?? '' }));
    const bases: { nombre: string; contenido: string }[] = [];
    for (const info of (await indexedDB.databases?.()) ?? []) {
      const nombre = info.name ?? '';
      const bd = await new Promise<IDBDatabase>((ok, mal) => {
        const apertura = indexedDB.open(nombre);
        apertura.onsuccess = () => ok(apertura.result);
        apertura.onerror = () => mal(apertura.error);
      });
      const partes: string[] = [];
      for (const almacen of Array.from(bd.objectStoreNames)) {
        const valores = await new Promise<unknown[]>((ok, mal) => {
          const lectura = bd.transaction(almacen, 'readonly').objectStore(almacen).getAll();
          lectura.onsuccess = () => ok(lectura.result);
          lectura.onerror = () => mal(lectura.error);
        });
        partes.push(`${almacen}: ${JSON.stringify(valores)}`);
      }
      bd.close();
      bases.push({ nombre, contenido: partes.join('\n') });
    }
    return { localStorage: pares(localStorage), sessionStorage: pares(sessionStorage), indexedDB: bases };
  });
}
