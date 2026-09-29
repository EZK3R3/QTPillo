import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { SesionService } from '../clientes/sesion.service';
import { SupabaseService } from '../clientes/supabase.service';
import { ASISTENTE_API_URL, AsistenteCliente, ErrorTransmision } from './asistente.cliente';
import type { ConsultaAsistente, EventoAsistente } from './asistente.logica';

/**
 * `AsistenteCliente`: `fetch` + `ReadableStream` simulados; sin red. Cabeceras, cuerpo, eventos en orden, cierre con
 * `fin`/`error`, `problem+json` → código y `Retry-After`, Detener, 30 s sin datos (aquí, milisegundos) y Bearer solo con
 * sesión del personal (AC-10.3), sin crear sesión.
 */

const BASE = 'https://api.example.test/';
const TOKEN = 'jwt.sintetico.de-prueba';
const CONSULTA: ConsultaAsistente = {
  mensajes: [{ rol: 'usuario', texto: '¿Mi placa [PLACA_1] tiene pico y placa hoy en Medellín?' }],
  contexto: { superficie: 'portal', ruta: '/', herramientas: ['consultar_pico_y_placa'] },
};
const FIN = {
  tipo: 'fin',
  motivo: 'completo',
  enlaces: [],
  sugerencias: [],
  fuentes: [],
  motor: { modelo: 'innti-dev', degradado: false, audiencia: 'publico', prompt_version: 'a1b2c3d4e5f6' },
};
const sse = (...eventos: unknown[]) => eventos.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');

/** Flujo que entrega los trozos y, si no se cierra, se queda abierto hasta que la señal de la petición se aborta. */
function flujo(trozos: readonly (string | Uint8Array)[], senal: AbortSignal | null | undefined, cerrar = true): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controlador) {
      for (const trozo of trozos) controlador.enqueue(typeof trozo === 'string' ? new TextEncoder().encode(trozo) : trozo);
      if (cerrar) controlador.close();
      else senal?.addEventListener('abort', () => controlador.error(new DOMException('Abortada', 'AbortError')));
    },
  });
}

function respuestaSse(trozos: readonly (string | Uint8Array)[], init?: RequestInit, cerrar = true): Response {
  return new Response(flujo(trozos, init?.signal, cerrar), { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

interface Opciones {
  readonly base?: string;
  readonly personal?: boolean;
  readonly sesion?: { access_token: string; user: { is_anonymous: boolean } } | null;
  readonly fetch?: (entrada: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

function montar(opciones: Opciones = {}) {
  const fetchEspia = vi.fn(opciones.fetch ?? (async (_e: RequestInfo | URL, init?: RequestInit) => respuestaSse([sse({ tipo: 'texto', texto: 'Hola' }, FIN)], init)));
  vi.stubGlobal('fetch', fetchEspia);
  const getSession = vi.fn(async () => ({
    data: { session: opciones.sesion === undefined ? { access_token: TOKEN, user: { is_anonymous: false } } : opciones.sesion },
    error: null,
  }));
  const signInAnonymously = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: ASISTENTE_API_URL, useValue: opciones.base ?? BASE },
      { provide: SupabaseService, useValue: { configurado: true, cliente: { auth: { getSession, signInAnonymously } } } },
      { provide: SesionService, useValue: { esBackoffice: signal(opciones.personal ?? false) } },
    ],
  });
  return { cliente: TestBed.inject(AsistenteCliente), fetchEspia, getSession, signInAnonymously };
}

async function transmitir(cliente: AsistenteCliente, senal = new AbortController().signal, silencio?: number) {
  const eventos: EventoAsistente[] = [];
  const error = await cliente.transmitir(CONSULTA, (e) => eventos.push(e), senal, silencio).then(
    () => null,
    (e: unknown) => e,
  );
  return { eventos, error: error as ErrorTransmision | null };
}

describe('AsistenteCliente', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sin PUBLIC_API_URL no está configurado y no toca la red', async () => {
    const { cliente, fetchEspia } = montar({ base: '  ' });
    expect(cliente.configurado).toBe(false);
    const { error } = await transmitir(cliente);
    expect(error?.code).toBe('asistente_no_configurado');
    expect(fetchEspia).not.toHaveBeenCalled();
  });

  it('POST a /v1/asistente/respuestas con Accept text/event-stream, JSON, sin cookies ni caché y sin Bearer para el público', async () => {
    const { cliente, fetchEspia, getSession, signInAnonymously } = montar();
    const { eventos, error } = await transmitir(cliente);
    expect(error).toBeNull();
    expect(eventos).toEqual([{ tipo: 'texto', texto: 'Hola' }, FIN]);
    const [url, init] = fetchEspia.mock.calls[0]!;
    // `ngsw-bypass`: el service worker no se interpone (Detener corta de verdad la conexión).
    expect(url).toBe('https://api.example.test/v1/asistente/respuestas?ngsw-bypass=1');
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.headers).toEqual({ Accept: 'text/event-stream', 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init?.body))).toEqual(CONSULTA);
    expect(getSession).not.toHaveBeenCalled();
    expect(signInAnonymously).not.toHaveBeenCalled();
  });

  it('con sesión del personal envía Bearer del token vigente sin crear sesión (AC-10.3)', async () => {
    const { cliente, fetchEspia, getSession, signInAnonymously } = montar({ personal: true });
    await transmitir(cliente);
    expect(getSession).toHaveBeenCalledTimes(1);
    expect((fetchEspia.mock.calls[0]![1]?.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(signInAnonymously).not.toHaveBeenCalled();
  });

  it('personal sin sesión, con sesión anónima o si getSession falla: sin Bearer', async () => {
    for (const sesion of [null, { access_token: TOKEN, user: { is_anonymous: true } }]) {
      TestBed.resetTestingModule();
      const { cliente, fetchEspia } = montar({ personal: true, sesion });
      await transmitir(cliente);
      expect(fetchEspia.mock.calls[0]![1]?.headers).not.toHaveProperty('Authorization');
    }
    TestBed.resetTestingModule();
    const { cliente, fetchEspia, getSession } = montar({ personal: true });
    getSession.mockRejectedValueOnce(new Error('sin red'));
    await transmitir(cliente);
    expect(fetchEspia.mock.calls[0]![1]?.headers).not.toHaveProperty('Authorization');
  });

  it('entrega los eventos en orden aunque lleguen partidos (UTF-8 incluido) y deja de leer tras fin', async () => {
    const bytes = new TextEncoder().encode(sse({ tipo: 'texto', texto: 'Medellín' }, { tipo: 'texto', texto: ' hoy' }, FIN, { tipo: 'texto', texto: 'ignorado' }));
    const trozos = Array.from({ length: Math.ceil(bytes.length / 5) }, (_, i) => bytes.slice(i * 5, i * 5 + 5));
    const { cliente } = montar({ fetch: async (_e, init) => respuestaSse(trozos, init) });
    const { eventos, error } = await transmitir(cliente);
    expect(error).toBeNull();
    expect(eventos).toEqual([{ tipo: 'texto', texto: 'Medellín' }, { tipo: 'texto', texto: ' hoy' }, FIN]);
  });

  it('un evento error cierra la transmisión sin fallar: lo recibido queda entregado', async () => {
    const { cliente } = montar({ fetch: async (_e, init) => respuestaSse([sse({ tipo: 'texto', texto: 'Parcial' }, { tipo: 'error', code: 'motor_interrumpido' })], init) });
    const { eventos, error } = await transmitir(cliente);
    expect(error).toBeNull();
    expect(eventos.map((e) => e.tipo)).toEqual(['texto', 'error']);
  });

  it('flujo que termina sin fin ni error: respuesta_incompleta; evento fuera del contrato: respuesta_invalida', async () => {
    let r = await transmitir(montar({ fetch: async (_e, init) => respuestaSse([sse({ tipo: 'texto', texto: 'a' })], init) }).cliente);
    expect(r.eventos).toHaveLength(1);
    expect(r.error?.code).toBe('respuesta_incompleta');
    TestBed.resetTestingModule();
    r = await transmitir(montar({ fetch: async (_e, init) => respuestaSse(['data: {"tipo":"texto","texto":"a","extra":1}\n\n'], init) }).cliente);
    expect(r.error?.code).toBe('respuesta_invalida');
  });

  it('200 sin text/event-stream: respuesta_invalida', async () => {
    const { cliente } = montar({ fetch: async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }) });
    expect((await transmitir(cliente)).error).toMatchObject({ code: 'respuesta_invalida', status: 200 });
  });

  it('problem+json: el code del contrato y Retry-After en segundos (429); sin cuerpo legible, http_<estado>', async () => {
    const problema = (status: number, code: string, cabeceras: Record<string, string> = {}) =>
      new Response(JSON.stringify({ type: 'about:blank', title: 'x', status, code }), { status, headers: { 'Content-Type': 'application/problem+json', ...cabeceras } });
    let r = await transmitir(montar({ fetch: async () => problema(429, 'limite_asistente', { 'Retry-After': '42' }) }).cliente);
    expect(r.error).toMatchObject({ code: 'limite_asistente', status: 429, reintentarEn: 42 });
    TestBed.resetTestingModule();
    r = await transmitir(montar({ fetch: async () => problema(503, 'asistente_ocupado') }).cliente);
    expect(r.error).toMatchObject({ code: 'asistente_ocupado', status: 503, reintentarEn: null });
    TestBed.resetTestingModule();
    r = await transmitir(montar({ fetch: async () => new Response('<html>502</html>', { status: 502 }) }).cliente);
    expect(r.error).toMatchObject({ code: 'http_502', status: 502 });
    TestBed.resetTestingModule();
    r = await transmitir(montar({ fetch: async () => new Response(JSON.stringify({ code: 'X Y' }), { status: 422 }) }).cliente);
    expect(r.error).toMatchObject({ code: 'http_422', status: 422 });
  });

  it('sin respuesta de la red: sin_red si el navegador está sin conexión, red si no', async () => {
    const { cliente } = montar({ fetch: async () => Promise.reject(new TypeError('Failed to fetch')) });
    expect((await transmitir(cliente)).error?.code).toBe('red');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
    try {
      expect((await transmitir(cliente)).error?.code).toBe('sin_red');
    } finally {
      delete (navigator as { onLine?: boolean }).onLine;
    }
    expect(navigator.onLine).toBe(true);
  });

  it('Detener aborta la petición en curso y conserva lo recibido (AC-04.2)', async () => {
    const { cliente } = montar({ fetch: async (_e, init) => respuestaSse([sse({ tipo: 'texto', texto: 'Parcial' })], init, false) });
    const controlador = new AbortController();
    const eventos: EventoAsistente[] = [];
    const promesa = cliente.transmitir(CONSULTA, (e) => {
      eventos.push(e);
      controlador.abort();
    }, controlador.signal);
    await expect(promesa).rejects.toMatchObject({ code: 'detenido' });
    expect(eventos).toEqual([{ tipo: 'texto', texto: 'Parcial' }]);
  });

  it('una señal ya abortada no envía nada; abortar mientras espera la respuesta: detenido', async () => {
    const { cliente, fetchEspia } = montar({
      fetch: (_e, init) => new Promise((_resolver, rechazar) => init?.signal?.addEventListener('abort', () => rechazar(new DOMException('Abortada', 'AbortError')))),
    });
    const abortada = new AbortController();
    abortada.abort();
    expect((await transmitir(cliente, abortada.signal)).error?.code).toBe('detenido');
    expect(fetchEspia).not.toHaveBeenCalled();
    const controlador = new AbortController();
    const promesa = transmitir(cliente, controlador.signal);
    await vi.waitFor(() => expect(fetchEspia).toHaveBeenCalledTimes(1));
    controlador.abort();
    expect((await promesa).error?.code).toBe('detenido');
  });

  it('sin datos durante el plazo (30 s en producción) corta con sin_respuesta y conserva lo recibido (AC-04.2)', async () => {
    const { cliente } = montar({ fetch: async (_e, init) => respuestaSse([sse({ tipo: 'texto', texto: 'Algo' })], init, false) });
    const { eventos, error } = await transmitir(cliente, new AbortController().signal, 30);
    expect(eventos).toEqual([{ tipo: 'texto', texto: 'Algo' }]);
    expect(error?.code).toBe('sin_respuesta');
    expect(error).toBeInstanceOf(ErrorTransmision);
    expect(error?.message).toBe('asistente: sin_respuesta (0)');
  });
});
